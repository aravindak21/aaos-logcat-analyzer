/**
 * Top-level analysis pipeline: parse -> match rules -> correlate -> rank.
 */
import { parseLog } from '../parser/parseLog'
import type { ParseOptions } from '../parser/parseLog'
import type { ParsedLog } from '../parser/types'
import type { Finding } from '../rules/types'
import { correlate } from './correlate'
import type { CorrelationEdge } from './correlate'
import { runRules } from './engine'
import { rank } from './rank'

export interface AnalysisResult {
  parsed: ParsedLog
  /** Ranked, root causes first. */
  findings: Finding[]
  edges: CorrelationEdge[]
  /** Wall-clock time the analysis took, for the stats bar. */
  elapsedMs: number
}

export function analyze(text: string, options: ParseOptions = {}): AnalysisResult {
  const started = performance.now()

  const parsed = parseLog(text, options)
  const findings = runRules(parsed)
  const edges = correlate(findings)
  rank(findings)

  return { parsed, findings, edges, elapsedMs: performance.now() - started }
}

export { correlate, rank, runRules }
export type { CorrelationEdge, Finding, ParsedLog }
