/**
 * Core data model for Search Log.
 *
 * Everything downstream — rules, correlation, the UI — reads `LogEntry[]`.
 * Keeping this shape flat and boring is deliberate: a 200k-line log becomes
 * 200k of these, so extra nesting costs real memory in the browser.
 */

/** Android log priority, as it appears in the logcat line itself. */
export type LogLevel = 'V' | 'D' | 'I' | 'W' | 'E' | 'F' | 'S'

/** Rank levels so we can filter with `>=` instead of a set membership test. */
export const LEVEL_RANK: Record<LogLevel, number> = {
  V: 0,
  D: 1,
  I: 2,
  W: 3,
  E: 4,
  F: 5,
  S: 6,
}

/**
 * The logcat output formats we can read (`adb logcat -v <format>`).
 * `unknown` means we could not identify a format and fell back to treating
 * every line as a bare message.
 */
export type LogFormat =
  | 'threadtime'
  | 'threadtime-year'
  | 'time'
  | 'brief'
  | 'tag'
  | 'long'
  | 'unknown'

/** One parsed logcat line. */
export interface LogEntry {
  /** 0-based position in the parsed entry list. */
  index: number
  /** 1-based line number in the original text, for "jump to source". */
  lineNumber: number
  /** The original line, unmodified. Redaction happens at render time. */
  raw: string
  /** Milliseconds since epoch, or null when the format carries no timestamp. */
  ts: number | null
  pid: number | null
  tid: number | null
  level: LogLevel
  tag: string
  message: string
  /**
   * Entries that belong to one logical multi-line message (a Java stack trace,
   * a native backtrace) share a blockId. The first entry of the block is its
   * head. Single-line entries have no blockId.
   */
  blockId?: number
}

/** What we learned about a process while parsing. */
export interface ProcessInfo {
  pid: number
  /** e.g. `com.android.car` — absent when the log never named it. */
  name?: string
  /** Linux uid when we saw it (AAOS multi-user makes this worth keeping). */
  uid?: number
  /** True when we saw this pid die or get killed. */
  died?: boolean
}

/** Aggregate numbers shown in the stats bar. */
export interface LogStats {
  totalLines: number
  parsedEntries: number
  /** Lines we could not fit to the detected format. */
  unparsedLines: number
  countsByLevel: Record<LogLevel, number>
  /** Wall-clock span of the log in ms, or null if it has no timestamps. */
  durationMs: number | null
  firstTs: number | null
  lastTs: number | null
  /** Tags sorted by line count, most frequent first (top 20). */
  topTags: { tag: string; count: number }[]
}

/** Everything `parseLog` returns. */
export interface ParsedLog {
  format: LogFormat
  entries: LogEntry[]
  /** pid -> what we know about it. */
  processes: Map<number, ProcessInfo>
  stats: LogStats
  /**
   * Set when the input looked like a bugreport and we pulled the logcat
   * sections out of it. Tells the UI to say so.
   */
  extractedFromBugreport: boolean
}
