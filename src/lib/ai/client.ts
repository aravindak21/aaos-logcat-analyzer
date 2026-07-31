/**
 * Browser-side Claude API client — bring your own key.
 *
 * The key lives in localStorage and travels exactly one hop: this browser to
 * api.anthropic.com. There is no proxy, no server, and no logging in between,
 * which is what makes a public deployment of this tool cost its owner nothing.
 * `dangerouslyAllowBrowser` is the SDK's acknowledgement flag for exactly this
 * architecture; it is appropriate here because the key is the user's own.
 */
import Anthropic from '@anthropic-ai/sdk'
import type { AiPayload } from './payload'
import { MODEL_ID, SYSTEM_PROMPT } from './prompt'

export interface NarrativeUsage {
  inputTokens: number
  outputTokens: number
  /** The model that actually answered (a safety fallback may substitute). */
  model: string
}

export interface NarrativeCallbacks {
  onText(delta: string): void
  onDone(usage: NarrativeUsage): void
  onError(message: string): void
}

/**
 * Stream the narrative. Returns an abort function.
 *
 * Uses claude-opus-5 with its default adaptive thinking, and opts into
 * Anthropic's server-side refusal fallbacks: security-flavoured content (and
 * crash logs are exactly that) can occasionally trip safety classifiers, and
 * the fallback re-serves the request on another model instead of failing.
 */
export function streamNarrative(
  apiKey: string,
  payload: AiPayload,
  callbacks: NarrativeCallbacks,
  /** Test seam: lets the SSE handling be exercised against a canned response. */
  options: { fetch?: typeof globalThis.fetch } = {},
): () => void {
  const client = new Anthropic({
    apiKey,
    dangerouslyAllowBrowser: true,
    fetch: options.fetch,
  })

  const stream = client.beta.messages.stream({
    model: MODEL_ID,
    max_tokens: 32000,
    betas: ['server-side-fallback-2026-07-01'],
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content:
          'Analyzer output follows. Write the narrative.\n\n```json\n' +
          JSON.stringify(payload) +
          '\n```',
      },
    ],
    // SDK typings may lag the scalar fallbacks form; the wire accepts it.
    ...({ fallbacks: 'default' } as Record<string, unknown>),
  })

  stream.on('text', (delta) => callbacks.onText(delta))

  stream
    .finalMessage()
    .then((message) => {
      if (message.stop_reason === 'refusal') {
        callbacks.onError(
          'The request was declined by safety classifiers (crash logs can occasionally trip them) and no fallback model could serve it. The deterministic findings above are unaffected.',
        )
        return
      }
      callbacks.onDone({
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
        model: message.model,
      })
    })
    .catch((error: unknown) => {
      if (error instanceof Anthropic.APIUserAbortError) return
      if (error instanceof Anthropic.AuthenticationError) {
        callbacks.onError('That API key was rejected. Check it and try again.')
      } else if (error instanceof Anthropic.RateLimitError) {
        callbacks.onError('Rate limited by the API — wait a moment and retry.')
      } else if (error instanceof Anthropic.APIConnectionError) {
        callbacks.onError('Could not reach api.anthropic.com. Check your connection.')
      } else if (error instanceof Anthropic.APIError) {
        callbacks.onError(`API error ${error.status ?? ''}: ${error.message}`)
      } else {
        callbacks.onError(error instanceof Error ? error.message : String(error))
      }
    })

  return () => stream.abort()
}
