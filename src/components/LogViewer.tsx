import { useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { redactLine } from '../lib/redact'
import { LEVEL_RANK } from '../lib/parser/types'
import type { LogEntry, LogLevel } from '../lib/parser/types'

interface LogViewerProps {
  entries: LogEntry[]
  highlightIndex: number | null
  redact: boolean
  onRedactChange(value: boolean): void
}

const LEVELS: LogLevel[] = ['V', 'D', 'I', 'W', 'E', 'F']
const ROW_HEIGHT = 18

/**
 * Virtualised log view.
 *
 * A 200k-line log is 200k DOM nodes if rendered naively, which locks the tab.
 * Only the visible window is mounted, so scrolling stays smooth regardless of
 * log size — the filter runs over the array, not the DOM.
 */
export function LogViewer({
  entries,
  highlightIndex,
  redact,
  onRedactChange,
}: LogViewerProps) {
  const [query, setQuery] = useState('')
  const [minLevel, setMinLevel] = useState<LogLevel>('V')
  const [tagFilter, setTagFilter] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const tag = tagFilter.trim().toLowerCase()
    const floor = LEVEL_RANK[minLevel]

    if (!needle && !tag && floor === 0) return entries

    return entries.filter((entry) => {
      if (LEVEL_RANK[entry.level] < floor) return false
      if (tag && !entry.tag.toLowerCase().includes(tag)) return false
      if (needle && !entry.raw.toLowerCase().includes(needle)) return false
      return true
    })
  }, [entries, query, minLevel, tagFilter])

  const virtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 24,
  })

  // Jumping from a finding's evidence: the target is an index into the full
  // entry list, so it has to be located within the current filtered view.
  useEffect(() => {
    if (highlightIndex === null) return
    const position = filtered.findIndex((e) => e.index === highlightIndex)
    if (position >= 0) {
      virtualizer.scrollToIndex(position, { align: 'center' })
    }
  }, [highlightIndex, filtered, virtualizer])

  const items = virtualizer.getVirtualItems()

  return (
    <section className="panel viewer">
      <div className="panel-title">
        <span>Log</span>
        <span className="hint">
          {filtered.length.toLocaleString()}
          {filtered.length !== entries.length &&
            ` of ${entries.length.toLocaleString()}`}{' '}
          lines
        </span>
      </div>

      <div className="filters">
        <input
          type="search"
          placeholder="Search all lines…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search log lines"
        />
        <input
          type="search"
          placeholder="Tag…"
          value={tagFilter}
          onChange={(e) => setTagFilter(e.target.value)}
          aria-label="Filter by tag"
          style={{ flex: '0 1 120px', minWidth: 90 }}
        />
        <select
          value={minLevel}
          onChange={(e) => setMinLevel(e.target.value as LogLevel)}
          aria-label="Minimum log level"
        >
          {LEVELS.map((level) => (
            <option key={level} value={level}>
              {level}+
            </option>
          ))}
        </select>
        <label>
          <input
            type="checkbox"
            checked={redact}
            onChange={(e) => onRedactChange(e.target.checked)}
          />
          Redact
        </label>
      </div>

      <div className="log-scroll" ref={scrollRef}>
        {filtered.length === 0 ? (
          <div className="empty">No lines match these filters.</div>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            <div
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                transform: `translateY(${items[0]?.start ?? 0}px)`,
              }}
            >
              {items.map((item) => {
                const entry = filtered[item.index]
                const text = redact ? redactLine(entry.message).text : entry.message
                return (
                  <div
                    key={item.key}
                    className={`log-line lvl-row-${entry.level}${
                      entry.index === highlightIndex ? ' highlighted' : ''
                    }`}
                    style={{ height: ROW_HEIGHT }}
                  >
                    <span className="ln">{entry.lineNumber}</span>
                    <span className={`lvl lvl-${entry.level}`}>{entry.level}</span>
                    <span className="tag">{entry.tag}</span>
                    <span className="msg">{text}</span>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
