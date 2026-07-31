/**
 * Binder / IPC failures.
 *
 * These matter disproportionately on AAOS because so much of the stack is
 * cross-process: the app talks to CarService, CarService talks to the Vehicle
 * HAL, the HAL talks to vendor code. A binder failure anywhere in that chain
 * surfaces as an unrelated-looking error at the top, which is exactly the kind
 * of misattribution this tool exists to prevent.
 */
import { patternRule } from './helpers'
import type { Rule } from './types'

const failedTransaction = patternRule({
  id: 'binder-transaction-failed',
  title: 'Binder transaction failed',
  severity: 'high',
  category: 'ipc',
  confidence: 0.9,
  pattern: /(?:!!!\s*)?FAILED BINDER TRANSACTION(?:\s*!!!)?(?:\s*\(parcel size = (\d+)\))?/i,
  groupKey: (_m, e) => `${e.pid}|${e.tag}`,
  summary: (m, e, ctx) =>
    `Binder transaction from ${ctx.processName(e.pid)} failed` +
    (m[1] ? ` with a ${formatBytes(Number(m[1]))} parcel` : ''),
  explanation:
    'A binder call could not be delivered. The usual causes are the target ' +
    'process having died mid-call, an oversized parcel exceeding the 1MB ' +
    'per-process transaction buffer, or the target refusing the transaction. ' +
    'The caller normally sees this as a RemoteException or a silently-null result.',
  nextSteps: [
    'Identify the target process and check whether it died just before this line.',
    'If a parcel size is reported, compare it against the 1MB binder buffer — the buffer is shared across all in-flight transactions in the process, so a large call can fail even well under the limit.',
    'Look for a matching DeadObjectException on the caller side.',
  ],
  docsUrl: 'https://developer.android.com/reference/android/os/TransactionTooLargeException',
})

const transactionTooLarge = patternRule({
  id: 'transaction-too-large',
  title: 'Binder parcel exceeded the transaction buffer',
  severity: 'high',
  category: 'ipc',
  confidence: 1,
  pattern: /TransactionTooLargeException(?::\s*data parcel size (\d+) bytes)?/,
  groupKey: (_m, e) => `${e.pid}|${e.tag}`,
  summary: (m, e, ctx) =>
    `${ctx.processName(e.pid)} tried to send ${m[1] ? formatBytes(Number(m[1])) : 'an oversized parcel'} over binder`,
  explanation:
    'Binder gives each process a single 1MB transaction buffer shared by every ' +
    'in-flight call. Exceeding it throws TransactionTooLargeException. Because the ' +
    'buffer is shared, this often fires well below 1MB when several transactions ' +
    'overlap — which is why it can look intermittent.',
  nextSteps: [
    'Find the call sending bulk data — large Bundles, Bitmaps, and long lists of Parcelables are the usual offenders.',
    'Page the data or hand it over via a ContentProvider, an Ashmem region, or a file descriptor instead.',
    'If this happens during Activity save state, shrink what goes into onSaveInstanceState().',
  ],
  docsUrl: 'https://developer.android.com/reference/android/os/TransactionTooLargeException',
})

const deadObject = patternRule({
  id: 'dead-object',
  title: 'Call into a dead process',
  severity: 'high',
  category: 'ipc',
  confidence: 0.95,
  pattern: /DeadObjectException|DeadSystemException|Binder has died|binderDied/,
  groupKey: (_m, e) => `${e.pid}|${e.tag}`,
  summary: (_m, e, ctx) =>
    `${ctx.processName(e.pid)} (tag ${e.tag}) called into a process that had already died`,
  explanation:
    'The remote end of a binder interface went away. The exception is reported by ' +
    'the surviving caller, so this finding names the victim, not the cause — the ' +
    'process that actually died is the thing to fix, and it died slightly earlier ' +
    'in the log.',
  nextSteps: [
    'Look immediately above this line for a crash, an LMK kill, or a watchdog kill.',
    'Register a DeathRecipient and rebind rather than caching the binder proxy indefinitely.',
    'On AAOS, a DeadObjectException from a Car API call usually means CarService itself restarted.',
  ],
})

const binderPoolStarved = patternRule({
  id: 'binder-pool-starved',
  title: 'Binder thread pool exhausted',
  severity: 'medium',
  category: 'ipc',
  confidence: 0.9,
  pattern: /binder thread pool \((\d+) threads?\) starved for (\d+)\s*ms/i,
  groupKey: (_m, e) => String(e.pid),
  summary: (m, e, ctx) =>
    `${ctx.processName(e.pid)} ran out of binder threads (${m[1]} in the pool) for ${m[2]}ms`,
  explanation:
    'Every binder thread in the process was busy, so incoming transactions queued. ' +
    'Callers block for the whole starvation window, which is a very common hidden ' +
    'cause of ANRs in a *different* process from the one at fault.',
  nextSteps: [
    'Find the long-running binder calls in this process and move the work off the binder thread.',
    'Check for a binder call that itself blocks on another binder call — nested synchronous IPC drains the pool quickly.',
    'Correlate the starvation window with any ANR reported nearby.',
  ],
})

const slowBinder = patternRule({
  id: 'slow-binder',
  title: 'Slow binder call',
  severity: 'medium',
  category: 'ipc',
  confidence: 0.8,
  pattern: /(?:Slow Binder|blocking call to|Slow operation).*?took\s+(\d+)\s*ms/i,
  groupKey: (_m, e) => `${e.pid}|${e.tag}`,
  summary: (m, e, ctx) =>
    `A binder call from ${ctx.processName(e.pid)} took ${m[1]}ms`,
  explanation:
    'A synchronous binder call blocked its caller for an unusually long time. If ' +
    'the caller was a main thread, this is a direct step towards an ANR; if it was ' +
    'a binder thread, it contributes to pool starvation.',
  nextSteps: [
    'Identify the receiving service and what it was doing at this timestamp.',
    'Make the call asynchronous (oneway) if the result is not needed immediately.',
  ],
})

const hidlTimeout = patternRule({
  id: 'hal-service-timeout',
  title: 'Waiting for a HAL service',
  severity: 'high',
  category: 'ipc',
  confidence: 0.9,
  // The target must look like a fully-qualified interface name (three or more
  // dot-separated segments). Without that this also matches an ANR reason line
  // — "Waited 5001ms for MotionEvent" — and reports an input timeout as a
  // missing HAL, which sends the reader to entirely the wrong subsystem.
  pattern: /Waited (?:one second|(\d+)\s*m?s) for (\S*\w+(?:\.\w+){2,}\S*)/i,
  groupKey: (m) => m[2],
  summary: (m) =>
    `Something is blocked waiting for the HAL interface ${m[2]} to register`,
  explanation:
    'A client called getService() on a HAL interface that has not registered with ' +
    'hwservicemanager/servicemanager. The client blocks and retries. This means the ' +
    'HAL process failed to start, crashed during startup, or is missing from the ' +
    'build — on AAOS it is one of the most common bring-up failures.',
  nextSteps: [
    'Check whether the HAL process is running: `adb shell lshal | grep <interface>`.',
    'Look for an init service for the HAL that exited or is restarting.',
    'Confirm the interface is declared in the device manifest (`vintf` fragment), otherwise it never registers.',
    'Check for an SELinux denial blocking the HAL from registering.',
  ],
  docsUrl: 'https://source.android.com/docs/core/architecture/hidl',
})

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)}MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)}KB`
  return `${bytes} bytes`
}

export const binderRules: Rule[] = [
  failedTransaction,
  transactionTooLarge,
  deadObject,
  binderPoolStarved,
  slowBinder,
  hidlTimeout,
]
