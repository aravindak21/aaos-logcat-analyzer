import { redactLine } from '../lib/redact'
import { CATEGORY_LABEL } from '../lib/rules/types'
import type { Finding } from '../lib/rules/types'
import type { CorrelationEdge } from '../lib/analyze/correlate'

interface FindingCardProps {
  finding: Finding
  expanded: boolean
  redact: boolean
  byId: Map<string, Finding>
  edges: CorrelationEdge[]
  onToggle(): void
  onJumpToLine(lineIndex: number): void
}

function clockTime(ts: number | null): string {
  if (ts === null) return ''
  const d = new Date(ts)
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

export function FindingCard({
  finding,
  expanded,
  redact,
  byId,
  edges,
  onToggle,
  onJumpToLine,
}: FindingCardProps) {
  const causes = (finding.causes ?? [])
    .map((id) => ({
      finding: byId.get(id),
      reason: edges.find((e) => e.causeId === id && e.effectId === finding.id)?.reason,
    }))
    .filter(
      (c): c is { finding: Finding; reason: string | undefined } =>
        c.finding !== undefined,
    )

  const effects = (finding.effects ?? [])
    .map((id) => byId.get(id))
    .filter((f): f is Finding => f !== undefined)

  const display = (text: string) => (redact ? redactLine(text).text : text)

  return (
    <article className={`finding sev-${finding.severity}`}>
      <button
        className="finding-head"
        onClick={onToggle}
        aria-expanded={expanded}
      >
        <div className="finding-tags">
          <span className={`tag sev-${finding.severity}`}>{finding.severity}</span>
          <span className="tag category">{CATEGORY_LABEL[finding.category]}</span>
          {finding.isRoot && <span className="tag root">Root cause</span>}
          {finding.occurrences > 1 && (
            <span className="tag count">×{finding.occurrences}</span>
          )}
          {finding.ts !== null && (
            <span className="tag count">{clockTime(finding.ts)}</span>
          )}
        </div>
        <div className="finding-title">{finding.title}</div>
        <div className="finding-summary">{display(finding.summary)}</div>
      </button>

      {expanded && (
        <div className="finding-body">
          <h4>What this means</h4>
          <p>{finding.explanation}</p>

          {causes.length > 0 && (
            <div className="causal-note">
              <strong>Likely caused by:</strong>{' '}
              {causes.map((c, i) => (
                <span key={c.finding.id}>
                  {i > 0 && '; '}
                  {c.finding.title}
                  {c.reason && ` — ${c.reason}`}
                </span>
              ))}
              . Fixing that should remove this one.
            </div>
          )}

          {effects.length > 0 && (
            <div className="causal-note">
              <strong>Likely caused:</strong>{' '}
              {effects.map((e) => e.title).join(', ')}.
            </div>
          )}

          {finding.nextSteps.length > 0 && (
            <>
              <h4>Next steps</h4>
              <ol>
                {finding.nextSteps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            </>
          )}

          <h4>
            Evidence
            {finding.occurrences > finding.evidence.length &&
              ` (first ${finding.evidence.length} of ${finding.occurrences})`}
          </h4>
          <div className="evidence">
            {finding.evidence.map((e) => (
              <div
                key={`${e.lineIndex}-${e.lineNumber}`}
                className="evidence-line"
                role="button"
                tabIndex={0}
                title="Jump to this line in the log"
                onClick={() => onJumpToLine(e.lineIndex)}
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter') onJumpToLine(e.lineIndex)
                }}
              >
                <span className="ln">{e.lineNumber}</span>
                <span className="txt">{display(e.raw)}</span>
              </div>
            ))}
          </div>

          {finding.docsUrl && (
            <a
              className="docs-link"
              href={finding.docsUrl}
              target="_blank"
              rel="noreferrer noopener"
            >
              Reference documentation →
            </a>
          )}
        </div>
      )}
    </article>
  )
}
