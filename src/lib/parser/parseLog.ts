/**
 * Whole-document parsing: format detection, line parsing, multi-line stitching,
 * and the process table.
 *
 * The process table matters more than it looks. Findings that say
 * "pid 1284 died" are useless; findings that say "com.android.car died" are
 * actionable, and the mapping only exists in ActivityManager lines scattered
 * elsewhere in the log.
 */
import {
  RE_BUFFER_MARKER,
  RE_LONG_HEADER,
  detectFormat,
  extractBugreportLogcat,
} from './formats'
import { createTimeContext, buildTimestamp, parseLine } from './parseLine'
import type {
  LogEntry,
  LogFormat,
  LogLevel,
  LogStats,
  ParsedLog,
  ProcessInfo,
} from './types'

/**
 * Lines that continue the previous entry rather than starting a new one.
 *
 * Includes the interior markers of a tombstone (`signal`, `backtrace:`,
 * `Abort message:`). Those look like headers but appear *below* the
 * `*** ***` banner that actually opens the block — treating them as starts
 * splits one tombstone into three, which strands the `pid:` identity line
 * away from the `signal` line that the native-crash rule matches on.
 */
const RE_CONTINUATION =
  /^(?:\s+at\s|\s*Caused by:|\s*Suppressed:|\s*\.{3}\s+\d+\s+more|\s*#\d{2}\s+pc\s|\s+native:\s|\s*- locked\s|\s*- waiting\s|signal\s+\d+\s+\(|backtrace:|Abort message:|Cause:)/

/**
 * Messages that open a multi-line block.
 *
 * These are the headers whose *following* lines carry the detail — an ANR is
 * useless without its `Reason:` line, a crash without its stack. Anything
 * listed here starts a block that absorbs subsequent lines from the same
 * pid/tid/tag/level until the source changes.
 */
const RE_BLOCK_START = /^(?:FATAL EXCEPTION|\*{3}\s\*{3}|ANR in |WATCHDOG KILLING)/

/** `Start proc 1234:com.android.car/1000` (modern ActivityManager). */
const RE_START_PROC = /Start proc (\d+):([^/\s]+)\/(\S+)/
/** `Start proc com.foo for service ...: pid=1234 uid=10012` (older form). */
const RE_START_PROC_LEGACY = /Start proc (\S+?) for .*?: pid=(\d+) uid=(\d+)/
/** Event-log tuple `am_proc_start: [0,1234,10012,com.android.car,...]`. */
const RE_AM_PROC_START = /am_proc_start:\s*\[\d+,(\d+),(\d+),([^,\]]+)/
/** `Process: com.example.app, PID: 1234` from a crash preamble. */
const RE_CRASH_PROCESS = /^Process:\s*(\S+?),\s*PID:\s*(\d+)/
/** `Process com.foo (pid 1234) has died` / `has died: ...`. */
const RE_PROC_DIED = /Process (\S+) \(pid (\d+)\) has died/
/** Event-log tuple `am_proc_died: [0,1234,com.foo,...]`. */
const RE_AM_PROC_DIED = /am_proc_died:\s*\[\d+,(\d+),([^,\]]+)/
/** `Killing 1234:com.foo/u0a12 (adj 900)`. */
const RE_KILLING = /Killing (\d+):([^/\s]+)\//
/** Tombstone identity line: `pid: 1234, tid: 1256, name: ... >>> com.x <<<`. */
const RE_TOMBSTONE_PID = /^pid:\s*(\d+),\s*tid:\s*(\d+).*?>>>\s*(\S+)\s*<<</

const EMPTY_LEVEL_COUNTS = (): Record<LogLevel, number> => ({
  V: 0,
  D: 0,
  I: 0,
  W: 0,
  E: 0,
  F: 0,
  S: 0,
})

export interface ParseOptions {
  /** Injectable clock so year inference is testable. */
  now?: Date
}

/**
 * Parse raw logcat text into entries, a process table, and stats.
 *
 * Single pass over the lines, so a 200k-line log costs one traversal plus the
 * stats aggregation.
 */
export function parseLog(text: string, options: ParseOptions = {}): ParsedLog {
  const now = options.now ?? new Date()
  const allLines = text.split(/\r?\n/)

  // A bugreport is mostly not logcat; pull the log sections out before we try
  // to detect a format, or the surrounding prose skews detection.
  const bugreportLines = extractBugreportLogcat(allLines)
  const lines = bugreportLines ?? allLines
  const extractedFromBugreport = bugreportLines !== null

  const format = detectFormat(lines)
  const { entries, skipped } =
    format === 'long'
      ? parseLongFormat(lines, now)
      : parseLineFormat(lines, format, now)

  const processes = buildProcessTable(entries)
  const stats = computeStats(entries, lines.length, skipped)

  return { format, entries, processes, stats, extractedFromBugreport }
}

interface ParsePass {
  entries: LogEntry[]
  /** Non-blank lines we could not turn into an entry. */
  skipped: number
}

/**
 * A "tag" that is really a stack frame.
 *
 * Some tools drop the tag when copying logs, leaving lines like
 * `E android.os.Looper.loop(Looper.java:223)`. Those parse "successfully" with
 * a nonsense tag, which silently breaks the enclosing crash block and strands
 * the tail of a stack trace. Recognising the shape keeps the trace whole.
 */
const RE_FRAME_SHAPED_TAG = /\(|\.(?:java|kt)$/

/** Parse the formats where one line maps to (at most) one entry. */
function parseLineFormat(lines: string[], format: LogFormat, now: Date): ParsePass {
  const ctx = createTimeContext(now)
  const entries: LogEntry[] = []
  let nextBlockId = 1
  let openBlockId: number | null = null
  let skipped = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    // Blank lines and buffer markers are not content; they are not "skipped"
    // either, and counting them makes the stats bar look like data was lost.
    if (!line.trim() || RE_BUFFER_MARKER.test(line)) continue

    const parsed = format === 'unknown' ? null : parseLine(line, format, ctx, now)

    if (!parsed) {
      // Unparseable, but if we already have an entry this is almost always a
      // wrapped continuation of it (common when logs are copied out of an IDE).
      const prev = entries[entries.length - 1]
      if (prev && (format === 'unknown' || RE_CONTINUATION.test(line))) {
        appendToBlock(entries, prev, line, i + 1, () => nextBlockId++)
        openBlockId = prev.blockId ?? openBlockId
        continue
      }
      if (format === 'unknown') {
        // No format at all: keep the text so the viewer can still show it.
        entries.push({
          index: entries.length,
          lineNumber: i + 1,
          raw: line,
          ts: null,
          pid: null,
          tid: null,
          level: 'I',
          tag: '',
          message: line,
        })
      } else {
        skipped++
      }
      continue
    }

    const prev = entries[entries.length - 1]

    // A tag-shaped-like-a-stack-frame line belongs to whatever came before it.
    if (
      prev !== undefined &&
      prev.pid === parsed.pid &&
      prev.tid === parsed.tid &&
      prev.level === parsed.level &&
      prev.tag !== parsed.tag &&
      RE_FRAME_SHAPED_TAG.test(parsed.tag)
    ) {
      appendToBlock(entries, prev, line, i + 1, () => nextBlockId++)
      openBlockId = prev.blockId ?? openBlockId
      continue
    }

    const sameSource =
      prev !== undefined &&
      prev.pid === parsed.pid &&
      prev.tid === parsed.tid &&
      prev.tag === parsed.tag &&
      prev.level === parsed.level

    const entry: LogEntry = {
      index: entries.length,
      lineNumber: i + 1,
      raw: line,
      ts: parsed.ts,
      pid: parsed.pid,
      tid: parsed.tid,
      level: parsed.level,
      tag: parsed.tag,
      message: parsed.message,
    }

    if (sameSource && RE_BLOCK_START.test(parsed.message)) {
      // A new block starts even though the source is unchanged.
      openBlockId = nextBlockId++
      entry.blockId = openBlockId
    } else if (
      sameSource &&
      (RE_CONTINUATION.test(parsed.message) || openBlockId !== null)
    ) {
      if (openBlockId === null) {
        openBlockId = nextBlockId++
        prev.blockId = openBlockId
      }
      entry.blockId = openBlockId
    } else {
      openBlockId = RE_BLOCK_START.test(parsed.message) ? nextBlockId++ : null
      if (openBlockId !== null) entry.blockId = openBlockId
    }

    entries.push(entry)
  }

  return { entries, skipped }
}

/** Attach an unparseable line to the previous entry's block. */
function appendToBlock(
  entries: LogEntry[],
  prev: LogEntry,
  line: string,
  lineNumber: number,
  allocBlockId: () => number,
): void {
  if (prev.blockId === undefined) prev.blockId = allocBlockId()
  entries.push({
    index: entries.length,
    lineNumber,
    raw: line,
    ts: prev.ts,
    pid: prev.pid,
    tid: prev.tid,
    level: prev.level,
    tag: prev.tag,
    message: line,
    blockId: prev.blockId,
  })
}

/**
 * `-v long` puts metadata on a bracketed header line and the message on the
 * lines after it, so it needs its own loop.
 */
function parseLongFormat(lines: string[], now: Date): ParsePass {
  const ctx = createTimeContext(now)
  const entries: LogEntry[] = []
  let blockId = 1

  for (let i = 0; i < lines.length; i++) {
    const header = RE_LONG_HEADER.exec(lines[i])
    if (!header) continue

    const ts = buildTimestamp(
      ctx,
      +header[1],
      +header[2],
      +header[3],
      +header[4],
      +header[5],
      header[6],
      now,
    )
    const pid = +header[7]
    const tid = +header[8]
    const level = header[9] as LogLevel
    const tag = header[10].trim()

    // Message runs until a blank line or the next header.
    const body: { text: string; lineNumber: number }[] = []
    let j = i + 1
    for (; j < lines.length; j++) {
      if (!lines[j].trim() || RE_LONG_HEADER.test(lines[j])) break
      body.push({ text: lines[j], lineNumber: j + 1 })
    }

    const id = body.length > 1 ? blockId++ : undefined
    for (const part of body) {
      entries.push({
        index: entries.length,
        lineNumber: part.lineNumber,
        raw: `${lines[i]}\n${part.text}`,
        ts,
        pid,
        tid,
        level,
        tag,
        message: part.text,
        blockId: id,
      })
    }

    i = j - 1
  }

  return { entries, skipped: 0 }
}

/**
 * Resolve pid -> process name by scanning for the handful of lines that state
 * the mapping. Later observations win, because pids are recycled and the most
 * recent naming is the one relevant to nearby findings.
 */
export function buildProcessTable(entries: LogEntry[]): Map<number, ProcessInfo> {
  const table = new Map<number, ProcessInfo>()

  const record = (pid: number, name?: string, uid?: number, died?: boolean) => {
    const existing = table.get(pid)
    if (existing) {
      if (name) existing.name = name
      if (uid !== undefined) existing.uid = uid
      if (died) existing.died = true
    } else {
      table.set(pid, { pid, name, uid, died })
    }
  }

  for (const entry of entries) {
    const msg = entry.message

    let m: RegExpExecArray | null
    if ((m = RE_START_PROC.exec(msg))) {
      record(+m[1], m[2], Number.isNaN(+m[3]) ? undefined : +m[3])
    } else if ((m = RE_START_PROC_LEGACY.exec(msg))) {
      record(+m[2], m[1], +m[3])
    } else if ((m = RE_AM_PROC_START.exec(msg))) {
      record(+m[1], m[3], +m[2])
    } else if ((m = RE_CRASH_PROCESS.exec(msg))) {
      record(+m[2], m[1])
    } else if ((m = RE_PROC_DIED.exec(msg))) {
      record(+m[2], m[1], undefined, true)
    } else if ((m = RE_AM_PROC_DIED.exec(msg))) {
      record(+m[1], m[2], undefined, true)
    } else if ((m = RE_KILLING.exec(msg))) {
      record(+m[1], m[2], undefined, true)
    } else if ((m = RE_TOMBSTONE_PID.exec(msg))) {
      record(+m[1], m[3])
    }
  }

  return table
}

function computeStats(
  entries: LogEntry[],
  totalLines: number,
  skipped: number,
): LogStats {
  const countsByLevel = EMPTY_LEVEL_COUNTS()
  const tagCounts = new Map<string, number>()
  let firstTs: number | null = null
  let lastTs: number | null = null

  for (const entry of entries) {
    countsByLevel[entry.level]++
    if (entry.tag) tagCounts.set(entry.tag, (tagCounts.get(entry.tag) ?? 0) + 1)
    if (entry.ts !== null) {
      if (firstTs === null || entry.ts < firstTs) firstTs = entry.ts
      if (lastTs === null || entry.ts > lastTs) lastTs = entry.ts
    }
  }

  const topTags = [...tagCounts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 20)

  return {
    totalLines,
    parsedEntries: entries.length,
    unparsedLines: skipped,
    countsByLevel,
    durationMs: firstTs !== null && lastTs !== null ? lastTs - firstTs : null,
    firstTs,
    lastTs,
    topTags,
  }
}
