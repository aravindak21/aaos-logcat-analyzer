import { describe, expect, it } from 'vitest'
import { analyze } from '../src/lib/analyze'
import { buildAiPayload } from '../src/lib/ai/payload'
import { streamNarrative } from '../src/lib/ai/client'
import {
  DOC_BASIC_STREAM,
  NARRATIVE_STREAM,
  REFUSAL_STREAM,
  sseResponse,
} from './fixtures/anthropic-sse'

/**
 * The AI client, driven by the sample SSE responses from Anthropic's own
 * streaming documentation (see tests/fixtures/anthropic-sse.ts).
 *
 * What this proves: our request construction is what we intend, the SDK's
 * parser accepts it, text deltas reach onText in order (including across the
 * documented `ping` events), completion reports usage, and a refusal routes to
 * onError rather than rendering as an empty success.
 *
 * What it deliberately does NOT prove: that Anthropic's live API accepts the
 * request. That needs a real key. The live 401 round-trip verified in-browser
 * covers transport and error mapping; a successful generation is the one
 * remaining manual step.
 */

const NOW = new Date(2026, 6, 31, 12, 0, 0)
const LOG = [
  // Routine chatter that matches no rule — must never reach the model.
  '06-11 08:39:10.000  100  100 D SecretService: user_token=hunter2 loaded from keystore',
  '06-11 08:39:12.345  100  100 E AndroidRuntime: FATAL EXCEPTION: main',
  '06-11 08:39:12.345  100  100 E AndroidRuntime: Process: com.example, PID: 100',
  '06-11 08:39:12.345  100  100 E AndroidRuntime: java.lang.IllegalStateException: boom',
].join('\n')

interface CapturedRequest {
  url: string
  body: Record<string, unknown>
  headers: Headers
}

interface RunResult {
  text: string
  deltas: string[]
  usage: { inputTokens: number; outputTokens: number; model: string } | null
  error: string | null
  request: CapturedRequest
}

function run(raw: string): Promise<RunResult> {
  const payload = buildAiPayload(analyze(LOG, { now: NOW }))
  const captured: CapturedRequest[] = []

  return new Promise((resolve, reject) => {
    let text = ''
    const deltas: string[] = []

    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      captured.push({
        url: String(input),
        body: JSON.parse(String(init?.body)),
        headers: new Headers(init?.headers),
      })
      return sseResponse(raw)
    }

    streamNarrative(
      'sk-ant-test-key',
      payload,
      {
        onText: (delta) => {
          deltas.push(delta)
          text += delta
        },
        onDone: (usage) =>
          resolve({ text, deltas, usage, error: null, request: captured[0] }),
        onError: (error) =>
          resolve({ text, deltas, usage: null, error, request: captured[0] }),
      },
      { fetch: mockFetch },
    )

    setTimeout(() => reject(new Error('stream never settled')), 5000)
  })
}

describe('AI client against the documented SSE format', () => {
  it("parses the docs' basic streaming response", async () => {
    const result = await run(DOC_BASIC_STREAM)
    expect(result.error).toBeNull()
    expect(result.text).toBe('Hello!')
    // Deltas surface individually so the UI can render progressively.
    expect(result.deltas).toEqual(['Hello', '!'])
  })

  it('tolerates the ping events the docs interleave', async () => {
    // DOC_BASIC_STREAM contains an `event: ping` between content_block_start
    // and the first delta. A handler that assumes every event carries content
    // breaks here.
    expect(DOC_BASIC_STREAM).toContain('event: ping')
    const result = await run(DOC_BASIC_STREAM)
    expect(result.error).toBeNull()
    expect(result.text).toBe('Hello!')
  })

  it('reports usage and the serving model on completion', async () => {
    const result = await run(NARRATIVE_STREAM)
    expect(result.usage).toEqual({
      inputTokens: 1200,
      outputTokens: 42,
      model: 'claude-opus-5',
    })
    expect(result.text).toContain('## What happened')
    expect(result.text).toContain('L23')
  })

  it('sends the request shape we intend', async () => {
    const { request } = await run(DOC_BASIC_STREAM)

    expect(request.url).toContain('/v1/messages')
    expect(request.body.model).toBe('claude-opus-5')
    expect(request.body.stream).toBe(true)
    expect(request.body.fallbacks).toBe('default')

    // The findings payload rides inside the user message. Cited evidence lines
    // are present by design — Claude needs them to say "L23:". Log content that
    // triggered no rule is what must never leave the browser.
    const messages = request.body.messages as { content: string }[]
    expect(messages[0].content).toContain('"tool":"search-log"')
    expect(messages[0].content).toContain('L2: ') // cited evidence, expected
    expect(messages[0].content).not.toContain('SecretService')
    expect(messages[0].content).not.toContain('hunter2')

    expect(request.headers.get('anthropic-beta')).toContain(
      'server-side-fallback-2026-07-01',
    )
    expect(request.headers.get('x-api-key')).toBe('sk-ant-test-key')
  })

  it('routes a refusal to onError, not to an empty success', async () => {
    const result = await run(REFUSAL_STREAM)
    expect(result.error).toContain('declined by safety classifiers')
    expect(result.usage).toBeNull()
  })
})
