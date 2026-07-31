/**
 * Application Not Responding.
 *
 * The `Reason:` line is what makes an ANR diagnosable — it says which watchdog
 * fired and how long it waited, and each kind points at a different place to
 * look. An ANR with no reason parsed is nearly useless, so we work to get it.
 */
import { makeFinding, patternRule } from './helpers'
import type { Finding, Rule, RuleContext, Severity } from './types'

const RE_ANR_IN = /^ANR in (\S+)(?:\s+\((.*)\))?/
const RE_ANR_PID = /^PID:\s*(\d+)/
const RE_ANR_REASON = /^Reason:\s*(.*)/
/** `Load: 25.11 / 18.6 / 12.32` — 1/5/15 minute load averages. */
const RE_ANR_LOAD = /^Load:\s*([\d.]+)\s*\/\s*([\d.]+)\s*\/\s*([\d.]+)/

interface ReasonClass {
  kind: string
  explanation: string
  nextSteps: string[]
  severity: Severity
}

/**
 * Map an ANR `Reason:` to what actually blocked, and what to do about it.
 * Ordered — the first pattern that matches wins.
 */
const REASON_CLASSES: { pattern: RegExp; value: ReasonClass }[] = [
  {
    pattern: /Input dispatching timed out/i,
    value: {
      kind: 'input dispatch timeout',
      severity: 'high',
      explanation:
        'The window did not consume an input event within 5 seconds, so the ' +
        'main thread was blocked or the window was never ready to receive input. ' +
        'In a vehicle HMI this is the ANR class users actually notice, because it ' +
        'means a touch on the centre display did nothing.',
      nextSteps: [
        'Open the matching entry in /data/anr/traces.txt and read the `main` thread stack — that stack is the blockage.',
        'If `main` is in a binder transaction, the real fault is in the process on the other end, not this one.',
        'If `main` is waiting on a lock, find which thread holds it — that thread is the actual culprit.',
      ],
    },
  },
  {
    pattern: /Broadcast of Intent/i,
    value: {
      kind: 'broadcast timeout',
      severity: 'high',
      explanation:
        'A broadcast receiver did not return from onReceive() in time — 10 seconds ' +
        'for a foreground broadcast, 60 for a background one. Receivers run on the ' +
        'main thread, so any blocking work inside one causes this.',
      nextSteps: [
        'Move the work out of onReceive() — use goAsync() or hand off to a JobScheduler/WorkManager job.',
        'Check whether the receiver is doing disk or network I/O directly.',
        'On AAOS, boot-time broadcasts pile up behind a slow CarService; check whether CarService was still starting.',
      ],
    },
  },
  {
    pattern: /executing service|Context\.startForegroundService/i,
    value: {
      kind: 'service timeout',
      severity: 'high',
      explanation:
        'A service did not finish starting within the timeout (20s foreground, ' +
        '200s background), or a foreground service failed to call startForeground() ' +
        'in time. Service lifecycle callbacks also run on the main thread.',
      nextSteps: [
        'Check onCreate()/onStartCommand() for blocking work.',
        'For a foreground service, confirm startForeground() is called promptly and unconditionally.',
        'Look for a binder call inside the lifecycle callback that hung.',
      ],
    },
  },
  {
    pattern: /ContentProvider not responding|ContentProvider/i,
    value: {
      kind: 'content provider timeout',
      severity: 'high',
      explanation:
        'A ContentProvider did not publish or respond in time. The client blocks ' +
        'in a binder call to the provider process, so the provider process is where ' +
        'the fault lives.',
      nextSteps: [
        'Look at the provider process, not the client that reported the ANR.',
        'Check whether the provider was killed or was still starting up.',
      ],
    },
  },
  {
    pattern: /^\s*$|unknown/i,
    value: {
      kind: 'unspecified',
      severity: 'medium',
      explanation:
        'An ANR was reported without a classifiable reason. The traces file is ' +
        'the only reliable source of detail here.',
      nextSteps: ['Pull /data/anr/traces.txt and read the main thread stack.'],
    },
  },
]

