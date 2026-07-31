/**
 * Shared machinery for writing rules.
 *
 * Most signatures are "match this regex on the message, in this tag, and say
 * what it means". `patternRule` covers those so each rule file stays a list of
 * domain knowledge rather than a list of loops.
 *
 * The important behaviour here is **grouping**: a real log repeats the same
 * error hundreds of times. Emitting 300 findings for one broken thing buries
 * the actual root cause, so identical signatures collapse into one finding
 * that reports its occurrence count and cites a bounded sample.
 */
import { LEVEL_RANK } from '../parser/types'
import type { LogEntry, LogLevel } from '../parser/types'
import type { Category, Evidence, Finding, Rule, RuleContext, Severity } from './types'

/** Cap on cited lines per finding, so a runaway signature can't blow up memory. */
const MAX_EVIDENCE = 12

export interface PatternRuleSpec {
  id: string
  title: string
  severity: Severity
  category: Category
  /** How much we trust that this signature means what the rule claims. */
  confidence: number
  /** Tested against `entry.message`. */
  pattern: RegExp
  /** Optional tag restriction — cheap, and cuts false positives sharply. */
  tag?: RegExp
  /** Optional minimum log level. */
  minLevel?: LogLevel
  /**
   * Collapses repeats. Findings sharing a key become one finding.
   * Defaults to grouping every match of the rule together.
   */
  groupKey?: (m: RegExpExecArray, entry: LogEntry) => string
  /** One-line description built from the match. */
  summary: (m: RegExpExecArray, entry: LogEntry, ctx: RuleContext) => string
  /**
   * The process the finding is *about*, when that differs from the process
   * that logged the line. ActivityManager logs a kill, but the finding
   * concerns the process it killed — attributing it to system_server sends
   * the reader to the wrong place entirely.
   */
  subject?: (m: RegExpExecArray, entry: LogEntry, ctx: RuleContext) => string
  explanation: string
  nextSteps: string[]
  docsUrl?: string
  /** Cite the whole multi-line block (stack trace) rather than one line. */
  includeBlock?: boolean
}

export function toEvidence(entry: LogEntry): Evidence {
  return { lineIndex: entry.index, lineNumber: entry.lineNumber, raw: entry.raw }
}

/** Build a rule from a declarative spec. */
export function patternRule(spec: PatternRuleSpec): Rule {
  return {
    id: spec.id,
    match(ctx: RuleContext): Finding[] {
      const groups = new Map<
        string,
        { finding: Finding; evidence: Evidence[]; count: number }
      >()

      for (const entry of ctx.entries) {
        if (spec.minLevel && LEVEL_RANK[entry.level] < LEVEL_RANK[spec.minLevel]) {
          continue
        }
        if (spec.tag && !spec.tag.test(entry.tag)) continue

        // Regexes are reused across entries; reset lastIndex in case a /g slips in.
        spec.pattern.lastIndex = 0
        const m = spec.pattern.exec(entry.message)
        if (!m) continue

        const key = spec.groupKey ? spec.groupKey(m, entry) : spec.id
        const lines = spec.includeBlock ? ctx.blockOf(entry) : [entry]
        const existing = groups.get(key)

        if (existing) {
          existing.count++
          for (const line of lines) {
            if (existing.evidence.length < MAX_EVIDENCE) {
              existing.evidence.push(toEvidence(line))
            }
          }
          continue
        }

        groups.set(key, {
          count: 1,
          evidence: lines.slice(0, MAX_EVIDENCE).map(toEvidence),
          finding: {
            id: `${spec.id}:${key}`,
            ruleId: spec.id,
            title: spec.title,
            severity: spec.severity,
            category: spec.category,
            confidence: spec.confidence,
            ts: entry.ts,
            pid: entry.pid ?? undefined,
            process: spec.subject
              ? spec.subject(m, entry, ctx)
              : entry.pid !== null
                ? ctx.processName(entry.pid)
                : undefined,
            summary: spec.summary(m, entry, ctx),
            explanation: spec.explanation,
            nextSteps: spec.nextSteps,
            evidence: [],
            occurrences: 0,
            docsUrl: spec.docsUrl,
          },
        })
      }

      return [...groups.values()].map(({ finding, evidence, count }) => ({
        ...finding,
        evidence,
        occurrences: count,
      }))
    },
  }
}

/**
 * Build a finding directly, for rules whose logic is more than a regex
 * (boot-loop detection, GC thrash, anything that needs to count or compare).
 */
export function makeFinding(
  spec: Omit<Finding, 'evidence' | 'occurrences'> & {
    evidence: LogEntry[]
    occurrences?: number
  },
): Finding {
  const { evidence, occurrences, ...rest } = spec
  return {
    ...rest,
    evidence: evidence.slice(0, MAX_EVIDENCE).map(toEvidence),
    occurrences: occurrences ?? evidence.length,
  }
}
