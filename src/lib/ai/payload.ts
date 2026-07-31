/**
 * What the AI layer is allowed to see.
 *
 * The deterministic engine runs on the full log in the browser. The model gets
 * only this payload: the extracted findings, the causal edges, and a bounded,
 * *redacted* sample of evidence lines. Never the raw log. That boundary is the
 * privacy claim of the whole tool, so it is enforced here in one place and
 * covered by tests — not scattered across the UI.
 */
import type { AnalysisResult } from '../analyze'
import { redactText } from '../redact'

/** Hard ceiling on the serialized payload. */
const MAX_PAYLOAD_CHARS = 28_000
/** Evidence lines per finding, before trimming kicks in. */
const MAX_EVIDENCE_LINES = 6

export interface AiFinding {
  id: string
  rank: number
  title: string
  ruleId: string
  severity: string
  category: string
  isRoot: boolean
  occurrences: number
  process?: string
  summary: string
  /** Redacted log lines, prefixed with their original line numbers. */
  evidence: string[]
  likelyCausedBy: string[]
  likelyCaused: string[]
}

export interface AiPayload {
  tool: 'search-log'
  log: {
    format: string
    entries: number
    durationMs: number | null
    errorLines: number
    processes: string[]
  }
  /** Ranked as the deterministic engine ranked them. */
  findings: AiFinding[]
  /** Causal links with the engine's stated mechanism. */
  edges: { cause: string; effect: string; reason: string }[]
}

/**
 * Build the payload, redacting every string that originated in the log and
 * trimming until it fits the size ceiling. Trimming order: evidence lines
 * first (down to 2 per finding), then info-severity findings — the narrative
 * loses colour before it loses substance.
 */
export function buildAiPayload(result: AnalysisResult): AiPayload {
  const { parsed, findings, edges } = result

  const payload: AiPayload = {
    tool: 'search-log',
    log: {
      format: parsed.format,
      entries: parsed.stats.parsedEntries,
      durationMs: parsed.stats.durationMs,
      errorLines: parsed.stats.countsByLevel.E + parsed.stats.countsByLevel.F,
      processes: [...parsed.processes.values()]
        .filter((p) => p.name)
        .slice(0, 20)
        .map((p) => `${p.name} (pid ${p.pid}${p.died ? ', died' : ''})`),
    },
    findings: findings.map((f, rank) => ({
      id: f.id,
      rank: rank + 1,
      title: f.title,
      ruleId: f.ruleId,
      severity: f.severity,
      category: f.category,
      isRoot: f.isRoot ?? false,
      occurrences: f.occurrences,
      process: f.process ? redactText(f.process) : undefined,
      summary: redactText(f.summary),
      evidence: f.evidence
        .slice(0, MAX_EVIDENCE_LINES)
        .map((e) => `L${e.lineNumber}: ${redactText(e.raw)}`),
      likelyCausedBy: f.causes ?? [],
      likelyCaused: f.effects ?? [],
    })),
    edges: edges.map((e) => ({
      cause: e.causeId,
      effect: e.effectId,
      reason: e.reason,
    })),
  }

  // Trim to the ceiling.
  if (serializedSize(payload) > MAX_PAYLOAD_CHARS) {
    for (const finding of payload.findings) {
      finding.evidence = finding.evidence.slice(0, 2)
    }
  }
  while (
    serializedSize(payload) > MAX_PAYLOAD_CHARS &&
    payload.findings.some((f) => f.severity === 'info')
  ) {
    const idx = payload.findings.map((f) => f.severity).lastIndexOf('info')
    payload.findings.splice(idx, 1)
  }
  while (serializedSize(payload) > MAX_PAYLOAD_CHARS && payload.findings.length > 5) {
    // Last resort: drop the lowest-ranked findings.
    payload.findings.pop()
  }

  return payload
}

export function serializedSize(payload: AiPayload): number {
  return JSON.stringify(payload).length
}

/** Pretty form shown to the user before anything is sent. */
export function previewPayload(payload: AiPayload): string {
  return JSON.stringify(payload, null, 2)
}
