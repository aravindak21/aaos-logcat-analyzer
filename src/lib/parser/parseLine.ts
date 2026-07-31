/**
 * Single-line parsing, plus the timestamp reconstruction that logcat forces on
 * us: most formats print `MM-DD HH:MM:SS.mmm` with **no year**. We have to
 * infer one, and get the December-to-January boundary right or a New Year's Eve
 * log ends up spanning eleven months backwards.
 */
import {
  RE_BRIEF,
  RE_TAG,
  RE_THREADTIME,
  RE_THREADTIME_YEAR,
  RE_TIME,
} from './formats'
import type { LogFormat, LogLevel } from './types'

/** Fields recoverable from one line, before indexing and block stitching. */
export interface RawEntry {
  ts: number | null
  pid: number | null
  tid: number | null
  level: LogLevel
  tag: string
  message: string
}

/**
 * Mutable state threaded through a parse so timestamps stay monotonic.
 *
 * `year` is our current best guess. It starts as the current year, gets
 * corrected once by the first timestamp we see, and increments on rollover.
 */
export interface TimeContext {
  year: number
  lastMonth: number | null
  yearAnchored: boolean
}

export function createTimeContext(now: Date = new Date()): TimeContext {
  return { year: now.getFullYear(), lastMonth: null, yearAnchored: false }
}

/** Tolerance for "this timestamp is in the future", in ms. */
const FUTURE_SLACK_MS = 24 * 60 * 60 * 1000

/**
 * Build an epoch-ms timestamp from the year-less fields logcat gives us.
 *
 * Two corrections happen here:
 *  - **Anchoring**: on the first timestamp, if assuming the current year puts
 *    the log more than a day in the future, the log is from last year.
 *    (Reading a December log in January is the common case.)
 *  - **Rollover**: a month that jumps backwards from 12 to 1 means the log
 *    crossed New Year, so the year advances.
 */
export function buildTimestamp(
  ctx: TimeContext,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  fraction: string,
  now: Date = new Date(),
): number {
  if (ctx.lastMonth === 12 && month === 1) ctx.year++

  // Sub-second part may be milliseconds or microseconds; keep 3 digits.
  const ms = Number(fraction.slice(0, 3).padEnd(3, '0'))

  let ts = new Date(ctx.year, month - 1, day, hour, minute, second, ms).getTime()

  if (!ctx.yearAnchored) {
    ctx.yearAnchored = true
    if (ts - now.getTime() > FUTURE_SLACK_MS) {
      ctx.year--
      ts = new Date(ctx.year, month - 1, day, hour, minute, second, ms).getTime()
    }
  }

  ctx.lastMonth = month
  return ts
}

/**
 * Parse one line in a known format.
 * Returns null when the line does not fit — the caller decides whether that
 * makes it a continuation of the previous entry or genuine junk.
 */
export function parseLine(
  line: string,
  format: LogFormat,
  ctx: TimeContext,
  now: Date = new Date(),
): RawEntry | null {
  switch (format) {
    case 'threadtime': {
      const m = RE_THREADTIME.exec(line)
      if (!m) return null
      return {
        ts: buildTimestamp(ctx, +m[1], +m[2], +m[3], +m[4], +m[5], m[6], now),
        pid: +m[7],
        tid: +m[8],
        level: m[9] as LogLevel,
        tag: m[10].trim(),
        message: m[11],
      }
    }

    case 'threadtime-year': {
      const m = RE_THREADTIME_YEAR.exec(line)
      if (!m) return null
      // The year is explicit here, so no inference is needed.
      const ms = Number(m[7].slice(0, 3).padEnd(3, '0'))
      const ts = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], ms).getTime()
      return {
        ts,
        pid: +m[8],
        tid: +m[9],
        level: m[10] as LogLevel,
        tag: m[11].trim(),
        message: m[12],
      }
    }

    case 'time': {
      const m = RE_TIME.exec(line)
      if (!m) return null
      return {
        ts: buildTimestamp(ctx, +m[1], +m[2], +m[3], +m[4], +m[5], m[6], now),
        // `-v time` carries only a pid; treat the main thread as tid == pid.
        pid: +m[9],
        tid: +m[9],
        level: m[7] as LogLevel,
        tag: m[8].trim(),
        message: m[10],
      }
    }

    case 'brief': {
      const m = RE_BRIEF.exec(line)
      if (!m) return null
      return {
        ts: null,
        pid: +m[3],
        tid: +m[3],
        level: m[1] as LogLevel,
        tag: m[2].trim(),
        message: m[4],
      }
    }

    case 'tag': {
      const m = RE_TAG.exec(line)
      if (!m) return null
      return {
        ts: null,
        pid: null,
        tid: null,
        level: m[1] as LogLevel,
        tag: m[2].trim(),
        message: m[3],
      }
    }

    default:
      return null
  }
}
