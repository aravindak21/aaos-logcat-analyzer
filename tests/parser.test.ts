import { describe, expect, it } from 'vitest'
import { parseLog } from '../src/lib/parser/parseLog'
import { detectFormat } from '../src/lib/parser/formats'

/** Fixed clock so year inference is deterministic. */
const NOW = new Date(2026, 6, 31, 12, 0, 0)

const THREADTIME = `--------- beginning of main
06-11 08:39:12.345  1284  1284 I ActivityManager: Start proc 2456:com.android.car/1000 for service com.android.car/.CarService
06-11 08:39:12.900  2456  2489 D CarPropertyService: registerListener: propId=0x11400400 rate=1.0
06-11 08:39:13.100  2456  2456 E AndroidRuntime: FATAL EXCEPTION: main
06-11 08:39:13.100  2456  2456 E AndroidRuntime: Process: com.android.car, PID: 2456
06-11 08:39:13.100  2456  2456 E AndroidRuntime: java.lang.IllegalStateException: Vehicle HAL not ready
06-11 08:39:13.100  2456  2456 E AndroidRuntime: \tat com.android.car.CarService.onCreate(CarService.java:120)
06-11 08:39:13.100  2456  2456 E AndroidRuntime: Caused by: android.os.DeadObjectException
06-11 08:39:13.100  2456  2456 E AndroidRuntime: \t... 12 more
06-11 08:39:14.010  1284  1301 I ActivityManager: Process com.android.car (pid 2456) has died: fore SVC`

describe('detectFormat', () => {
  it('identifies threadtime', () => {
    expect(detectFormat(THREADTIME.split('\n'))).toBe('threadtime')
  })

  it('identifies the year-prefixed variant', () => {
    const lines = ['2026-06-11 08:39:12.345  1284  1284 I ActivityManager: hello']
    expect(detectFormat(lines)).toBe('threadtime-year')
  })

  it('identifies -v time', () => {
    const lines = ['06-11 08:39:12.345 E/CarService(  2456): VHAL disconnected']
    expect(detectFormat(lines)).toBe('time')
  })

  it('identifies -v brief and prefers it over -v tag', () => {
    const lines = ['E/CarService(  2456): VHAL disconnected']
    expect(detectFormat(lines)).toBe('brief')
  })

  it('identifies -v tag', () => {
    const lines = ['E/CarService: VHAL disconnected']
    expect(detectFormat(lines)).toBe('tag')
  })

  it('identifies -v long despite untagged body lines', () => {
    const lines = [
      '[ 06-11 08:39:12.345  2456: 2456 E/CarService ]',
      'Vehicle HAL not ready',
      '',
      '[ 06-11 08:39:12.400  2456: 2456 E/CarService ]',
      'retrying connection',
      '',
    ]
    expect(detectFormat(lines)).toBe('long')
  })

  it('returns unknown for prose', () => {
    const lines = [
      'Hello, this is not a log file at all.',
      'Just some ordinary sentences.',
      'Nothing here resembles logcat output.',
    ]
    expect(detectFormat(lines)).toBe('unknown')
  })

  it('returns unknown for empty input', () => {
    expect(detectFormat([])).toBe('unknown')
  })
})

