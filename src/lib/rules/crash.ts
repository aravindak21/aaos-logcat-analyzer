/**
 * Process death: Java exceptions and native (tombstone) crashes.
 *
 * Both are written as custom rules rather than `patternRule` because the useful
 * information is not on the line that matches. `FATAL EXCEPTION: main` tells you
 * nothing; the exception class two lines down and the `Caused by:` chain below
 * that are the whole story, and reporting the deepest cause instead of the
 * outermost wrapper is the difference between a useful finding and noise.
 */
import type { LogEntry } from '../parser/types'
import { makeFinding } from './helpers'
import type { Finding, Rule, RuleContext } from './types'

const RE_FATAL = /^FATAL EXCEPTION(?:\s+IN SYSTEM PROCESS)?:\s*(\S+)/
const RE_PROCESS_LINE = /^Process:\s*(\S+?),\s*PID:\s*(\d+)/
/** A bare throwable line: `java.lang.IllegalStateException: Vehicle HAL not ready` */
const RE_THROWABLE = /^([a-zA-Z][\w.$]*(?:Exception|Error|Throwable))(?::\s*(.*))?$/
const RE_CAUSED_BY = /^Caused by:\s*([a-zA-Z][\w.$]*)(?::\s*(.*))?/
/** First application frame in a stack, ignoring framework frames. */
const RE_STACK_FRAME = /^\s*at\s+([\w.$]+)\.([\w$<>]+)\(([^)]*)\)/

const FRAMEWORK_PREFIXES = [
  'android.',
  'androidx.',
  'com.android.internal.',
  'java.',
  'javax.',
  'kotlin.',
  'kotlinx.',
  'dalvik.',
  'libcore.',
  'sun.',
]

function isFrameworkFrame(className: string): boolean {
  return FRAMEWORK_PREFIXES.some((p) => className.startsWith(p))
}

/** Shorten `java.lang.IllegalStateException` to `IllegalStateException`. */
function shortName(fqcn: string): string {
  const idx = fqcn.lastIndexOf('.')
  return idx === -1 ? fqcn : fqcn.slice(idx + 1)
}

/**
 * Uncaught Java exception. `AndroidRuntime` prints this immediately before the
 * process is killed, so every one of these is a hard crash.
 */
