/**
 * Client-side redaction of personal and vehicle-identifying data.
 *
 * Real automotive logs carry VINs, GPS fixes, IMEIs and Bluetooth addresses.
 * Since the whole tool runs in the browser nothing is transmitted anywhere, but
 * people screenshot findings and paste them into tickets and chat — so masking
 * is on by default and the reveal is explicit.
 *
 * Patterns are deliberately conservative. A false positive (masking a build
 * hash that looked like an Android ID) is a minor annoyance; a false negative
 * (leaking a VIN into a public bug tracker) is not.
 */

export interface RedactionPattern {
  id: string
  label: string
  pattern: RegExp
  /** Replacement, or a function for patterns that keep part of the match. */
  replace: string | ((match: string, ...groups: string[]) => string)
}

/**
 * A VIN is 17 characters from a restricted alphabet (no I, O or Q, to avoid
 * confusion with 1 and 0). Requiring both a letter and a digit keeps this from
 * eating 17-character hex strings and build IDs.
 */
const RE_VIN = /\b(?=[A-HJ-NPR-Z0-9]{17}\b)(?=[A-HJ-NPR-Z0-9]*\d)(?=[A-HJ-NPR-Z0-9]*[A-HJ-NPR-Z])[A-HJ-NPR-Z0-9]{17}\b/g

export const REDACTION_PATTERNS: RedactionPattern[] = [
  {
    id: 'vin',
    label: 'VIN',
    pattern: RE_VIN,
    replace: '[VIN REDACTED]',
  },
  {
    id: 'email',
    label: 'Email address',
    pattern: /\b[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}\b/g,
    replace: '[EMAIL]',
  },
  {
    id: 'mac',
    label: 'MAC / Bluetooth address',
    pattern: /\b(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}\b/g,
    replace: '[MAC]',
  },
  {
    id: 'imei',
    label: 'IMEI',
    // Anchored on a keyword: a bare 15-digit number is far more often a
    // timestamp or a byte count than an IMEI.
    pattern: /\b(imei|meid|iccid|imsi)\b(\s*[=:]\s*)(\d{14,17})/gi,
    replace: (_m, key: string, sep: string) => `${key}${sep}[REDACTED]`,
  },
  {
    id: 'coordinates',
    label: 'GPS coordinates',
    pattern:
      /\b(lat|lon|lng|latitude|longitude|altitude)\b(\s*[=:]\s*)(-?\d{1,3}\.\d{3,})/gi,
    replace: (_m, key: string, sep: string) => `${key}${sep}[REDACTED]`,
  },
  {
    id: 'coordinate-pair',
    label: 'GPS coordinate pair',
    // A bare pair like `(12.976543, 77.591234)` — five or more decimal places
    // on both halves is characteristic of a location fix.
    pattern: /(-?\d{1,3}\.\d{5,})\s*,\s*(-?\d{1,3}\.\d{5,})/g,
    replace: '[COORDINATES]',
  },
  {
    id: 'android-id',
    label: 'Android ID',
    pattern: /\b(android[_ ]?id|ssaid|advertising[_ ]?id)\b(\s*[=:]\s*)([0-9a-f]{16,})/gi,
    replace: (_m, key: string, sep: string) => `${key}${sep}[REDACTED]`,
  },
  {
    id: 'phone',
    label: 'Phone number',
    pattern: /\+\d{1,3}[\d\s()-]{7,14}\d\b/g,
    replace: '[PHONE]',
  },
  {
    id: 'ssid',
    label: 'Wi-Fi SSID',
    pattern: /\b(ssid)\b(\s*[=:]\s*)("[^"]*"|\S+)/gi,
    replace: (_m, key: string, sep: string) => `${key}${sep}[REDACTED]`,
  },
]

export interface RedactionResult {
  text: string
  /** Pattern labels that fired, for the "what was masked" tooltip. */
  masked: string[]
}

/** Mask sensitive values in a single line. */
export function redactLine(line: string): RedactionResult {
  let text = line
  const masked: string[] = []

  for (const { label, pattern, replace } of REDACTION_PATTERNS) {
    // The patterns are /g and therefore stateful; reset before each use.
    pattern.lastIndex = 0
    if (!pattern.test(text)) continue
    pattern.lastIndex = 0
    text =
      typeof replace === 'string'
        ? text.replace(pattern, replace)
        : text.replace(pattern, replace as (substring: string, ...args: unknown[]) => string)
    masked.push(label)
  }

  return { text, masked }
}

/** Convenience wrapper for whole documents (used by the report export). */
export function redactText(text: string): string {
  return text
    .split('\n')
    .map((line) => redactLine(line).text)
    .join('\n')
}

/** Count how many lines contain something maskable — drives the UI warning. */
export function countSensitiveLines(lines: string[]): number {
  let count = 0
  for (const line of lines) {
    if (redactLine(line).masked.length > 0) count++
  }
  return count
}