describe('parseLog / threadtime', () => {
  const result = parseLog(THREADTIME, { now: NOW })

  it('skips buffer markers and parses every real line', () => {
    expect(result.format).toBe('threadtime')
    expect(result.entries).toHaveLength(9)
    expect(result.entries.some((e) => e.raw.includes('beginning of main'))).toBe(false)
  })

  it('extracts all fields from a line', () => {
    const first = result.entries[0]
    expect(first.pid).toBe(1284)
    expect(first.tid).toBe(1284)
    expect(first.level).toBe('I')
    expect(first.tag).toBe('ActivityManager')
    expect(first.message).toContain('Start proc 2456:com.android.car')
    expect(first.lineNumber).toBe(2)
  })

  it('reconstructs timestamps against the injected clock', () => {
    expect(result.entries[0].ts).toBe(
      new Date(2026, 5, 11, 8, 39, 12, 345).getTime(),
    )
  })

  it('stitches the crash into one block', () => {
    const crash = result.entries.filter((e) => e.tag === 'AndroidRuntime')
    expect(crash).toHaveLength(6)
    const blockIds = new Set(crash.map((e) => e.blockId))
    expect(blockIds.size).toBe(1)
    expect([...blockIds][0]).toBeDefined()
  })

  it('does not put unrelated lines in the crash block', () => {
    const am = result.entries.filter((e) => e.tag === 'ActivityManager')
    expect(am.every((e) => e.blockId === undefined)).toBe(true)
  })

  it('resolves pid to process name and death', () => {
    const proc = result.processes.get(2456)
    expect(proc?.name).toBe('com.android.car')
    expect(proc?.died).toBe(true)
  })

  it('computes stats', () => {
    expect(result.stats.countsByLevel.E).toBe(6)
    expect(result.stats.countsByLevel.I).toBe(2)
    expect(result.stats.durationMs).toBe(1665)
    expect(result.stats.topTags[0]).toEqual({ tag: 'AndroidRuntime', count: 6 })
  })
})

describe('parseLog / other formats', () => {
  it('parses -v time, treating pid as tid', () => {
    const result = parseLog('06-11 08:39:12.345 E/CarService(  2456): VHAL gone', {
      now: NOW,
    })
    expect(result.format).toBe('time')
    expect(result.entries[0].pid).toBe(2456)
    expect(result.entries[0].tid).toBe(2456)
    expect(result.entries[0].tag).toBe('CarService')
    expect(result.entries[0].message).toBe('VHAL gone')
  })

  it('parses -v brief with no timestamp', () => {
    const result = parseLog('E/CarService(  2456): VHAL gone', { now: NOW })
    expect(result.format).toBe('brief')
    expect(result.entries[0].ts).toBeNull()
    expect(result.entries[0].pid).toBe(2456)
    expect(result.stats.durationMs).toBeNull()
  })

  it('parses -v tag with no pid', () => {
    const result = parseLog('W/CarAudioService: focus lost', { now: NOW })
    expect(result.format).toBe('tag')
    expect(result.entries[0].pid).toBeNull()
    expect(result.entries[0].level).toBe('W')
  })

  it('parses -v long and groups multi-line bodies', () => {
    const text = [
      '[ 06-11 08:39:12.345  2456: 2456 E/CarService ]',
      'Vehicle HAL not ready',
      '\tat com.android.car.CarService.onCreate(CarService.java:120)',
      '',
      '[ 06-11 08:39:12.400  2456: 2456 I/CarService ]',
      'retrying',
      '',
    ].join('\n')
    const result = parseLog(text, { now: NOW })
    expect(result.format).toBe('long')
    expect(result.entries).toHaveLength(3)
    expect(result.entries[0].blockId).toBe(result.entries[1].blockId)
    expect(result.entries[0].blockId).toBeDefined()
    expect(result.entries[2].blockId).toBeUndefined()
    expect(result.entries[2].level).toBe('I')
  })

  it('keeps unrecognised text visible rather than dropping it', () => {
    const result = parseLog('total nonsense here\nmore nonsense', { now: NOW })
    expect(result.format).toBe('unknown')
    expect(result.entries).toHaveLength(2)
    expect(result.entries[0].message).toBe('total nonsense here')
  })
})

describe('timestamp inference', () => {
  it('rolls the year forward across a December to January boundary', () => {
    const text = [
      '12-31 23:59:59.000  100  100 I Test: before midnight',
      '01-01 00:00:01.000  100  100 I Test: after midnight',
    ].join('\n')
    const result = parseLog(text, { now: new Date(2026, 11, 31, 23, 59, 59) })
    const [before, after] = result.entries
    expect(after.ts! > before.ts!).toBe(true)
    expect(new Date(before.ts!).getFullYear()).toBe(2026)
    expect(new Date(after.ts!).getFullYear()).toBe(2027)
  })

  it('assumes last year when the current year would be in the future', () => {
    // Reading a December log on 15 January: December cannot be this year.
    const text = '12-20 10:00:00.000  100  100 I Test: hello'
    const result = parseLog(text, { now: new Date(2026, 0, 15) })
    expect(new Date(result.entries[0].ts!).getFullYear()).toBe(2025)
  })

  it('keeps the current year for a log that is merely recent', () => {
    const text = '06-11 08:39:12.345  100  100 I Test: hello'
    const result = parseLog(text, { now: NOW })
    expect(new Date(result.entries[0].ts!).getFullYear()).toBe(2026)
  })
})

