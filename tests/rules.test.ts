import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { analyze } from '../src/lib/analyze'
import { runRules } from '../src/lib/analyze/engine'
import { parseLog } from '../src/lib/parser/parseLog'
import type { Finding } from '../src/lib/rules/types'

const NOW = new Date(2026, 6, 31, 12, 0, 0)

const CASCADE = readFileSync(
  join(import.meta.dirname, 'fixtures/vhal-death-cascade.log'),
  'utf8',
)

function findingsFor(text: string): Finding[] {
  return runRules(parseLog(text, { now: NOW }))
}

function byRule(findings: Finding[], ruleId: string): Finding[] {
  return findings.filter((f) => f.ruleId === ruleId)
}

describe('crash rules', () => {
  const findings = findingsFor(CASCADE)

  it('reports the Java crash with its deepest cause, not the wrapper', () => {
    const [crash] = byRule(findings, 'java-crash')
    expect(crash).toBeDefined()
    expect(crash.process).toBe('com.android.car')
    // RuntimeException is the outer exception; DeadObjectException is the cause.
    expect(crash.summary).toContain('DeadObjectException')
    expect(crash.summary).toContain('surfaced as RuntimeException')
  })

  it('names the first non-framework stack frame', () => {
    const [crash] = byRule(findings, 'java-crash')
    expect(crash.summary).toContain('VehicleHal.linkToDeath')
  })

  it('cites the whole stack trace as evidence', () => {
    const [crash] = byRule(findings, 'java-crash')
    expect(crash.evidence.length).toBeGreaterThanOrEqual(7)
    expect(crash.evidence.some((e) => e.raw.includes('Caused by'))).toBe(true)
  })

  it('decodes the native crash from the tombstone', () => {
    const [native] = byRule(findings, 'native-crash')
    expect(native).toBeDefined()
    expect(native.process).toContain('android.hardware.automotive.vehicle')
    expect(native.summary).toContain('SIGSEGV')
    expect(native.summary).toContain('libvhal_impl.so')
    expect(native.summary).toContain('null vehicle property store')
  })

  it('keeps a C++ symbol whole in the backtrace frame', () => {
    // `VehiclePropertyStore::readValue(int)+72` contains its own parentheses;
    // a lazy match truncates it mid-signature.
    const [native] = byRule(findings, 'native-crash')
    expect(native.summary).toContain('VehiclePropertyStore::readValue(int)+72')
  })
})

describe('ANR rule', () => {
  const findings = findingsFor(CASCADE)

  it('classifies the ANR by its Reason line', () => {
    const [anr] = byRule(findings, 'anr')
    expect(anr).toBeDefined()
    expect(anr.process).toBe('com.android.car.dialer')
    expect(anr.summary).toContain('input dispatch timeout')
    expect(anr.explanation).toContain('5 seconds')
  })

  it('flags high system load as context', () => {
    const [anr] = byRule(findings, 'anr')
    expect(anr.nextSteps[0]).toContain('System load was 12.5')
  })

  it('ignores "ANR in" text outside ActivityManager', () => {
    const text = '06-11 08:39:12.345  100  100 D MyApp: saw ANR in com.foo earlier'
    expect(byRule(findingsFor(text), 'anr')).toHaveLength(0)
  })
})

describe('AAOS rules', () => {
  const findings = findingsFor(CASCADE)

  it('detects the Vehicle HAL death', () => {
    expect(byRule(findings, 'vhal-death')).toHaveLength(1)
  })

  it('detects the CarService restart', () => {
    expect(byRule(findings, 'car-service-crash').length).toBeGreaterThanOrEqual(1)
  })

  it('detects vehicle property errors and decodes the property id', () => {
    const props = byRule(findings, 'car-property-error')
    expect(props.length).toBeGreaterThanOrEqual(1)
    const summaries = props.map((p) => p.summary).join(' ')
    expect(summaries).toMatch(/PERF_VEHICLE_SPEED|GEAR_SELECTION/)
  })

  it('groups repeated property errors by property id', () => {
    const text = [
      '06-11 08:39:12.345  100  100 E CarPropertyService: onPropertySetError: propId=0x11400400 areaId=0 errorCode=STATUS_INTERNAL_ERROR',
      '06-11 08:39:13.345  100  100 E CarPropertyService: onPropertySetError: propId=0x11400400 areaId=0 errorCode=STATUS_INTERNAL_ERROR',
      '06-11 08:39:14.345  100  100 E CarPropertyService: onPropertySetError: propId=0x11600207 areaId=0 errorCode=STATUS_INTERNAL_ERROR',
    ].join('\n')
    const props = byRule(findingsFor(text), 'car-property-error')
    expect(props).toHaveLength(2)
    expect(props.find((p) => p.summary.includes('GEAR_SELECTION'))?.occurrences).toBe(2)
  })
})

