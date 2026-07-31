import type { Finding, Severity } from '../lib/rules/types'

interface TimelineProps {
  findings: Finding[]
  firstTs: number | null
  lastTs: number | null
  selectedId: string | null
  onSelect(finding: Finding): void
}

const SEVERITY_COLOR: Record<Severity, string> = {
  critical: 'var(--sev-critical)',
  high: 'var(--sev-high)',
  medium: 'var(--sev-medium)',
  low: 'var(--sev-low)',
  info: 'var(--sev-info)',
}

function clockTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/**
 * Findings placed on a wall-clock track.
 *
 * Reading a cascade as a list loses the thing that makes it a cascade — that
 * one finding happened first and the rest clustered right after it. On the
 * track that shape is immediate.
 */
export function Timeline({
  findings,
  firstTs,
  lastTs,
  selectedId,
  onSelect,
}: TimelineProps) {
  const timed = findings.filter((f) => f.ts !== null)
  if (firstTs === null || lastTs === null || timed.length === 0) return null

  const span = Math.max(1, lastTs - firstTs)

  return (
    <div className="panel timeline" style={{ marginBottom: 18 }}>
      <div className="timeline-track">
        {timed.map((finding) => {
          const left = ((finding.ts! - firstTs) / span) * 100
          return (
            <button
              key={finding.id}
              className={`timeline-band${finding.id === selectedId ? ' active' : ''}`}
              style={{
                left: `${left}%`,
                width: finding.isRoot ? 4 : 2,
                background: SEVERITY_COLOR[finding.severity],
                color: SEVERITY_COLOR[finding.severity],
              }}
              title={`${clockTime(finding.ts!)} — ${finding.title}`}
              aria-label={`${finding.title} at ${clockTime(finding.ts!)}`}
              onClick={() => onSelect(finding)}
            />
          )
        })}
      </div>
      <div className="timeline-axis">
        <span>{clockTime(firstTs)}</span>
        <span className="hint">
          {timed.length} findings on the timeline — click a band to jump
        </span>
        <span>{clockTime(lastTs)}</span>
      </div>
    </div>
  )
}