function classifyReason(reason: string): ReasonClass {
  for (const { pattern, value } of REASON_CLASSES) {
    if (pattern.test(reason)) return value
  }
  return REASON_CLASSES[REASON_CLASSES.length - 1].value
}

export const anrRule: Rule = {
  id: 'anr',
  match(ctx: RuleContext): Finding[] {
    const findings = new Map<string, Finding>()

    for (const entry of ctx.entries) {
      const anr = RE_ANR_IN.exec(entry.message)
      if (!anr) continue
      // `ANR in` is printed by ActivityManager; anything else is someone
      // quoting it (a stack trace, a test log) and would be a false positive.
      if (!/ActivityManager|ActivityTaskManager/.test(entry.tag)) continue

      const process = anr[1]
      const component = anr[2]
      const block = ctx.blockOf(entry)

      let pid = entry.pid ?? undefined
      let reason = ''
      let load = ''

      for (const line of block) {
        const pidMatch = RE_ANR_PID.exec(line.message)
        if (pidMatch) {
          pid = Number(pidMatch[1])
          continue
        }
        const reasonMatch = RE_ANR_REASON.exec(line.message)
        if (reasonMatch) {
          reason = reasonMatch[1].trim()
          continue
        }
        const loadMatch = RE_ANR_LOAD.exec(line.message)
        if (loadMatch) load = loadMatch[1]
      }

      const classified = classifyReason(reason)
      const key = `${process}|${classified.kind}`
      if (findings.has(key)) {
        findings.get(key)!.occurrences++
        continue
      }

      const summaryParts = [`${process} stopped responding (${classified.kind})`]
      if (component) summaryParts.push(`in ${component}`)
      if (reason) summaryParts.push(`— ${reason}`)

      const nextSteps = [...classified.nextSteps]
      // A high 1-minute load average reframes the whole finding: the app may be
      // fine and the device simply overloaded.
      if (load && Number(load) > 8) {
        nextSteps.unshift(
          `System load was ${load} at the time — the device was heavily loaded, so treat this ANR as a symptom of overall contention rather than a bug in ${process}.`,
        )
      }

      findings.set(
        key,
        makeFinding({
          id: `anr:${key}`,
          ruleId: 'anr',
          title: 'Application not responding (ANR)',
          severity: classified.severity,
          category: 'anr',
          confidence: 1,
          ts: entry.ts,
          pid,
          process,
          summary: summaryParts.join(' '),
          explanation: classified.explanation,
          nextSteps,
          evidence: block,
          occurrences: 1,
          docsUrl: 'https://developer.android.com/topic/performance/vitals/anr',
        }),
      )
    }

    return [...findings.values()]
  },
}

/**
 * Dropped frames. Not a failure on its own, but a strong hint about which
 * process was already struggling before an ANR landed on it.
 */
export const jankRule: Rule = patternRule({
  id: 'main-thread-jank',
  title: 'Main thread doing too much work',
  severity: 'low',
  category: 'perf',
  confidence: 0.8,
  tag: /^Choreographer$/,
  // 30 frames is about half a second of freeze. Below that this fires on
  // healthy apps during ordinary activity startup and is pure noise —
  // Choreographer reports single-digit skips constantly.
  pattern: /Skipped ([3-9]\d|\d{3,}) frames!/,
  groupKey: (_m, e) => String(e.pid),
  summary: (m, e, ctx) =>
    `${ctx.processName(e.pid)} skipped ${m[1]} frames — its main thread was blocked for roughly ${Math.round((Number(m[1]) * 1000) / 60)}ms`,
  explanation:
    'Choreographer reports when the UI thread misses vsync deadlines. Large skips ' +
    'mean the main thread was blocked long enough for the user to see a freeze, and ' +
    'a process that regularly skips frames is the one most likely to hit an ANR next.',
  nextSteps: [
    'Profile the main thread with Perfetto or Systrace around this timestamp.',
    'Look for disk I/O, synchronous binder calls, or large layout passes on the UI thread.',
  ],
})

export const anrRules: Rule[] = [anrRule, jankRule]
