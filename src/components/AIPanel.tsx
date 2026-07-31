import { useEffect, useMemo, useRef, useState } from 'react'
import type { AnalysisResult } from '../lib/analyze'
import { devApiKey, loadApiKey, saveApiKey } from '../lib/ai/keyStore'
import type { NarrativeUsage } from '../lib/ai/client'
import { MODEL_ID } from '../lib/ai/prompt'
import { buildAiPayload, previewPayload, serializedSize } from '../lib/ai/payload'

interface AIPanelProps {
  result: AnalysisResult
}

type Status = 'idle' | 'streaming' | 'done' | 'error'

/**
 * Optional AI narrative over the deterministic findings.
 *
 * Design constraints, in order: (1) nothing is sent anywhere until the user
 * explicitly clicks, and what would be sent is inspectable beforehand;
 * (2) bring-your-own-key, so the public deployment costs its owner nothing
 * and the key goes only browser -> Anthropic; (3) the deterministic report
 * stands on its own — this panel annotates it, never replaces it.
 */
export function AIPanel({ result }: AIPanelProps) {
  const [apiKey, setApiKey] = useState(loadApiKey)
  const [status, setStatus] = useState<Status>('idle')
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [usage, setUsage] = useState<NarrativeUsage | null>(null)
  const abortRef = useRef<(() => void) | null>(null)

  const payload = useMemo(() => buildAiPayload(result), [result])
  const payloadSize = serializedSize(payload)

  // A new analysis invalidates the previous narrative.
  useEffect(() => {
    setStatus('idle')
    setText('')
    setError('')
    setUsage(null)
    abortRef.current?.()
  }, [result])

  useEffect(() => () => abortRef.current?.(), [])

  const generate = () => {
    saveApiKey(apiKey)
    setStatus('streaming')
    setText('')
    setError('')
    setUsage(null)
    // The Anthropic SDK loads lazily so visitors who never use the AI layer
    // never download it.
    void import('../lib/ai/client').then(({ streamNarrative }) => {
      abortRef.current = streamNarrative(apiKey, payload, {
        onText: (delta) => setText((prev) => prev + delta),
        onDone: (u) => {
          setUsage(u)
          setStatus('done')
        },
        onError: (message) => {
          setError(message)
          setStatus('error')
        },
      })
    })
  }

  const stop = () => {
    abortRef.current?.()
    setStatus(text ? 'done' : 'idle')
  }

  return (
    <section className="panel ai-panel">
      <div className="panel-title">
        <span>AI narrative</span>
        <span className="hint">optional · bring your own Anthropic API key</span>
      </div>

      <div className="ai-body">
        {status === 'idle' && (
          <>
            <p className="ai-intro">
              Have Claude write a causal narrative over the findings above: what broke
              first, how sure the analyzer should be, and a prioritized plan. Only the{' '}
              <strong>redacted findings</strong> below are sent — never the raw log. Your
              key is stored in this browser only and sent only to Anthropic.
            </p>

            <div className="ai-controls">
              <input
                type="password"
                placeholder="sk-ant-…"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value.trim())}
                aria-label="Anthropic API key"
                autoComplete="off"
              />
              <button
                className="btn btn-primary"
                disabled={!apiKey.startsWith('sk-ant-')}
                onClick={generate}
              >
                Generate narrative
              </button>
              {apiKey && (
                <button
                  className="btn"
                  onClick={() => {
                    setApiKey('')
                    saveApiKey('')
                  }}
                >
                  Forget key
                </button>
              )}
            </div>

            {apiKey && apiKey === devApiKey() && (
              <p className="ai-devkey">
                Using <code>ANTHROPIC_API_KEY</code> from your shell — dev server only.
                Production builds never embed it; deployed visitors bring their own.
              </p>
            )}

            <details className="ai-preview">
              <summary>
                Exactly what will be sent ({(payloadSize / 1024).toFixed(1)}KB, model{' '}
                {MODEL_ID})
              </summary>
              <pre>{previewPayload(payload)}</pre>
            </details>
          </>
        )}

        {status === 'streaming' && (
          <>
            <div className="btn-row">
              <button className="btn" onClick={stop}>
                Stop
              </button>
              <span className="ai-status">Claude is reading the findings…</span>
            </div>
            <Narrative text={text} streaming />
          </>
        )}

        {(status === 'done' || status === 'error') && (
          <>
            {text && <Narrative text={text} />}
            {error && (
              <div className="notice error" role="alert">
                {error}
              </div>
            )}
            <div className="btn-row" style={{ marginTop: 12 }}>
              <button className="btn" onClick={generate}>
                Regenerate
              </button>
              {usage && (
                <span className="ai-status">
                  {usage.model} · {usage.inputTokens.toLocaleString()} in /{' '}
                  {usage.outputTokens.toLocaleString()} out tokens
                </span>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  )
}

/**
 * Minimal renderer for the narrow Markdown the prompt asks for: `##` headers,
 * `-` bullets, **bold**, `code`. A full Markdown library is not worth its
 * bundle weight for three headers and some emphasis.
 */
function Narrative({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const blocks = useMemo(() => text.split(/\n{2,}/), [text])

  return (
    <div className={`ai-narrative${streaming ? ' streaming' : ''}`}>
      {blocks.map((block, i) => {
        const trimmed = block.trim()
        if (!trimmed) return null
        if (trimmed.startsWith('## ')) {
          return <h4 key={i}>{trimmed.slice(3)}</h4>
        }
        const lines = trimmed.split('\n')
        const isList = lines.every((l) => /^\s*(?:[-*]|\d+[.)])\s/.test(l))
        if (isList) {
          return (
            <ul key={i}>
              {lines.map((line, j) => (
                <li key={j}>{renderInline(line.replace(/^\s*(?:[-*]|\d+[.)])\s/, ''))}</li>
              ))}
            </ul>
          )
        }
        return <p key={i}>{renderInline(trimmed)}</p>
      })}
      {streaming && <span className="caret">█</span>}
    </div>
  )
}

/** Handle **bold** and `code` spans within a line. */
function renderInline(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/)
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i}>{part.slice(2, -2)}</strong>
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={i}>{part.slice(1, -1)}</code>
    }
    return part
  })
}
