/**
 * The rule model.
 *
 * A rule is a named piece of Android/AAOS domain knowledge: a signature to look
 * for, what it means, and what an engineer should do about it. Rules never
 * guess — every Finding carries the exact log lines it was derived from, so a
 * user can always check our work.
 */
import type { LogEntry, ProcessInfo } from '../parser/types'

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info'

export type Category =
  | 'crash'
  | 'anr'
  | 'ipc'
  | 'memory'
  | 'watchdog'
  | 'boot'
  | 'security'
  | 'aaos'
  | 'perf'

export const SEVERITY_WEIGHT: Record<Severity, number> = {
  critical: 100,
  high: 60,
  medium: 30,
  low: 12,
  info: 4,
}

export const CATEGORY_LABEL: Record<Category, string> = {
  crash: 'Crash',
  anr: 'ANR',
  ipc: 'Binder / IPC',
  memory: 'Memory',
  watchdog: 'Watchdog',
  boot: 'Boot',
  security: 'SELinux',
  aaos: 'Automotive',
  perf: 'Performance',
}

/** A cited log line. `lineIndex` points into `ParsedLog.entries`. */
export interface Evidence {
  lineIndex: number
  lineNumber: number
  raw: string
}

export interface Finding {
  id: string
  ruleId: string
  title: string
  severity: Severity
  category: Category
  /** 0..1. How sure the rule is that this signature means what it claims. */
  confidence: number
  /** Timestamp of the first occurrence. */
  ts: number | null
  pid?: number
  process?: string
  /** One line, filled from the matched text. */
  summary: string
  /** Static domain knowledge: what this is and why it happens. */
  explanation: string
  /** Concrete things to do next. */
  nextSteps: string[]
  evidence: Evidence[]
  /** How many times this signature fired; evidence may be truncated. */
  occurrences: number
  /** Finding ids that likely caused this one. Filled by correlate(). */
  causes?: string[]
  /** Finding ids this one likely caused. Filled by correlate(). */
  effects?: string[]
  /** Ranking score. Filled by rank(). */
  score?: number
  /** True when nothing else explains it — the thing to fix first. */
  isRoot?: boolean
  docsUrl?: string
}

export interface RuleContext {
  entries: LogEntry[]
  processes: Map<number, ProcessInfo>
  /** Best known name for a pid, falling back to `pid <n>`. */
  processName(pid: number | null | undefined): string
  /**
   * All entries belonging to the same multi-line block as `entry`, or just
   * `[entry]` when it stands alone. Lets a rule that matched `FATAL EXCEPTION`
   * cite the whole stack trace as evidence.
   */
  blockOf(entry: LogEntry): LogEntry[]
}

export interface Rule {
  id: string
  match(ctx: RuleContext): Finding[]
}
