/**
 * Causal correlation between findings.
 *
 * This is the part that makes the tool worth using. A real log produces dozens
 * of findings, and most of them are consequences of one or two actual faults.
 * Reading a flat severity-sorted list leads engineers straight to the loudest
 * symptom — typically a wall of DeadObjectExceptions — rather than to the HAL
 * death that caused them thirty lines earlier.
 *
 * The model is deliberately simple and explicit: a hand-written table of
 * directed "A can cause B" links, each with a time window. It is auditable,
 * every link encodes a real fact about how Android behaves, and it is honest
 * about being a heuristic — we say "likely caused by", never "caused by".
 */
import type { Finding } from '../rules/types'

interface CausalLink {
  /** Rule id of the cause. */
  cause: string
  /** Rule id of the effect. */
  effect: string
  /** How long after the cause the effect can still be attributed to it. */
  windowMs: number
  /** Require both findings to name the same process. */
  samePid?: boolean
  /** Shown in the UI to explain the link. */
  reason: string
}

/**
 * Every link here states a mechanism, not a coincidence. Windows are generous
 * on the cause side because logs are frequently captured with coarse buffering,
 * and tight where the mechanism itself is fast.
 */
const CAUSAL_LINKS: CausalLink[] = [
  // --- Automotive cascades -------------------------------------------------
  {
    cause: 'vhal-death',
    effect: 'car-service-crash',
    windowMs: 15_000,
    reason: 'CarService deliberately restarts when the Vehicle HAL binder link drops',
  },
  {
    cause: 'vhal-death',
    effect: 'dead-object',
    windowMs: 60_000,
    reason: 'car API clients hold binder proxies into the HAL that died',
  },
  {
    cause: 'vhal-death',
    effect: 'car-property-error',
    windowMs: 60_000,
    reason: 'property reads and writes fail once the HAL is gone',
  },
  {
    cause: 'car-service-crash',
    effect: 'dead-object',
    windowMs: 60_000,
    reason: 'every android.car client loses its binder to CarService',
  },
  {
    cause: 'car-service-crash',
    effect: 'car-property-error',
    windowMs: 30_000,
    reason: 'CarPropertyService goes away with CarService',
  },
  {
    cause: 'vhal-death',
    effect: 'java-crash',
    windowMs: 30_000,
    reason: 'a Java client of the HAL threw when its binder went away',
  },
  {
    cause: 'automotive-hal-missing',
    effect: 'car-service-crash',
    windowMs: 120_000,
    reason: 'CarService cannot start without its HAL',
  },
  {
    cause: 'automotive-hal-missing',
    effect: 'vhal-death',
    windowMs: 120_000,
    reason: 'the HAL never registered, so the link was never established',
  },
  {
    cause: 'automotive-hal-missing',
    effect: 'java-crash',
    windowMs: 120_000,
    reason: 'the Java service threw when its HAL never appeared',
  },
  {
    cause: 'hal-service-timeout',
    effect: 'java-crash',
    windowMs: 120_000,
    reason: 'the caller gave up waiting for the service and threw',
  },
  {
    cause: 'car-power-state',
    effect: 'am-kill',
    windowMs: 60_000,
    reason: 'processes are suspended or killed during a power state transition',
  },
  {
    cause: 'car-power-state',
    effect: 'anr',
    windowMs: 30_000,
    reason: 'a process suspended mid-transition stops responding',
  },
  {
    cause: 'car-ux-restrictions',
    effect: 'anr',
    windowMs: 15_000,
    reason: 'activities are torn down when restrictions change',
  },

  // --- init / HAL bring-up -------------------------------------------------
  {
    cause: 'init-service-exit',
    effect: 'automotive-hal-missing',
    windowMs: 60_000,
    reason: 'the HAL process exited before it could register',
  },
  {
    cause: 'init-service-exit',
    effect: 'hal-service-timeout',
    windowMs: 60_000,
    reason: 'clients wait for a service whose process exited',
  },
  {
    cause: 'init-service-exit',
    effect: 'vhal-death',
    windowMs: 30_000,
    reason: 'the HAL was started by init and exited',
  },
  {
    cause: 'selinux-denial',
    effect: 'init-service-exit',
    windowMs: 15_000,
    reason: 'a denied operation during startup commonly aborts the service',
  },
  {
    cause: 'selinux-denial',
    effect: 'automotive-hal-missing',
    windowMs: 30_000,
    reason: 'a denial can block the HAL from registering with the service manager',
  },
  {
    cause: 'selinux-denial',
    effect: 'critical-process-failure',
    windowMs: 60_000,
    reason: 'the denied operation is what keeps killing the service',
  },
  {
    cause: 'init-service-exit',
    effect: 'critical-process-failure',
    windowMs: 60_000,
    reason: 'the repeated exits are what init eventually gives up on',
  },
  // Boot-loop windows are wide on purpose: a loop spans every failed attempt,
  // and the cause sits in the first one while the finding is anchored at the
  // last. Minutes, not seconds.
  {
    cause: 'critical-process-failure',
    effect: 'boot-loop',
    windowMs: 900_000,
    reason: 'init reboots the device when a critical process keeps failing',
  },
  {
    cause: 'java-crash',
    effect: 'boot-loop',
    windowMs: 900_000,
    reason: 'a crash during startup restarts the boot sequence',
  },
  {
    cause: 'automotive-hal-missing',
    effect: 'boot-loop',
    windowMs: 900_000,
    reason: 'the system cannot finish booting without its automotive HAL',
  },

  // --- Memory pressure -----------------------------------------------------
  {
    cause: 'gc-thrash',
    effect: 'out-of-memory',
    windowMs: 180_000,
    samePid: true,
    reason: 'sustained collection precedes heap exhaustion',
  },
  {
    cause: 'gc-thrash',
    effect: 'anr',
    windowMs: 60_000,
    samePid: true,
    reason: 'time spent in GC stalls the main thread',
  },
  {
    cause: 'gc-thrash',
    effect: 'main-thread-jank',
    windowMs: 60_000,
    samePid: true,
    reason: 'GC pauses show up as skipped frames',
  },
  {
    cause: 'out-of-memory',
    effect: 'java-crash',
    windowMs: 10_000,
    samePid: true,
    reason: 'an unhandled OutOfMemoryError kills the process',
  },
  {
    cause: 'heap-growth',
    effect: 'out-of-memory',
    windowMs: 60_000,
    samePid: true,
    reason: 'the heap was already being expanded to fit oversized allocations',
  },
  {
    cause: 'heap-growth',
    effect: 'native-oom',
    windowMs: 60_000,
    samePid: true,
    reason: 'the heap was already being expanded to fit oversized allocations',
  },
  {
    cause: 'native-oom',
    effect: 'out-of-memory',
    windowMs: 10_000,
    samePid: true,
    reason: 'the runtime reports the failed allocation just before throwing',
  },
  {
    cause: 'gc-thrash',
    effect: 'lmk-kill',
    windowMs: 120_000,
    // Deliberately not samePid: the process that leaks is rarely the process
    // that gets reclaimed. lmkd kills the cheapest victim, not the culprit.
    reason: 'one process consuming memory forces lmkd to reclaim from another',
  },
  {
    cause: 'lmk-kill',
    effect: 'dead-object',
    windowMs: 30_000,
    reason: 'clients were mid-call to the process that was reclaimed',
  },
  {
    cause: 'lmk-kill',
    effect: 'anr',
    windowMs: 30_000,
    reason: 'memory pressure slows every process on the device',
  },
  {
    cause: 'blocking-gc',
    effect: 'main-thread-jank',
    windowMs: 30_000,
    samePid: true,
    reason: 'the thread was stalled waiting for collection',
  },

  // --- Process death -> downstream failures --------------------------------
  {
    cause: 'java-crash',
    effect: 'dead-object',
    windowMs: 30_000,
    reason: 'callers still held a binder proxy into the crashed process',
  },
  {
    cause: 'native-crash',
    effect: 'dead-object',
    windowMs: 30_000,
    reason: 'callers still held a binder proxy into the crashed process',
  },
  {
    cause: 'native-crash',
    effect: 'vhal-death',
    windowMs: 15_000,
    reason: 'the HAL process died natively',
  },
  {
    cause: 'native-crash',
    effect: 'car-service-crash',
    windowMs: 15_000,
    reason: 'a native crash in a car-related process brings CarService down',
  },
  {
    cause: 'native-crash',
    effect: 'java-crash',
    windowMs: 30_000,
    reason: 'a native dependency died underneath the Java process',
  },
  {
    cause: 'watchdog-kill',
    effect: 'dead-object',
    windowMs: 60_000,
    reason: 'system_server was killed while clients held binders to it',
  },
  {
    cause: 'watchdog-kill',
    effect: 'car-service-crash',
    windowMs: 60_000,
    reason: 'CarServiceHelperService dies with system_server',
  },
  {
    cause: 'transaction-too-large',
    effect: 'java-crash',
    windowMs: 5_000,
    samePid: true,
    reason: 'an uncaught TransactionTooLargeException kills the process',
  },

  // --- Contention -> ANR ---------------------------------------------------
  {
    cause: 'binder-pool-starved',
    effect: 'anr',
    windowMs: 30_000,
    reason: 'callers block for the whole starvation window',
  },
  {
    cause: 'slow-binder',
    effect: 'anr',
    windowMs: 20_000,
    reason: 'a synchronous binder call held the main thread',
  },
  {
    cause: 'hal-service-timeout',
    effect: 'anr',
    windowMs: 30_000,
    reason: 'a thread blocked waiting for a HAL that never appeared',
  },
  {
    cause: 'binder-transaction-failed',
    effect: 'java-crash',
    windowMs: 10_000,
    samePid: true,
    reason: 'a failed transaction surfaces as an exception in the caller',
  },
  {
    cause: 'main-thread-jank',
    effect: 'anr',
    windowMs: 30_000,
    samePid: true,
    reason: 'the main thread was already blocked before the ANR fired',
  },
  {
    cause: 'watchdog-blocked',
    effect: 'watchdog-kill',
    windowMs: 180_000,
    reason: 'the watchdog kills after the blocked handler passes its timeout',
  },
  {
    cause: 'car-watchdog',
    effect: 'am-kill',
    windowMs: 30_000,
    reason: 'the car watchdog terminates unhealthy clients',
  },
]

