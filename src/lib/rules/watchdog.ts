/**
 * The system_server watchdog.
 *
 * When this fires it is always the most severe thing in the log — but almost
 * never the root cause. The watchdog kills system_server because some monitored
 * lock was held too long, and the `Blocked in handler on` line immediately
 * before it names which one. That line is the actual finding.
 */
import { patternRule } from './helpers'
import type { Rule } from './types'

const watchdogKill = patternRule({
  id: 'watchdog-kill',
  title: 'Watchdog killed system_server',
  severity: 'critical',
  category: 'watchdog',
  confidence: 1,
  pattern: /WATCHDOG KILLING SYSTEM PROCESS:?\s*(.*)/,
  groupKey: (m) => m[1] || 'unspecified',
  summary: (m) =>
    m[1]
      ? `system_server was killed by the watchdog — blocked on ${m[1]}`
      : 'system_server was killed by the watchdog',
  explanation:
    'The system_server watchdog monitors a set of critical locks and handler ' +
    'threads. If any stays blocked past its timeout (60 seconds by default) the ' +
    'watchdog kills system_server to force recovery. The user sees this as the ' +
    'device appearing to reboot. On AAOS every car API client is torn down with it, ' +
    'so expect a cascade of DeadObjectExceptions immediately afterwards.',
  nextSteps: [
    'The named lock or handler is the symptom — find the thread that was holding it.',
    'Check /data/anr/traces.txt, which the watchdog dumps before killing.',
    'Look for a slow or hung binder call from system_server into another process; a HAL that stops responding will hang a system_server thread this way.',
  ],
  docsUrl: 'https://source.android.com/docs/core/tests/debug',
})

const watchdogBlocked = patternRule({
  id: 'watchdog-blocked',
  title: 'Watchdog reported a blocked handler',
  severity: 'high',
  category: 'watchdog',
  confidence: 0.95,
  tag: /^Watchdog$/,
  pattern: /Blocked in (?:handler on|monitor)\s+(.+?)(?:\s+\((\S+)\))?$/,
  groupKey: (m) => m[1],
  summary: (m) =>
    `system_server thread blocked in ${m[1]}${m[2] ? ` (${m[2]})` : ''}`,
  explanation:
    'The watchdog noticed a monitored handler or lock had not made progress. This ' +
    'is the warning that precedes a watchdog kill, and it names the specific ' +
    'subsystem that stopped responding — which makes it far more useful for ' +
    'diagnosis than the kill itself.',
  nextSteps: [
    'Identify what the named handler thread was doing — a synchronous call out of system_server is the usual answer.',
    'If this repeats without a kill, the subsystem is recovering slowly rather than deadlocking.',
  ],
})

export const watchdogRules: Rule[] = [watchdogKill, watchdogBlocked]
