import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { analyze } from '../src/lib/analyze'
import { buildAiPayload, serializedSize } from '../src/lib/ai/payload'

const NOW = new Date(2026, 6, 31, 12, 0, 0)

const CASCADE = readFileSync(
  join(import.meta.dirname, '../public/samples/vhal-death-cascade.log'),
  'utf8',
)

describe('AI payload boundary', () => {
  it('carries the findings, edges, and stats — not the raw log', () => {
    const result = analyze(CASCADE, { now: NOW })
    const payload = buildAiPayload(result)

    expect(payload.findings.length).toBe(result.findings.length)
    expect(payload.edges.length).toBe(result.edges.length)
    expect(payload.log.entries).toBe(result.parsed.stats.parsedEntries)

    // The payload must be a bounded extract, not a re-serialization of the log.
    const raw = JSON.stringify(payload)
    const debugLines = CASCADE.split('\n').filter((l) => l.includes('CarPropertyService: onPropertyEvent'))
    // Routine lines that produced no finding must not leak through.
    expect(debugLines.length).toBeGreaterThan(0)
    expect(raw).not.toContain('onPropertyEvent')
  })

  it('redacts sensitive values before they can leave the browser', () => {
    const log = [
      '06-11 08:39:12.345  100  100 E AndroidRuntime: FATAL EXCEPTION: main',
      '06-11 08:39:12.345  100  100 E AndroidRuntime: Process: com.example, PID: 100',
      '06-11 08:39:12.345  100  100 E AndroidRuntime: java.lang.IllegalStateException: vin=1HGBH41JXMN109186 at lat=12.976543',
      '06-11 08:39:12.345  100  100 E AndroidRuntime: \tat com.example.Main.run(Main.java:10)',
    ].join('\n')

    const payload = buildAiPayload(analyze(log, { now: NOW }))
    const raw = JSON.stringify(payload)

    expect(raw).not.toContain('1HGBH41JXMN109186')
    expect(raw).not.toContain('12.976543')
    expect(raw).toContain('[VIN REDACTED]')
  })

  it('prefixes evidence with original line numbers for citation', () => {
    const payload = buildAiPayload(analyze(CASCADE, { now: NOW }))
    const withEvidence = payload.findings.find((f) => f.evidence.length > 0)!
    expect(withEvidence.evidence[0]).toMatch(/^L\d+: /)
  })

  it('stays under the size ceiling even for a large noisy log', () => {
    // 60 distinct crashing processes -> 60 findings with stack traces.
    const lines: string[] = []
    for (let p = 0; p < 60; p++) {
      const pid = 1000 + p
      lines.push(
        `06-11 08:${String(10 + Math.floor(p / 10)).padStart(2, '0')}:0${p % 10}.000  ${pid}  ${pid} E AndroidRuntime: FATAL EXCEPTION: main`,
        `06-11 08:${String(10 + Math.floor(p / 10)).padStart(2, '0')}:0${p % 10}.000  ${pid}  ${pid} E AndroidRuntime: Process: com.stress.app${p}, PID: ${pid}`,
        `06-11 08:${String(10 + Math.floor(p / 10)).padStart(2, '0')}:0${p % 10}.000  ${pid}  ${pid} E AndroidRuntime: java.lang.IllegalStateException: broken thing number ${p} with a fairly long descriptive message attached to it`,
        ...Array.from({ length: 10 }, (_, j) =>
          `06-11 08:${String(10 + Math.floor(p / 10)).padStart(2, '0')}:0${p % 10}.000  ${pid}  ${pid} E AndroidRuntime: \tat com.stress.app${p}.layer${j}.SomeClass.someMethod(SomeClass.java:${100 + j})`,
        ),
      )
    }

    const payload = buildAiPayload(analyze(lines.join('\n'), { now: NOW }))
    expect(serializedSize(payload)).toBeLessThanOrEqual(28_000)
    // Trimming must preserve the top-ranked findings.
    expect(payload.findings.length).toBeGreaterThanOrEqual(5)
    expect(payload.findings[0].rank).toBe(1)
  })

  it('keeps causal structure intact for the model to reason over', () => {
    const payload = buildAiPayload(analyze(CASCADE, { now: NOW }))
    const vhal = payload.findings.find((f) => f.ruleId === 'vhal-death')!
    expect(vhal.likelyCausedBy.length + vhal.likelyCaused.length).toBeGreaterThan(0)
    // Every edge endpoint must reference a finding that is present in the payload.
    const ids = new Set(payload.findings.map((f) => f.id))
    for (const edge of payload.edges) {
      expect(ids.has(edge.cause)).toBe(true)
      expect(ids.has(edge.effect)).toBe(true)
    }
  })
})