describe('robustness against mangled logs', () => {
  it('does not count blank lines as skipped', () => {
    const text = `${THREADTIME}\n\n\n`
    const result = parseLog(text, { now: NOW })
    expect(result.stats.unparsedLines).toBe(0)
  })

  it('counts genuinely unreadable lines as skipped', () => {
    const text = `${THREADTIME}\nthis line is not logcat at all`
    const result = parseLog(text, { now: NOW })
    expect(result.stats.unparsedLines).toBe(1)
  })

  it('keeps a stack trace intact when the tag has been stripped', () => {
    // Some log viewers drop the tag on copy, leaving the frame in its place.
    const text = [
      '07-31 22:15:35.322  4210  4210 E AndroidRuntime: FATAL EXCEPTION: main',
      '07-31 22:15:35.322  4210  4210 E AndroidRuntime: Process: com.example.testapp, PID: 4210',
      '07-31 22:15:35.322  4210  4210 E AndroidRuntime: java.lang.OutOfMemoryError: nope',
      '07-31 22:15:35.322  4210  4210 E AndroidRuntime: \tat com.example.testapp.ImageLoader.load(ImageLoader.java:34)',
      '07-31 22:15:35.322  4210  4210 E android.os.Looper.loop(Looper.java:223)',
      '07-31 22:15:35.322  4210  4210 E android.app.ActivityThread.main(ActivityThread.java:7656)',
    ].join('\n')

    const result = parseLog(text, { now: NOW })
    const blockIds = new Set(result.entries.map((e) => e.blockId))
    expect(blockIds.size).toBe(1)
    expect([...blockIds][0]).toBeDefined()
    // The stripped lines inherit the real tag rather than inventing one.
    expect(result.entries.every((e) => e.tag === 'AndroidRuntime')).toBe(true)
  })

  it('still starts a new entry when the tag is a normal one', () => {
    const text = [
      '07-31 22:15:35.322  4210  4210 E AndroidRuntime: FATAL EXCEPTION: main',
      '07-31 22:15:35.400  4210  4210 I ActivityManager: unrelated',
    ].join('\n')
    const result = parseLog(text, { now: NOW })
    expect(result.entries[1].tag).toBe('ActivityManager')
    expect(result.entries[1].blockId).toBeUndefined()
  })
})

describe('bugreport extraction', () => {
  it('pulls logcat sections out and ignores the rest', () => {
    const text = [
      '========================================================',
      '== dumpstate: 2026-06-11 08:39:00',
      '========================================================',
      '------ MEMORY INFO (/proc/meminfo) ------',
      'MemTotal:        8123456 kB',
      'MemFree:          123456 kB',
      '------ CPU INFO (top -n 1) ------',
      'Tasks: 900 total, 2 running',
      '------ SYSTEM LOG (logcat -b all -v threadtime -d *:v) ------',
      '06-11 08:39:12.345  1284  1284 I ActivityManager: Start proc 2456:com.android.car/1000 for service',
      '06-11 08:39:13.100  2456  2456 E CarService: Vehicle HAL not ready',
      '------ VM TRACES AT LAST ANR ------',
      'some traces here',
      '------ BLOCKED PROCESS WAIT-CHANNELS ------',
      'nothing',
    ].join('\n')

    const result = parseLog(text, { now: NOW })
    expect(result.extractedFromBugreport).toBe(true)
    expect(result.format).toBe('threadtime')
    expect(result.entries).toHaveLength(2)
    expect(result.entries.every((e) => !e.raw.includes('MemTotal'))).toBe(true)
  })

  it('leaves an ordinary logcat alone', () => {
    const result = parseLog(THREADTIME, { now: NOW })
    expect(result.extractedFromBugreport).toBe(false)
  })
})
