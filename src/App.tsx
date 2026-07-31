import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DropZone } from './components/DropZone'
import { FindingCard } from './components/FindingCard'
import { LogViewer } from './components/LogViewer'
import { AIPanel } from './components/AIPanel'
import { StatsBar } from './components/StatsBar'
import { Timeline } from './components/Timeline'
import { Verdict } from './components/Verdict'
import { downloadText, toJson, toMarkdown } from './lib/export'
import { countSensitiveLines } from './lib/redact'
import type { AnalysisResult } from './lib/analyze'
import type { AnalyzeResponse } from './workers/analyze.worker'

type Status = 'idle' | 'analyzing' | 'done' | 'error'

export default function App() {
  const [status, setStatus] = useState<Status>('idle')
  const [result, setResult] = useState<AnalysisResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sourceName, setSourceName] = useState('')
  const [redact, setRedact] = useState(true)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [highlightIndex, setHighlightIndex] = useState<number | null>(null)
  const workerRef = useRef<Worker | null>(null)

  // One worker for the session; analysing a new log reuses it.
  useEffect(() => {
    const worker = new Worker(
      new URL('./workers/analyze.worker.ts', import.meta.url),
      { type: 'module' },
    )
    worker.onmessage = (event: MessageEvent<AnalyzeResponse>) => {
      if (event.data.ok) {
        setResult(event.data.result)
        setStatus('done')
        // Open the top finding: it is the one we believe should be read first.
        setExpandedId(event.data.result.findings[0]?.id ?? null)
      } else {
        setError(event.data.error)
        setStatus('error')
      }
    }
    worker.onerror = () => {
      setError('The analyser crashed while reading this log.')
      setStatus('error')
    }
    workerRef.current = worker
    return () => worker.terminate()
  }, [])

  const analyse = useCallback((text: string, name: string) => {
    if (text.trim().length === 0) {
      setError('That file appears to be empty.')
      setStatus('error')
      return
    }
    setError(null)
    setSourceName(name)
    setHighlightIndex(null)
    setStatus('analyzing')
    workerRef.current?.postMessage({ text })
  }, [])

  const reset = () => {
    setStatus('idle')
    setResult(null)
    setError(null)
    setSourceName('')
    setHighlightIndex(null)
    setExpandedId(null)
  }

  const byId = useMemo(
    () => new Map((result?.findings ?? []).map((f) => [f.id, f])),
    [result],
  )

  const sensitiveCount = useMemo(() => {
    if (!result) return 0
    // Sampling the first few thousand lines is enough to decide whether to warn,
    // and avoids scanning a 200k-line log with nine regexes for a banner.
    return countSensitiveLines(
      result.parsed.entries.slice(0, 5000).map((e) => e.raw),
    )
  }, [result])

  const rootCount = result?.findings.filter((f) => f.isRoot).length ?? 0

  return (
    <div className="shell">
      <header className="masthead">
        <div>
          <div className="brand">
            <h1>Search Log</h1>
            <span className="caret">█</span>
          </div>
          <p className="tagline">
            Paste an Android or Android&nbsp;Automotive logcat and get a ranked list of
            probable root causes — with the evidence lines cited for every claim.
          </p>
        </div>
        <div className="masthead-meta">
          <div>
            <strong>{status === 'done' ? sourceName : 'no log loaded'}</strong>
          </div>
          <div>runs entirely in your browser</div>
          <div>no upload · no account · no server</div>
        </div>
      </header>

      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}

      {status === 'idle' && (
        <DropZone
          onLoad={analyse}
          onError={(message) => {
            setError(message)
            setStatus('error')
          }}
        />
      )}

      {status === 'error' && (
        <div className="btn-row" style={{ marginBottom: 18 }}>
          <button className="btn" onClick={reset}>
            Start over
          </button>
        </div>
      )}

      {status === 'analyzing' && <div className="loading">Analysing</div>}

      {status === 'done' && result && (
        <>
          {/* The answer first; the measurements below it are supporting detail. */}
          <Verdict
            result={result}
            redact={redact}
            onSelect={(finding) => {
              setExpandedId(finding.id)
              if (finding.evidence[0]) setHighlightIndex(finding.evidence[0].lineIndex)
              document
                .querySelector('.results-grid')
                ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }}
          />

          <StatsBar
            parsed={result.parsed}
            findingCount={result.findings.length}
            rootCount={rootCount}
            elapsedMs={result.elapsedMs}
          />

          {sensitiveCount > 0 && redact && (
            <div className="notice">
              Values that look personal or vehicle-identifying (VIN, MAC, coordinates)
              were found and are masked. Untick <strong>Redact</strong> in the log panel
              to reveal them — exports stay redacted either way.
            </div>
          )}

          <div className="btn-row" style={{ marginBottom: 18 }}>
            <button className="btn" onClick={reset}>
              Load another log
            </button>
            <button
              className="btn"
              onClick={() =>
                downloadText(
                  'search-log-report.md',
                  toMarkdown(result, sourceName),
                  'text/markdown',
                )
              }
            >
              Export Markdown
            </button>
            <button
              className="btn"
              onClick={() =>
                downloadText(
                  'search-log-report.json',
                  toJson(result, sourceName),
                  'application/json',
                )
              }
            >
              Export JSON
            </button>
          </div>

          <Timeline
            findings={result.findings}
            firstTs={result.parsed.stats.firstTs}
            lastTs={result.parsed.stats.lastTs}
            selectedId={expandedId}
            onSelect={(finding) => {
              setExpandedId(finding.id)
              if (finding.evidence[0]) setHighlightIndex(finding.evidence[0].lineIndex)
            }}
          />

          <div className="results-grid">
            <section className="panel">
              <div className="panel-title">
                <span>Findings</span>
                <span className="hint">root causes first</span>
              </div>
              <div className="findings">
                {result.findings.length === 0 ? (
                  <div className="empty">
                    No known failure signatures matched. That is a good sign — but it
                    also means this log may simply not contain the failure you are
                    looking for.
                  </div>
                ) : (
                  result.findings.map((finding) => (
                    <FindingCard
                      key={finding.id}
                      finding={finding}
                      expanded={expandedId === finding.id}
                      redact={redact}
                      byId={byId}
                      edges={result.edges}
                      onToggle={() =>
                        setExpandedId(expandedId === finding.id ? null : finding.id)
                      }
                      onJumpToLine={setHighlightIndex}
                    />
                  ))
                )}
              </div>
            </section>

            <LogViewer
              entries={result.parsed.entries}
              highlightIndex={highlightIndex}
              redact={redact}
              onRedactChange={setRedact}
            />
          </div>

          <AIPanel result={result} />
        </>
      )}

      <footer className="footer">
        <span>
          Search Log — deterministic logcat analysis for Android Automotive. Every
          finding traces to a rule and the lines that triggered it; the optional AI
          narrative sees only the redacted findings, never your log.
        </span>
        <span>Built by Aravind Kumar</span>
      </footer>
    </div>
  )
}
