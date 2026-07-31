/**
 * Boot-time failures and boot loops.
 *
 * Boot-loop detection is counting, not pattern matching: one "system server
 * starting" line is a normal boot, three of them in a single capture means the
 * device never got anywhere. That distinction is invisible line by line, which
 * is exactly why it is worth automating.
 */
import { makeFinding, patternRule } from './helpers'
import type { LogEntry } from '../parser/types'
import type { Finding, Rule, RuleContext } from './types'

const initServiceExit = patternRule({
  id: 'init-service-exit',
  title: 'init service exited',
  severity: 'high',
  category: 'boot',
  confidence: 0.9,
  tag: /^init$/,
  pattern:
    /Service '([^']+)' \(pid (\d+)\) (?:exited with status (\d+)|received signal (\d+))(?:.*?(restarting|Rebooting))?/,
  groupKey: (m) => m[1],
  summary: (m) =>
    `init service '${m[1]}' ` +
    (m[3] !== undefined ? `exited with status ${m[3]}` : `was killed by signal ${m[4]}`) +
    (m[5] ? ` and is ${m[5].toLowerCase()}` : ''),
  explanation:
    'A native service started by init terminated. On automotive builds these are ' +
    'usually vendor HALs — the vehicle HAL, audio control, EVS. When one exits, the ' +
    'Android-side services that depend on it fail with timeouts or binder errors ' +
    'that do not mention the HAL at all, so this line is often the real answer to a ' +
    'much noisier symptom higher up.',
  nextSteps: [
    'Check for a tombstone from the same pid — the service may have crashed rather than exited cleanly.',
    'Look for an SELinux denial just before the exit; a blocked device-node open is a classic cause.',
    'Inspect the .rc file for the service to see its dependencies and restart policy.',
  ],
  docsUrl: 'https://android.googlesource.com/platform/system/core/+/master/init/README.md',
})

const criticalProcess = patternRule({
  id: 'critical-process-failure',
  title: 'Critical process failed too many times',
  severity: 'critical',
  category: 'boot',
  confidence: 1,
  tag: /^init$/,
  pattern: /critical process '?([^'\s]+)'?.*?(?:exited too many times|Rebooting)/i,
  groupKey: (m) => m[1],
  summary: (m) => `Critical process '${m[1]}' failed repeatedly and forced a reboot`,
  explanation:
    'init marks certain services critical. If one keeps dying within the boot ' +
    'window, init reboots the device — usually into the bootloader or recovery. ' +
    'This is a hard bring-up blocker and always has a crash or a denial behind it.',
  nextSteps: [
    'Find the first failure of this service, not the last — the later ones are just the retry loop.',
    'Check for a tombstone and for SELinux denials against this service’s domain.',
  ],
})

const bootCompleted = patternRule({
  id: 'boot-completed',
  title: 'Boot completed',
  severity: 'info',
  category: 'boot',
  confidence: 1,
  pattern: /Boot is finished|boot_progress_enable_screen|sys\.boot_completed=1/,
  summary: () => 'The device finished booting',
  explanation:
    'A marker rather than a problem. Useful as a reference point: findings before ' +
    'it are boot-time issues, findings after it are runtime issues, and the two ' +
    'usually have different causes.',
  nextSteps: ['Use this timestamp to separate boot problems from runtime problems.'],
})

/** Markers that mean "a boot sequence started here". */
const BOOT_START_MARKERS = [
  /init first stage started/i,
  /Entered the Android system server/i,
  /boot_progress_start/,
  /Zygote server starts/i,
]

/** Two boots in one capture is suspicious; this many is a loop. */
const BOOT_LOOP_THRESHOLD = 3

/**
 * Repeated boot sequences in a single log. Counted across the whole capture
 * because no individual line distinguishes a reboot from a first boot.
 */
export const bootLoopRule: Rule = {
  id: 'boot-loop',
  match(ctx: RuleContext): Finding[] {
    const starts: LogEntry[] = []

    for (const entry of ctx.entries) {
      if (BOOT_START_MARKERS.some((re) => re.test(entry.message))) {
        // Several markers fire per boot; collapse ones within 10 seconds of the
        // previous so a single boot counts once.
        const last = starts[starts.length - 1]
        if (last && last.ts !== null && entry.ts !== null && entry.ts - last.ts < 10_000) {
          continue
        }
        starts.push(entry)
      }
    }

    if (starts.length < BOOT_LOOP_THRESHOLD) return []

    const spanMs =
      starts[0].ts !== null && starts[starts.length - 1].ts !== null
        ? starts[starts.length - 1].ts! - starts[0].ts!
        : null

    return [
      makeFinding({
        id: 'boot-loop',
        ruleId: 'boot-loop',
        title: 'Device is boot looping',
        severity: 'critical',
        category: 'boot',
        confidence: 0.85,
        // Anchored at the LAST boot, not the first. A boot loop is caused by
        // whatever failed during the preceding attempts, and a finding stamped
        // at the very first boot marker can never have a cause that precedes
        // it — which would leave every boot loop looking self-inflicted.
        ts: starts[starts.length - 1].ts,
        summary:
          `${starts.length} separate boot sequences appear in this log` +
          (spanMs ? ` within ${(spanMs / 1000).toFixed(0)} seconds` : ''),
        explanation:
          'The system started booting several times in one capture, so it is ' +
          'restarting before reaching a stable state. The cause is whatever failed ' +
          'at the end of the *first* boot — every later attempt repeats the same ' +
          'failure and adds nothing.',
        nextSteps: [
          'Analyse only the first boot sequence; ignore the repeats.',
          'Look for a critical init service failing, or a system_server crash, just before the second boot marker.',
          'Capture with `adb logcat -b all` from a cold boot to make sure the first failure is in the log at all.',
        ],
        evidence: starts,
        occurrences: starts.length,
      }),
    ]
  },
}

export const bootRules: Rule[] = [
  initServiceExit,
  criticalProcess,
  bootCompleted,
  bootLoopRule,
]
