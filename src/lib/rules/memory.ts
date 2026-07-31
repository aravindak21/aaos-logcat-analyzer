/**
 * Memory pressure: low-memory kills, OOM, and GC thrash.
 *
 * The GC-thrash rule is deliberately statistical rather than signature-based.
 * A single GC line means nothing; hundreds of them in one process means that
 * process is minutes away from an OOM or an ANR, and no individual line in the
 * log says so.
 */
import { makeFinding, patternRule } from './helpers'
import type { LogEntry } from '../parser/types'
import type { Finding, Rule, RuleContext } from './types'

const lmkKill = patternRule({
  id: 'lmk-kill',
  title: 'Process killed under memory pressure',
  severity: 'high',
  category: 'memory',
  confidence: 0.95,
  pattern:
    /Kill\s+'([^']+)'\s*\((\d+)\)(?:,\s*uid\s+(\d+))?(?:,\s*adj\s+(-?\d+))?(?:.*?to free (\d+)\s*kB)?/,
  groupKey: (m) => m[1],
  // lmkd logs the kill; the finding is about its victim.
  subject: (m) => m[1],
  summary: (m) =>
    `${m[1]} (pid ${m[2]}) was killed by lmkd` +
    (m[4] ? ` at oom_adj ${m[4]}` : '') +
    (m[5] ? ` to reclaim ${(Number(m[5]) / 1024).toFixed(0)}MB` : ''),
  explanation:
    'The low memory killer daemon reclaimed memory by killing this process. The ' +
    'oom_adj score tells you what it was: values near 0 are foreground and killing ' +
    'one is a serious sign of pressure, while 900+ is a cached background process ' +
    'and killing it is entirely routine.',
  nextSteps: [
    'Check the oom_adj value — a kill above 900 is normal housekeeping, below 200 is not.',
    'Look for what allocated heavily just before this, using `dumpsys meminfo`.',
    'On AAOS, confirm whether the killed process was a car service or HMI component; those should be protected by their oom_adj configuration.',
  ],
  docsUrl: 'https://source.android.com/docs/core/perf/lmkd',
})

const amKill = patternRule({
  id: 'am-kill',
  title: 'ActivityManager killed a process',
  severity: 'medium',
  category: 'memory',
  confidence: 0.9,
  tag: /ActivityManager/,
  pattern: /Killing\s+(\d+):(\S+?)\/\S*\s*\(adj\s+(-?\d+)\)(?::\s*(.*))?/,
  groupKey: (m) => m[2],
  // ActivityManager logs the kill; the finding is about its victim.
  subject: (m) => m[2],
  summary: (m) =>
    `ActivityManager killed ${m[2]} (pid ${m[1]}, adj ${m[3]})` +
    (m[4] ? ` — ${m[4]}` : ''),
  explanation:
    'ActivityManager terminated the process itself, rather than lmkd doing it. The ' +
    'trailing reason distinguishes routine trimming from something that needs ' +
    'attention — "empty #17" is housekeeping, an excessive-CPU or crash-loop reason ' +
    'is not.',
  nextSteps: [
    'Read the stated reason; it is usually explicit about why.',
    'If the process was killed repeatedly, look for a restart loop rather than treating each kill separately.',
  ],
})

const outOfMemory = patternRule({
  id: 'out-of-memory',
  title: 'Java heap exhausted',
  severity: 'critical',
  category: 'memory',
  confidence: 1,
  pattern:
    /OutOfMemoryError(?::\s*Failed to allocate a (\d+) byte allocation with (\d+) free bytes)?/,
  groupKey: (_m, e) => String(e.pid),
  summary: (m, e, ctx) =>
    `${ctx.processName(e.pid)} ran out of Java heap` +
    (m[1]
      ? ` — a ${(Number(m[1]) / 1024).toFixed(0)}KB allocation failed with ${(Number(m[2]) / 1024).toFixed(0)}KB free`
      : ''),
  explanation:
    'The ART heap could not satisfy an allocation even after a blocking GC. Either ' +
    'the process leaked, or it genuinely needs more than its heap limit allows. ' +
    'Note the heap limit is per-process and set by the device configuration, so the ' +
    'same code can be fine on a phone and fail on a head unit.',
  nextSteps: [
    'Capture a heap dump: `adb shell am dumpheap <pid> /data/local/tmp/heap.hprof`, then inspect it in Android Studio.',
    'Look for retained Activity or Context references, unbounded caches, and large Bitmaps.',
    'Compare the failed allocation size against the free bytes — a huge single allocation is a different bug from slow leakage.',
  ],
})

const blockingGc = patternRule({
  id: 'blocking-gc',
  title: 'Thread blocked waiting for GC',
  severity: 'low',
  category: 'memory',
  confidence: 0.75,
  pattern: /Waiting for a blocking GC (\w+)/,
  groupKey: (m, e) => `${e.pid}|${m[1]}`,
  summary: (m, e, ctx) =>
    `${ctx.processName(e.pid)} stalled waiting for a blocking GC (${m[1]})`,
  explanation:
    'A thread had to wait for garbage collection to finish before it could ' +
    'allocate. Occasional waits are normal; frequent ones mean the heap is close ' +
    'to full and the process is spending real time in GC instead of doing work.',
  nextSteps: [
    'Check whether this process also reports skipped frames or an ANR nearby.',
    'Reduce allocation churn on hot paths.',
  ],
})

