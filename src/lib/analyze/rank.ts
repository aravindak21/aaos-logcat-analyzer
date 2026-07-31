/**
 * Ranking.
 *
 * Severity alone is the wrong sort order. A log where the Vehicle HAL died
 * contains forty critical-severity DeadObjectExceptions and one critical-
 * severity HAL death; sorting by severity puts the symptoms on top. So the
 * score folds in the causal graph: causing things outranks being caused.
 */
import { SEVERITY_WEIGHT } from '../rules/types'
import type { Finding, Severity } from '../rules/types'

/**
 * Severities that can carry a "root cause" badge.
 *
 * "Nothing explains this" is only interesting for something worth fixing. An
 * informational marker like "Boot completed" has no cause by definition, and
 * badging it a root cause makes the label meaningless everywhere else.
 */
const ROOT_ELIGIBLE: Severity[] = ['critical', 'high', 'medium']

/** Each downstream effect this finding explains adds this much. */
const EFFECT_BONUS = 0.4
/** Multiplier applied when something else already explains this finding. */
const EXPLAINED_PENALTY = 0.35
/**
 * Multiplier for a finding nothing else explains.
 *
 * Without this, raw severity wins: an SELinux denial (medium) that caused a
 * cascade of critical failures sorts below the critical failures it caused.
 * That is precisely the ordering this tool exists to correct, so being a root
 * is scored as the property it is — the panel promises "root causes first".
 */
const ROOT_BONUS = 1.5

/**
 * Score and sort findings in place, marking roots.
 *
 * A finding is a **root** when nothing in the log explains it. Those are what
 * an engineer should fix; everything else is downstream noise that will
 * disappear once the root is fixed.
 */
export function rank(findings: Finding[]): Finding[] {
  for (const finding of findings) {
    const causeCount = finding.causes?.length ?? 0
    const effectCount = finding.effects?.length ?? 0

    // Root = nothing explains it, AND it is either worth fixing on its own or
    // it explains something else. The second clause matters: the head of a
    // cascade can be a individually-minor line (a heap growth that ends in an
    // OOM crash), and that is exactly the line worth surfacing.
    finding.isRoot =
      causeCount === 0 &&
      (ROOT_ELIGIBLE.includes(finding.severity) || effectCount > 0)

    const base = SEVERITY_WEIGHT[finding.severity] * finding.confidence
    const explains = 1 + EFFECT_BONUS * effectCount
    const explained = causeCount > 0 ? EXPLAINED_PENALTY : 1

    // A signature that fired many times is mildly more interesting than one
    // that fired once, but only mildly — log10 keeps a chatty rule from
    // dominating a rare critical one.
    const volume = 1 + Math.log10(Math.max(1, finding.occurrences)) * 0.1

    const root = finding.isRoot ? ROOT_BONUS : 1

    finding.score = base * explains * explained * root * volume
  }

  return findings.sort((a, b) => {
    const diff = (b.score ?? 0) - (a.score ?? 0)
    if (diff !== 0) return diff
    // Stable tiebreak: earlier problems first, since they usually came first
    // causally too.
    return (a.ts ?? 0) - (b.ts ?? 0)
  })
}
