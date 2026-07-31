import { describe, expect, it } from 'vitest'
import { countSensitiveLines, redactLine, redactText } from '../src/lib/redact'
import { analyze } from '../src/lib/analyze'
import { toMarkdown } from '../src/lib/export'

describe('redaction', () => {
  it('masks a VIN', () => {
    const { text, masked } = redactLine('Telemetry: vin=1HGBH41JXMN109186 ready')
    expect(text).toBe('Telemetry: vin=[VIN REDACTED] ready')
    expect(masked).toContain('VIN')
  })

  it('leaves lookalikes that are not VINs alone', () => {
    // All digits, and a 16-char string: neither is a VIN.
    const digits = redactLine('count=12345678901234567 done')
    expect(digits.text).toContain('12345678901234567')
    const short = redactLine('build=ABCDEF1234567890 done')
    expect(short.text).toContain('ABCDEF1234567890')
  })

  it('masks GPS coordinates given by keyword and as a bare pair', () => {
    expect(redactLine('fix lat=12.976543 lon=77.591234').text).toBe(
      'fix lat=[REDACTED] lon=[REDACTED]',
    )
    expect(redactLine('position (12.976543, 77.591234)').text).toBe(
      'position ([COORDINATES])',
    )
  })

  it('masks MAC and Bluetooth addresses', () => {
    expect(redactLine('paired AA:BB:CC:DD:EE:FF').text).toBe('paired [MAC]')
  })

  it('masks identifiers only when they are labelled', () => {
    expect(redactLine('imei: 490154203237518').text).toBe('imei: [REDACTED]')
    // A bare 15-digit number is much more often a timestamp than an IMEI.
    expect(redactLine('elapsed 490154203237518 ns').text).toContain(
      '490154203237518',
    )
  })

  it('masks emails and SSIDs', () => {
    expect(redactLine('user driver@example.com signed in').text).toBe(
      'user [EMAIL] signed in',
    )
    expect(redactLine('connected ssid="HomeNetwork"').text).toBe(
      'connected ssid=[REDACTED]',
    )
  })

  it('applies every pattern across a document', () => {
    const out = redactText('a vin=1HGBH41JXMN109186\nb lat=12.976543')
    expect(out).not.toContain('1HGBH41JXMN109186')
    expect(out).not.toContain('12.976543')
  })

  it('counts lines needing masking', () => {
    expect(
      countSensitiveLines([
        'clean line',
        'vin=1HGBH41JXMN109186',
        'also clean',
        'lat=12.976543',
      ]),
    ).toBe(2)
  })
})

describe('export safety', () => {
  const LOG = [
    '06-11 08:39:12.345  100  100 E AndroidRuntime: FATAL EXCEPTION: main',
    '06-11 08:39:12.345  100  100 E AndroidRuntime: Process: com.example, PID: 100',
    '06-11 08:39:12.345  100  100 E AndroidRuntime: java.lang.IllegalStateException: vin=1HGBH41JXMN109186 lat=12.976543',
    '06-11 08:39:12.345  100  100 E AndroidRuntime: \tat com.example.Main.run(Main.java:10)',
  ].join('\n')

  it('never leaks sensitive values into an exported report', () => {
    const result = analyze(LOG, { now: new Date(2026, 6, 31) })
    const markdown = toMarkdown(result, 'test.log')

    // The finding itself must have matched, or this test proves nothing.
    expect(result.findings.some((f) => f.ruleId === 'java-crash')).toBe(true)
    expect(markdown).not.toContain('1HGBH41JXMN109186')
    expect(markdown).not.toContain('12.976543')
    expect(markdown).toContain('[VIN REDACTED]')
  })
})