export const javaCrashRule: Rule = {
  id: 'java-crash',
  match(ctx: RuleContext): Finding[] {
    const findings = new Map<string, Finding>()

    for (const entry of ctx.entries) {
      if (entry.tag !== 'AndroidRuntime') continue
      const fatal = RE_FATAL.exec(entry.message)
      if (!fatal) continue

      const thread = fatal[1]
      const block = ctx.blockOf(entry)

      let processName: string | undefined
      let pid = entry.pid ?? undefined
      let topThrowable = ''
      let topMessage = ''
      let deepestCause = ''
      let deepestCauseMessage = ''
      let appFrame = ''

      for (const line of block) {
        const msg = line.message

        const proc = RE_PROCESS_LINE.exec(msg)
        if (proc) {
          processName = proc[1]
          pid = Number(proc[2])
          continue
        }

        const caused = RE_CAUSED_BY.exec(msg)
        if (caused) {
          // Keep overwriting: the last `Caused by:` is the deepest, and that is
          // the one that actually explains the crash.
          deepestCause = caused[1]
          deepestCauseMessage = caused[2] ?? ''
          continue
        }

        if (!topThrowable) {
          const thrown = RE_THROWABLE.exec(msg.trim())
          if (thrown) {
            topThrowable = thrown[1]
            topMessage = thrown[2] ?? ''
            continue
          }
        }

        if (!appFrame) {
          const frame = RE_STACK_FRAME.exec(msg)
          if (frame && !isFrameworkFrame(frame[1])) {
            appFrame = `${shortName(frame[1])}.${frame[2]}(${frame[3]})`
          }
        }
      }

      const rootThrowable = deepestCause || topThrowable
      const rootMessage = deepestCause ? deepestCauseMessage : topMessage
      const process = processName ?? ctx.processName(entry.pid)
      const key = `${process}|${rootThrowable}`
      if (findings.has(key)) {
        const existing = findings.get(key)!
        existing.occurrences++
        continue
      }

      const isSystemProcess = entry.message.includes('IN SYSTEM PROCESS')
      const parts = [`${process} crashed on thread \`${thread}\``]
      if (rootThrowable) {
        parts.push(
          `with ${shortName(rootThrowable)}${rootMessage ? `: ${rootMessage}` : ''}`,
        )
      }
      if (deepestCause && topThrowable && deepestCause !== topThrowable) {
        parts.push(`(surfaced as ${shortName(topThrowable)})`)
      }
      if (appFrame) parts.push(`at ${appFrame}`)

      findings.set(
        key,
        makeFinding({
          id: `java-crash:${key}`,
          ruleId: 'java-crash',
          title: isSystemProcess ? 'System process crashed' : 'Uncaught Java exception',
          severity: 'critical',
          category: 'crash',
          confidence: 1,
          ts: entry.ts,
          pid,
          process,
          summary: parts.join(' '),
          explanation: isSystemProcess
            ? 'An uncaught exception reached the top of a thread inside system_server. ' +
              'The system process is restarted, which restarts every system service ' +
              'and usually looks to the user like a soft reboot. On AAOS this also ' +
              'tears down CarService and every car API client bound to it.'
            : 'An uncaught exception reached the top of a thread, so ART killed the ' +
              'process. The frame that matters is the deepest `Caused by:`; the ' +
              'outer exception is often just a framework wrapper around it.',
          nextSteps: [
            deepestCause
              ? `Start at the deepest cause (${shortName(deepestCause)}), not the outermost exception.`
              : 'Read the full stack trace in the evidence below.',
            appFrame
              ? `First non-framework frame is ${appFrame} — that is your code.`
              : 'The stack is entirely framework frames; look for a bad argument passed in from your code.',
            'Check what happened in the seconds before this crash — a binder death or a failed HAL call upstream often causes it.',
          ],
          evidence: block,
          occurrences: 1,
          docsUrl:
            'https://source.android.com/docs/core/tests/debug/understanding-logging',
        }),
      )
    }

    return [...findings.values()]
  },
}

const RE_SIGNAL =
  /^signal\s+(\d+)\s+\((\w+)\)(?:,\s*code\s+-?\d+\s+\(([\w_]+)\))?(?:,\s*fault addr\s+(\S+))?/
const RE_TOMBSTONE_PID = /^pid:\s*(\d+),\s*tid:\s*(\d+),\s*name:\s*(\S+)\s*>>>\s*(\S+)\s*<<</
const RE_ABORT_MESSAGE = /^Abort message:\s*'?(.*?)'?$/
/**
 * `#00 pc 000000000004e3c8  /apex/.../libc.so (abort+164)`
 *
 * The symbol group is greedy to the final `)`. C++ symbols contain their own
 * parentheses — `VehiclePropertyStore::readValue(int)+72` — and a lazy match
 * truncates mid-signature, producing visibly unbalanced output.
 */
const RE_BACKTRACE_FRAME = /^\s*#(\d+)\s+pc\s+[0-9a-f]+\s+(\S+)(?:\s+\((.*)\))?\s*$/

const SIGNAL_MEANING: Record<string, string> = {
  SIGSEGV: 'invalid memory access — a null or dangling pointer dereference',
  SIGABRT: 'the process aborted itself, usually from a failed assertion or an uncaught C++ exception',
  SIGBUS: 'misaligned or unmapped memory access',
  SIGILL: 'illegal instruction — often a corrupted function pointer or an ABI mismatch',
  SIGFPE: 'arithmetic fault, typically integer divide by zero',
  SIGTRAP: 'a trap instruction, frequently a deliberate debug check firing',
}

