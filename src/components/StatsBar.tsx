import type { ParsedLog } from '../lib/parser/types'

interface StatsBarProps {
  parsed: ParsedLog
  findingCount: number
  rootCount: number
  elapsedMs: number
}

const FORMAT_LABEL: Record<string, string> = {
  threadtime: '-v threadtime',
  'threadtime-year': '-v threadtime (year)',
  time: '-v time',
  brief: '-v brief',
  tag: '-v tag',
  long: '-v long',
  unknown: 'unrecognised',
}

function formatDuration(ms: number | null): string {
  if (ms === null) return 'no timestamps'
  if (ms < 1000) return `${ms}ms`
  const seconds = ms / 1000
  if (seconds < 90) return `${seconds.toFixed(1)}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${Math.round(seconds % 60)}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

export function StatsBar({ parsed, findingCount, rootCount, elapsedMs }: StatsBarProps) {
  const { stats } = parsed
  const errors = stats.countsByLevel.E + stats.countsByLevel.F
  const errorRate = stats.parsedEntries > 0 ? (errors / stats.parsedEntries) * 100 : 0

  return (
    <div className="stats">
      <div className="stat">
        <span className="label">Entries</span>
        <span className="value">{stats.parsedEntries.toLocaleString()}</span>
        <span className="sub">
          {stats.unparsedLines > 0
            ? `${stats.unparsedLines.toLocaleString()} lines skipped`
            : 'all lines parsed'}
        </span>
      </div>

      <div className="stat">
        <span className="label">Errors</span>
        <span className={`value${errorRate > 5 ? ' warn' : ''}`}>
          {errors.toLocaleString()}
        </span>
        <span className="sub">{errorRate.toFixed(1)}% of lines</span>
      </div>

      <div className="stat">
        <span className="label">Findings</span>
        <span className="value">{findingCount}</span>
        <span className="sub">
          {rootCount} root {rootCount === 1 ? 'cause' : 'causes'}
        </span>
      </div>

      <div className="stat">
        <span className="label">Duration</span>
        <span className="value muted">{formatDuration(stats.durationMs)}</span>
        <span className="sub">wall clock</span>
      </div>

      <div className="stat">
        <span className="label">Processes</span>
        <span className="value muted">{parsed.processes.size}</span>
        <span className="sub">named in log</span>
      </div>

      <div className="stat">
        <span className="label">Format</span>
        <span className="value muted">{FORMAT_LABEL[parsed.format] ?? parsed.format}</span>
        <span className="sub">
          {parsed.extractedFromBugreport ? 'from bugreport' : 'auto-detected'}
        </span>
      </div>

      <div className="stat">
        <span className="label">Analysed in</span>
        <span className="value muted">{Math.round(elapsedMs)}ms</span>
        <span className="sub">in your browser</span>
      </div>
    </div>
  )
}
