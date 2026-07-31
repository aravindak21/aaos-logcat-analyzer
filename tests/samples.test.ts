import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { analyze } from '../src/lib/analyze'

/**
 * End-to-end checks against the bundled demo logs.
 *
 * These are the only tests that assert on *ordering of the whole report*, which
 * is the product's actual claim: the thing at the top should be the thing you
 * fix. A rule or weight change that quietly reshuffles these is a regression
 * even when every unit test still passes.
 */
const NOW = new Date(2026, 6, 31, 12, 0, 0)

function loadSample(name: string) {
  const text = readFileSync(
    join(import.meta.dirname, '../public/samples', name),
    'utf8',
  )
  return analyze(text, { now: NOW })
}

describe('bundled samples lead with the correct root cause', () => {
  it('VHAL cascade blames the native crash, not the exceptions it caused', () => {
    const { findings } = loadSample('vhal-death-cascade.log')
    expect(findings[0].ruleId).toBe('native-crash')
    expect(findings[0].isRoot).toBe(true)
    expect(findings[0].summary).toContain('libvhal_impl.so')

    // The loud symptoms must not outrank their own cause.
    const order = findings.map((f) => f.ruleId)
    expect(order.indexOf('native-crash')).toBeLessThan(order.indexOf('dead-object'))
    expect(order.indexOf('vhal-death')).toBeLessThan(order.indexOf('dead-object'))
  })

  it('memory sample blames GC thrash, not the OOM crash it led to', () => {
    const { findings } = loadSample('memory-pressure-anr.log')
    expect(findings[0].ruleId).toBe('gc-thrash')
    expect(findings[0].isRoot).toBe(true)

    const order = findings.map((f) => f.ruleId)
    expect(order.indexOf('gc-thrash')).toBeLessThan(order.indexOf('out-of-memory'))
    expect(order.indexOf('gc-thrash')).toBeLessThan(order.indexOf('anr'))
  })

  it('boot loop blames the SELinux denial, not the reboot it ended in', () => {
    const { findings } = loadSample('boot-loop-selinux.log')
    expect(findings[0].ruleId).toBe('selinux-denial')
    expect(findings[0].isRoot).toBe(true)

    // Exactly one root: everything else in this log is downstream of it.
    expect(findings.filter((f) => f.isRoot)).toHaveLength(1)
  })

  it('does not report an input-dispatch ANR as a missing HAL', () => {
    // "Waited 5001ms for MotionEvent" reads like a HAL wait but is not one.
    const { findings } = loadSample('memory-pressure-anr.log')
    expect(findings.some((f) => f.ruleId === 'hal-service-timeout')).toBe(false)
    expect(findings.some((f) => f.ruleId === 'anr')).toBe(true)
  })
})