/**
 * Native crash. The `DEBUG` tag carries tombstones, which on AAOS very often
 * point at a vendor HAL rather than at Android itself.
 */
export const nativeCrashRule: Rule = {
  id: 'native-crash',
  match(ctx: RuleContext): Finding[] {
    const findings = new Map<string, Finding>()

    for (const entry of ctx.entries) {
      if (entry.tag !== 'DEBUG' && entry.tag !== 'crash_dump') continue
      const sig = RE_SIGNAL.exec(entry.message)
      if (!sig) continue

      const signalName = sig[2]
      const faultAddr = sig[4]
      const block = ctx.blockOf(entry)

      let process = ctx.processName(entry.pid)
      let threadName = ''
      let abortMessage = ''
      let topFrame = ''
      let pid = entry.pid ?? undefined

      for (const line of block) {
        const ident = RE_TOMBSTONE_PID.exec(line.message)
        if (ident) {
          pid = Number(ident[1])
          threadName = ident[3]
          process = ident[4]
          continue
        }
        const abort = RE_ABORT_MESSAGE.exec(line.message)
        if (abort) {
          abortMessage = abort[1]
          continue
        }
        if (!topFrame) {
          const frame = RE_BACKTRACE_FRAME.exec(line.message)
          // Frame #00 is where it died.
          if (frame && frame[1] === '00') {
            const lib = frame[2].split('/').pop() ?? frame[2]
            topFrame = frame[3] ? `${lib} (${frame[3]})` : lib
          }
        }
      }

      const key = `${process}|${signalName}|${topFrame}`
      if (findings.has(key)) {
        findings.get(key)!.occurrences++
        continue
      }

      const detail = [`${process} died from ${signalName}`]
      if (faultAddr && faultAddr !== '--------') detail.push(`at fault address ${faultAddr}`)
      if (topFrame) detail.push(`in ${topFrame}`)
      if (threadName) detail.push(`on thread ${threadName}`)
      if (abortMessage) detail.push(`— abort message: "${abortMessage}"`)

      findings.set(
        key,
        makeFinding({
          id: `native-crash:${key}`,
          ruleId: 'native-crash',
          title: 'Native crash (tombstone)',
          severity: 'critical',
          category: 'crash',
          confidence: 1,
          ts: entry.ts,
          pid,
          process,
          summary: detail.join(' '),
          explanation:
            `A native process or JNI library received ${signalName}` +
            (SIGNAL_MEANING[signalName] ? `: ${SIGNAL_MEANING[signalName]}.` : '.') +
            ' The full tombstone under /data/tombstones has the register dump and ' +
            'memory map, which the logcat excerpt does not. On automotive builds a ' +
            'crash in a vendor HAL process shows up here first, and the Android-side ' +
            'failures that follow are downstream of it.',
          nextSteps: [
            'Pull the matching tombstone: `adb pull /data/tombstones/`.',
            topFrame
              ? `Symbolize the backtrace — frame #00 is in ${topFrame}.`
              : 'Symbolize the backtrace with `ndk-stack` or `development/scripts/stack`.',
            abortMessage
              ? 'The abort message names the failed check — grep the vendor source for it.'
              : 'Check whether this process is a vendor HAL; if so the fault is below the Android framework.',
          ],
          evidence: block,
          occurrences: 1,
          docsUrl: 'https://source.android.com/docs/core/tests/debug',
        }),
      )
    }

    return [...findings.values()]
  },
}

export const crashRules: Rule[] = [javaCrashRule, nativeCrashRule]

/** Exported for the correlation layer, which needs to know a process died. */
export function isProcessDeathEntry(entry: LogEntry): boolean {
  return (
    RE_FATAL.test(entry.message) ||
    (entry.tag === 'DEBUG' && RE_SIGNAL.test(entry.message))
  )
}