describe('binder, memory and security rules', () => {
  const findings = findingsFor(CASCADE)

  it('detects the DeadObjectExceptions in the surviving clients', () => {
    const dead = byRule(findings, 'dead-object')
    expect(dead.length).toBeGreaterThanOrEqual(2)
  })

  it('detects the SELinux denial and describes the domains', () => {
    const [avc] = byRule(findings, 'selinux-denial')
    expect(avc).toBeDefined()
    expect(avc.summary).toContain('hal_vehicle_default')
    expect(avc.summary).toContain('sysfs_vehicle')
    expect(avc.summary).toContain('read')
  })

  it('detects the init service exit', () => {
    const [init] = byRule(findings, 'init-service-exit')
    expect(init).toBeDefined()
    expect(init.summary).toContain('vendor.vehicle-hal-2.0')
    expect(init.summary).toContain('signal 11')
  })

  it('detects the ActivityManager kill with its adj score', () => {
    const [kill] = byRule(findings, 'am-kill')
    expect(kill).toBeDefined()
    expect(kill.summary).toContain('com.android.car.media')
    expect(kill.summary).toContain('adj 900')
  })

  it('attributes a kill to the victim, not to the process that logged it', () => {
    // ActivityManager (system_server) writes the line; the finding is about
    // the process it killed. Naming the logger sends the reader to the wrong
    // process entirely.
    const [kill] = byRule(findings, 'am-kill')
    expect(kill.process).toBe('com.android.car.media')

    const lmk = byRule(
      findingsFor(
        "06-11 08:39:12.345  712  712 I lowmemorykiller: Kill 'com.foo.bar' (3011), uid 10058, adj 700, to free 184320kB",
      ),
      'lmk-kill',
    )
    expect(lmk[0].process).toBe('com.foo.bar')
  })

  it('detects dropped frames', () => {
    const [jank] = byRule(findings, 'main-thread-jank')
    expect(jank).toBeDefined()
    expect(jank.summary).toContain('312 frames')
  })
})

describe('statistical rules', () => {
  it('reports GC thrash only past the threshold', () => {
    const line = (i: number) =>
      `06-11 08:39:${String(10 + Math.floor(i / 10)).padStart(2, '0')}.${String(i % 10)}00  777  777 I art: Background concurrent copying GC freed 2000(120KB) AllocSpace objects`
    const few = Array.from({ length: 5 }, (_, i) => line(i)).join('\n')
    const many = Array.from({ length: 40 }, (_, i) => line(i)).join('\n')

    expect(byRule(findingsFor(few), 'gc-thrash')).toHaveLength(0)
    const [thrash] = byRule(findingsFor(many), 'gc-thrash')
    expect(thrash).toBeDefined()
    expect(thrash.occurrences).toBe(40)
  })

  it('reports a boot loop only when boots repeat', () => {
    const boot = (mm: string) =>
      `06-11 08:${mm}:01.000  100  100 I SystemServer: Entered the Android system server!`
    expect(byRule(findingsFor(boot('39')), 'boot-loop')).toHaveLength(0)

    const looping = ['39', '41', '43', '45'].map(boot).join('\n')
    const [loop] = byRule(findingsFor(looping), 'boot-loop')
    expect(loop).toBeDefined()
    expect(loop.occurrences).toBe(4)
  })

  it('collapses a single boot reported by several markers', () => {
    const text = [
      '06-11 08:39:01.000  100  100 I init: init first stage started!',
      '06-11 08:39:02.000  100  100 I Zygote: Zygote server starts',
      '06-11 08:39:03.000  100  100 I SystemServer: Entered the Android system server!',
    ].join('\n')
    expect(byRule(findingsFor(text), 'boot-loop')).toHaveLength(0)
  })
})

describe('correlation and ranking', () => {
  const result = analyze(CASCADE, { now: NOW })

  it('puts a root cause first, not the loudest symptom', () => {
    const top = result.findings[0]
    expect(top.isRoot).toBe(true)
    // The native crash in the HAL is what actually started the cascade.
    expect(['native-crash', 'selinux-denial', 'vhal-death']).toContain(top.ruleId)
  })

  it('marks downstream DeadObjectExceptions as explained, not root', () => {
    const dead = result.findings.filter((f) => f.ruleId === 'dead-object')
    expect(dead.length).toBeGreaterThan(0)
    for (const finding of dead) {
      expect(finding.isRoot).toBe(false)
      expect(finding.causes!.length).toBeGreaterThan(0)
    }
  })

  it('ranks the HAL death above the exceptions it caused', () => {
    const order = result.findings.map((f) => f.ruleId)
    expect(order.indexOf('vhal-death')).toBeLessThan(order.indexOf('dead-object'))
  })

  it('links the VHAL death to the CarService crash', () => {
    const vhal = result.findings.find((f) => f.ruleId === 'vhal-death')!
    const carService = result.findings.find((f) => f.ruleId === 'car-service-crash')!
    expect(vhal.effects).toContain(carService.id)
    expect(carService.causes).toContain(vhal.id)
  })

  it('produces an explained edge list', () => {
    const edge = result.edges.find((e) => e.reason.includes('CarService deliberately restarts'))
    expect(edge).toBeDefined()
  })

  it('never links an effect to a cause that came after it', () => {
    const byId = new Map(result.findings.map((f) => [f.id, f]))
    for (const edge of result.edges) {
      const cause = byId.get(edge.causeId)!
      const effect = byId.get(edge.effectId)!
      if (cause.ts !== null && effect.ts !== null) {
        expect(cause.ts).toBeLessThanOrEqual(effect.ts)
      }
    }
  })
})
