import { describe, expect, it } from 'vitest'
import { analyze } from '../src/lib/analyze'
import { buildAiPayload } from '../src/lib/ai/payload'
import { streamNarrative } from '../src/lib/ai/client'

/**
 * The AI client against a canned Anthropic SSE response.
 *
 * What this proves: our request construction is accepted by the SDK, text
 * deltas reach onText in order, completion reaches onDone with usage, and a
 * refusal stop reason routes to onError instead of being rendered as an empty
 * success. What it deliberately does NOT prove: that Anthropic's live API
 * accepts the request — that needs a real key (the live 401 test in the
 * browser covers transport; a real generation is the one manual step left).
 */

const NOW = new Date(2026, 6, 31, 12, 0, 0)
const LOG = [
  '06-11 08:39:12.345  100  100 E AndroidRuntime: FATAL EXCEPTION: main',
  '06-11 08:39:12.345  100  100 E AndroidRuntime: Process: com.example, PID: 100',
  '06-11 08:39:12.345  100  100 E AndroidRuntime: java.lang.IllegalStateException: boom',
].join('\n')

function sseResponse(events: [string, object][]): Response {
  const body = events
    .map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    .join('')
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  })
}

function successEvents(stopReason: string): [string, object][] {
  return [
    ['message_start', {
      type: 'message_start',
      message: {
        id: 'msg_test', type: 'message', role: 'assistant',
        model: 'claude-opus-5', content: [],
        stop_reason: null, stop_sequence: null,
        usage: { input_tokens: 1200, output_tokens: 1 },
      },
    }],
    ['content_block_start', {
      type: 'content_block_start', index: 0,
      content_block: { type: 'text', text: '' },
    }],
    ['content_block_delta', {
      type: 'content_block_delta', index: 0,
      delta: { type: 'text_delta', text: '## What happened\n\nThe HAL ' },
    }],
    ['content_block_delta', {
      type: 'content_block_delta', index: 0,
      delta: { type: 'text_delta', text: 'died first.' },
    }],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    ['message_delta', {
      type: 'message_delta',
      delta: { stop_reason: stopReason, stop_sequence: null },
      usage: { output_tokens: 42 },
    }],
    ['message_stop', { type: 'message_stop' }],
  ]
}

function run(stopReason: string) {
  const payload = buildAiPayload(analyze(LOG, { now: NOW }))
  const captured: { url: string; body: Record<string, unknown>; headers: Headers }[] = []

  return new Promise<{
    text: string
    usage: { inputTokens: number; outputTokens: number; model: string } | null
    error: string | null
    request: (typeof captured)[0]
  }>((resolve, reject) => {
    let text = ''
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      captured.push({
        url: String(input),
        body: JSON.parse(String(init?.body)),
        headers: new Headers(init?.headers),
      })
      return sseResponse(successEvents(stopReason))
    }

    streamNarrative('sk-ant-test-key', payload, {
      onText: (delta) => { text += delta },
      onDone: (usage) => resolve({ text, usage, error: null, request: captured[0] }),
      onError: (error) => resolve({ text, usage: null, error, request: captured[0] }),
    }, { fetch: mockFetch })

    setTimeout(() => reject(new Error('stream never settled')), 5000)
  })
}

describe('AI client stream handling', () => {
  it('accumulates deltas in order and completes with usage', async () => {
    const result = await run('end_turn')
    expect(result.error).toBeNull()
    expect(result.text).toBe('## What happened\n\nThe HAL died first.')
    expect(result.usage).toEqual({
      inputTokens: 1200,
      outputTokens: 42,
      model: 'claude-opus-5',
    })
  })

  it('sends the documented request shape', async () => {
    const { request } = await run('end_turn')

    expect(request.url).toContain('/v1/messages')
    expect(request.body.model).toBe('claude-opus-5')
    expect(request.body.stream).toBe(true)
    expect(request.body.fallbacks).toBe('default')
    // The payload rides inside the user message; the raw log never does.
    const messages = request.body.messages as { content: string }[]
    expect(messages[0].content).toContain('"tool":"search-log"')

    // Beta header for server-side fallbacks + browser access acknowledgement.
    expect(request.headers.get('anthropic-beta')).toContain(
      'server-side-fallback-2026-07-01',
    )
    expect(request.headers.get('x-api-key')).toBe('sk-ant-test-key')
  })

  it('routes a refusal to onError, not to an empty success', async () => {
    const result = await run('refusal')
    expect(result.error).toContain('declined by safety classifiers')
    expect(result.usage).toBeNull()
  })
})
