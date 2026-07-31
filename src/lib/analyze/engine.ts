/**
 * Runs the rule set over a parsed log.
 *
 * The context built here is shared by every rule, so the expensive lookups
 * (pid -> name, blockId -> lines) are computed once rather than per rule.
 */
import type { LogEntry, ParsedLog } from '../parser/types'
import { ALL_RULES } from '../rules'
import type { Finding, Rule, RuleContext } from '../rules/types'

export function createRuleContext(parsed: ParsedLog): RuleContext {
  const blocks = new Map<number, LogEntry[]>()
  for (const entry of parsed.entries) {
    if (entry.blockId === undefined) continue
    const existing = blocks.get(entry.blockId)
    if (existing) existing.push(entry)
    else blocks.set(entry.blockId, [entry])
  }

  return {
    entries: parsed.entries,
    processes: parsed.processes,

    processName(pid) {
      if (pid === null || pid === undefined) return 'unknown process'
      return parsed.processes.get(pid)?.name ?? `pid ${pid}`
    },

    blockOf(entry) {
      if (entry.blockId === undefined) return [entry]
      return blocks.get(entry.blockId) ?? [entry]
    },
  }
}

/**
 * Run every rule and collect the findings.
 *
 * A rule that throws is skipped rather than failing the whole analysis — a
 * single bad regex should never cost the user their entire report.
 */
export function runRules(parsed: ParsedLog, rules: Rule[] = ALL_RULES): Finding[] {
  const ctx = createRuleContext(parsed)
  const findings: Finding[] = []

  for (const rule of rules) {
    try {
      findings.push(...rule.match(ctx))
    } catch (error) {
      console.error(`Rule "${rule.id}" failed and was skipped:`, error)
    }
  }

  return findings
}
