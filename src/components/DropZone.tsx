import { useRef, useState } from 'react'
import { SAMPLES } from '../samples'

interface DropZoneProps {
  onLoad(text: string, sourceName: string): void
  onError(message: string): void
}

/** Refuse anything implausibly large rather than hanging the tab. */
const MAX_BYTES = 80 * 1024 * 1024

export function DropZone({ onLoad, onError }: DropZoneProps) {
  const [dragging, setDragging] = useState(false)
  const [pasted, setPasted] = useState('')
  const [loadingSample, setLoadingSample] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  async function readFile(file: File) {
    if (file.size > MAX_BYTES) {
      onError(
        `${file.name} is ${(file.size / 1024 / 1024).toFixed(0)}MB. The limit is ${MAX_BYTES / 1024 / 1024}MB — split it or filter it with \`adb logcat -b main\` first.`,
      )
      return
    }
    try {
      onLoad(await file.text(), file.name)
    } catch {
      onError(`Could not read ${file.name}.`)
    }
  }

  async function loadSample(id: string, path: string, label: string) {
    setLoadingSample(id)
    try {
      const response = await fetch(path)
      if (!response.ok) throw new Error(String(response.status))
      onLoad(await response.text(), label)
    } catch {
      onError(`Could not load the ${label} sample.`)
    } finally {
      setLoadingSample(null)
    }
  }

  return (
    <div>
      <div
        className={`dropzone${dragging ? ' dragging' : ''}`}
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            inputRef.current?.click()
          }
        }}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          const file = e.dataTransfer.files[0]
          if (file) void readFile(file)
        }}
      >
        <h2>Drop a logcat here</h2>
        <p>
          Or click to browse. Accepts <code>adb logcat</code> output in threadtime, time,
          brief, tag or long format, and plain-text bugreports — the logcat sections are
          pulled out automatically.
        </p>
        <p className="privacy">
          Parsing runs entirely in your browser — there is no server to upload to. The
          optional AI narrative sends only redacted findings, only when you ask.
        </p>
        <input
          ref={inputRef}
          type="file"
          accept=".log,.txt,text/plain"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void readFile(file)
            e.target.value = ''
          }}
        />
      </div>

      <textarea
        className="paste-area"
        placeholder="…or paste log text here"
        value={pasted}
        onChange={(e) => setPasted(e.target.value)}
        spellCheck={false}
      />
      <div className="btn-row" style={{ marginTop: 10 }}>
        <button
          className="btn btn-primary"
          disabled={pasted.trim().length === 0}
          onClick={() => onLoad(pasted, 'pasted text')}
        >
          Analyse pasted text
        </button>
        {pasted.length > 0 && (
          <button className="btn" onClick={() => setPasted('')}>
            Clear
          </button>
        )}
      </div>

      <div className="samples">
        <h3>Sample logs</h3>
        <p>
          Every sample below is <strong>synthetic</strong> — hand-written to exercise the
          rules, not captured from a real vehicle. They are labelled as such so nobody
          mistakes them for real captures.
        </p>
        <div className="sample-grid">
          {SAMPLES.map((sample) => (
            <button
              key={sample.id}
              className="sample-card"
              disabled={loadingSample !== null}
              onClick={() => void loadSample(sample.id, sample.path, sample.label)}
            >
              <strong>
                {loadingSample === sample.id ? 'Loading…' : sample.label}
              </strong>
              <span>{sample.description}</span>
              <span className="synthetic-tag">Synthetic</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