/** How many GC events in one process before we call it thrash. */
const GC_THRASH_THRESHOLD = 25

const RE_GC_EVENT =
  /(?:Background |Explicit |NativeAlloc )?(?:concurrent )?(?:copying |mark sweep )?GC freed|Waiting for a blocking GC/

/**
 * Sustained GC activity in a single process. Counted rather than matched,
 * because the signal is the rate, not any one line.
 */
export const gcThrashRule: Rule = {
  id: 'gc-thrash',
  match(ctx: RuleContext): Finding[] {
    const byProcess = new Map<number, LogEntry[]>()

    for (const entry of ctx.entries) {
      if (entry.pid === null) continue
      if (entry.tag !== 'art' && entry.tag !== 'dalvikvm') continue
      if (!RE_GC_EVENT.test(entry.message)) continue
      const list = byProcess.get(entry.pid)
      if (list) list.push(entry)
      else byProcess.set(entry.pid, [entry])
    }

    const findings: Finding[] = []
    for (const [pid, events] of byProcess) {
      if (events.length < GC_THRASH_THRESHOLD) continue

      const first = events[0]
      const last = events[events.length - 1]
      const spanMs =
        first.ts !== null && last.ts !== null ? last.ts - first.ts : null
      const rate =
        spanMs && spanMs > 0
          ? `${((events.length / spanMs) * 1000).toFixed(1)} collections/second`
          : `${events.length} collections`

      findings.push(
        makeFinding({
          id: `gc-thrash:${pid}`,
          ruleId: 'gc-thrash',
          title: 'Garbage collection thrash',
          severity: 'medium',
          category: 'memory',
          confidence: 0.7,
          ts: first.ts,
          pid,
          process: ctx.processName(pid),
          summary: `${ctx.processName(pid)} ran ${events.length} garbage collections (${rate})`,
          explanation:
            'Sustained collection at this rate means the heap is nearly full and ' +
            'ART is repeatedly reclaiming just enough to continue. The process ' +
            'spends a growing share of its time in GC, its main thread stalls, and ' +
            'it typically ends in either an OutOfMemoryError or an ANR. No single ' +
            'line in the log reports this — only the rate does.',
          nextSteps: [
            'Treat this as a leak until proven otherwise; take a heap dump while it is happening.',
            'Check whether an ANR or OOM follows shortly after in this same process.',
            'Look for allocation in a loop or a listener that is never unregistered.',
          ],
          evidence: events,
          occurrences: events.length,
        }),
      )
    }

    return findings
  },
}

const heapGrowth = patternRule({
  id: 'heap-growth',
  title: 'Heap grown to satisfy a large allocation',
  severity: 'low',
  category: 'memory',
  confidence: 0.8,
  tag: /^(?:dalvikvm|art)$/,
  pattern: /Grow heap \(frag case\) to ([\d.]+)MB for (\d+)-byte allocation/,
  groupKey: (_m, e) => String(e.pid),
  summary: (m, e, ctx) =>
    `${ctx.processName(e.pid)} grew its heap to ${m[1]}MB for a single ${(Number(m[2]) / 1024 / 1024).toFixed(1)}MB allocation`,
  explanation:
    'ART could not satisfy an allocation from the existing heap and had to ' +
    'expand it. A single multi-megabyte allocation is almost always a bitmap ' +
    'being decoded at full resolution. This is the step immediately before an ' +
    'OutOfMemoryError, and it names the size that caused it.',
  nextSteps: [
    'If the allocation is a bitmap, decode it downsampled with BitmapFactory.Options.inSampleSize rather than at source resolution.',
    'Check whether the heap keeps growing across this log — steady growth is a leak, one spike is a single oversized object.',
  ],
})

const nativeOom = patternRule({
  id: 'native-oom',
  title: 'Allocation failed',
  severity: 'high',
  category: 'memory',
  confidence: 0.9,
  tag: /^(?:dalvikvm|art)$/,
  pattern: /Out of memory on a (\d+)-byte allocation/,
  groupKey: (_m, e) => String(e.pid),
  summary: (m, e, ctx) =>
    `${ctx.processName(e.pid)} could not allocate ${(Number(m[1]) / 1024 / 1024).toFixed(1)}MB`,
  explanation:
    'The runtime reports the failed allocation size before throwing ' +
    'OutOfMemoryError. The size is the useful part: a request for tens of ' +
    'megabytes is one oversized object, while repeated small failures mean the ' +
    'heap is simply full.',
  nextSteps: [
    'Compare the requested size against the heap limit for this device.',
    'A matching OutOfMemoryError with a stack trace normally follows within milliseconds — read that for the call site.',
  ],
})

export const memoryRules: Rule[] = [
  lmkKill,
  amKill,
  outOfMemory,
  nativeOom,
  heapGrowth,
  blockingGc,
  gcThrashRule,
]