/** Fallback ordering window when the log has no timestamps, in lines. */
const LINE_WINDOW = 3000

export interface CorrelationEdge {
  causeId: string
  effectId: string
  reason: string
}

/**
 * Position of a finding for ordering purposes: its timestamp when the log has
 * one, otherwise its first cited line number.
 */
function positionOf(finding: Finding): { ts: number | null; line: number } {
  return {
    ts: finding.ts,
    line: finding.evidence.length > 0 ? finding.evidence[0].lineIndex : 0,
  }
}

/**
 * Link findings to their likely causes.
 *
 * Mutates `causes`/`effects` on the findings and returns the edge list for the
 * UI. Runs in O(links x findings^2 / grouping) — fine, because rules collapse
 * repeats so the finding count stays in the dozens even for a huge log.
 */
export function correlate(findings: Finding[]): CorrelationEdge[] {
  const byRule = new Map<string, Finding[]>()
  for (const finding of findings) {
    const list = byRule.get(finding.ruleId)
    if (list) list.push(finding)
    else byRule.set(finding.ruleId, [finding])
  }

  for (const finding of findings) {
    finding.causes = []
    finding.effects = []
  }

  const edges: CorrelationEdge[] = []
  const seen = new Set<string>()

  for (const link of CAUSAL_LINKS) {
    const causes = byRule.get(link.cause)
    const effects = byRule.get(link.effect)
    if (!causes || !effects) continue

    for (const effect of effects) {
      const effectPos = positionOf(effect)

      for (const cause of causes) {
        if (cause.id === effect.id) continue
        if (link.samePid && cause.pid !== effect.pid) continue

        const causePos = positionOf(cause)

        // The cause must come first, and close enough to be plausible.
        let withinWindow: boolean
        if (causePos.ts !== null && effectPos.ts !== null) {
          const delta = effectPos.ts - causePos.ts
          withinWindow = delta >= 0 && delta <= link.windowMs
        } else {
          const delta = effectPos.line - causePos.line
          withinWindow = delta >= 0 && delta <= LINE_WINDOW
        }
        if (!withinWindow) continue

        const key = `${cause.id}->${effect.id}`
        if (seen.has(key)) continue
        seen.add(key)

        cause.effects!.push(effect.id)
        effect.causes!.push(cause.id)
        edges.push({ causeId: cause.id, effectId: effect.id, reason: link.reason })
      }
    }
  }

  return edges
}
