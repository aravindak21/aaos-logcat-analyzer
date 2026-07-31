/**
 * Logcat output format detection.
 *
 * `adb logcat -v <format>` produces materially different line shapes, and a log
 * pasted into a web page arrives with no indication of which was used. We try
 * each known shape against a sample of the input and pick the best fit.
 *
 * Reference: the format strings live in AOSP at
 * system/logging/liblog/logprint.cpp (`android_log_formatFromString`).
 */
import type { LogFormat } from './types'

/**
 * `06-11 08:39:12.345  1234  1256 E CarService: message`
 *
 * The default for `adb logcat -v threadtime` and by far the most common thing
 * people paste. Tag is matched non-greedily so the first `:` ends it — tags
 * with embedded colons are vanishingly rare, messages with colons are not.
 */
export const RE_THREADTIME =
  /^(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2}):(\d{2})\.(\d{3,6})\s+(\d+)\s+(\d+)\s+([VDIWEFS])\s+(.*?):\s?(.*)$/

/**
 * `2026-06-11 08:39:12.345  1234  1256 E CarService: message`
 *
 * Emitted with `-v year` or `-v UTC`. Same as threadtime with a year prefix,
 * which is genuinely useful because it removes the year guesswork below.
 */
export const RE_THREADTIME_YEAR =
  /^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2}):(\d{2})\.(\d{3,6})\s+(\d+)\s+(\d+)\s+([VDIWEFS])\s+(.*?):\s?(.*)$/

/** `06-11 08:39:12.345 E/CarService(  1234): message` — `-v time`. */
export const RE_TIME =
  /^(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2}):(\d{2})\.(\d{3,6})\s+([VDIWEFS])\/(.*?)\(\s*(\d+)\):\s?(.*)$/

/** `E/CarService(  1234): message` — `-v brief`, the old default. */
export const RE_BRIEF = /^([VDIWEFS])\/(.*?)\(\s*(\d+)\):\s?(.*)$/

/** `E/CarService: message` — `-v tag`. Must be tried after brief. */
export const RE_TAG = /^([VDIWEFS])\/(.*?):\s?(.*)$/

/**
 * `[ 06-11 08:39:12.345  1234: 1256 E/CarService ]` — `-v long`.
 * The message follows on subsequent lines, terminated by a blank line, so this
 * format needs stateful parsing rather than a per-line match.
 */
export const RE_LONG_HEADER =
  /^\[\s*(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2}):(\d{2})\.(\d{3,6})\s+(\d+):\s*(\d+)\s+([VDIWEFS])\/(.*?)\s*\]$/

/** `--------- beginning of main` — buffer markers, not log entries. */
export const RE_BUFFER_MARKER = /^-+\s*beginning of\s+\S+/

/**
 * Bugreport section header, e.g.
 * `------ SYSTEM LOG (logcat -b all -v threadtime -d *:v) ------`
 */
export const RE_BUGREPORT_SECTION = /^-{4,}\s*(.+?)\s*-{4,}\s*$/

/** Section titles inside a bugreport that actually contain logcat output. */
const LOGCAT_SECTION_TITLES =
  /\b(SYSTEM|EVENT|MAIN|RADIO|CRASH|KERNEL)\s+LOG\b|\blogcat\b/i

/**
 * Candidates in priority order, each with the share of sampled lines it must
 * match to be believed.
 *
 * `long` gets a much lower bar because only its *header* lines match — the
 * message bodies in between match nothing, so even a perfectly-formed `-v long`
 * log tops out near 50% and drops further as messages get taller.
 */
const DETECTION_ORDER: { format: LogFormat; re: RegExp; threshold: number }[] = [
  { format: 'threadtime-year', re: RE_THREADTIME_YEAR, threshold: 0.5 },
  { format: 'threadtime', re: RE_THREADTIME, threshold: 0.5 },
  { format: 'time', re: RE_TIME, threshold: 0.5 },
  { format: 'long', re: RE_LONG_HEADER, threshold: 0.15 },
  { format: 'brief', re: RE_BRIEF, threshold: 0.5 },
  { format: 'tag', re: RE_TAG, threshold: 0.5 },
]

/** How many lines to sample when guessing the format. */
const DETECTION_SAMPLE = 400

/**
 * Guess which logcat format produced `lines`.
 *
 * Scores every candidate over a sample and returns the highest. Ties break by
 * DETECTION_ORDER, which is why the more specific patterns come first — a
 * `time` line also satisfies parts of `tag`, so order is load-bearing.
 */
export function detectFormat(lines: string[]): LogFormat {
  const scores = new Map<LogFormat, number>()
  let sampled = 0

  for (const line of lines) {
    if (sampled >= DETECTION_SAMPLE) break
    if (!line.trim() || RE_BUFFER_MARKER.test(line)) continue
    sampled++

    for (const { format, re } of DETECTION_ORDER) {
      if (re.test(line)) {
        scores.set(format, (scores.get(format) ?? 0) + 1)
        // Don't break: a line may satisfy several patterns, and we want the
        // per-format totals rather than first-match-wins per line.
      }
    }
  }

  if (sampled === 0) return 'unknown'

  // Rank by how far each format clears its own bar, so a format that only just
  // passes never beats one that matched nearly everything.
  let best: LogFormat = 'unknown'
  let bestMargin = 0
  for (const { format, threshold } of DETECTION_ORDER) {
    const ratio = (scores.get(format) ?? 0) / sampled
    if (ratio < threshold) continue
    const margin = ratio / threshold
    if (margin > bestMargin) {
      best = format
      bestMargin = margin
    }
  }

  // Nothing cleared its bar: we are pattern-matching noise, and reporting
  // "unknown" produces a better UI message than confidently mis-parsing.
  return best
}

/**
 * If the input is a text bugreport, return only its logcat sections.
 * Returns null when the input does not look like a bugreport, so the caller
 * can tell "not a bugreport" from "a bugreport with no logs".
 */
export function extractBugreportLogcat(lines: string[]): string[] | null {
  const sectionStarts: number[] = []
  for (let i = 0; i < lines.length; i++) {
    if (RE_BUGREPORT_SECTION.test(lines[i])) sectionStarts.push(i)
  }
  // A couple of dashed lines could be anything; a real bugreport has dozens.
  if (sectionStarts.length < 5) return null

  const out: string[] = []
  for (let s = 0; s < sectionStarts.length; s++) {
    const headerIdx = sectionStarts[s]
    const title = lines[headerIdx].match(RE_BUGREPORT_SECTION)?.[1] ?? ''
    if (!LOGCAT_SECTION_TITLES.test(title)) continue

    const end = s + 1 < sectionStarts.length ? sectionStarts[s + 1] : lines.length
    for (let i = headerIdx + 1; i < end; i++) out.push(lines[i])
  }

  return out.length > 0 ? out : null
}
