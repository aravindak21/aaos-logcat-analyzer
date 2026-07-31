/**
 * Sample Anthropic streaming responses, copied verbatim from the official docs:
 * https://platform.claude.com/docs/en/build-with-claude/streaming.md
 *   § Full HTTP stream response → Basic streaming request → Response
 *
 * Kept as raw SSE text rather than reconstructed objects so the tests exercise
 * the SDK's actual parser against the documented wire format — including the
 * `ping` events the docs interleave, which a hand-written fixture omits and
 * which a naive event handler would choke on.
 */

/** The documented basic text response, verbatim. */
export const DOC_BASIC_STREAM = `event: message_start
data: {"type": "message_start", "message": {"id": "msg_1nZdL29xx5MUA1yADyHTEsnR8uuvGzszyY", "type": "message", "role": "assistant", "content": [], "model": "claude-opus-5", "stop_reason": null, "stop_sequence": null, "usage": {"input_tokens": 25, "output_tokens": 1}}}

event: content_block_start
data: {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}

event: ping
data: {"type": "ping"}

event: content_block_delta
data: {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Hello"}}

event: content_block_delta
data: {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "!"}}

event: content_block_stop
data: {"type": "content_block_stop", "index": 0}

event: message_delta
data: {"type": "message_delta", "delta": {"stop_reason": "end_turn", "stop_sequence":null}, "usage": {"output_tokens": 15}}

event: message_stop
data: {"type": "message_stop"}

`

/**
 * The documented shape with a Markdown-structured narrative in the deltas,
 * to exercise our renderer's header/bullet handling. Event envelopes are
 * identical to DOC_BASIC_STREAM; only the delta text differs.
 */
export const NARRATIVE_STREAM = `event: message_start
data: {"type": "message_start", "message": {"id": "msg_1nZdL29xx5MUA1yADyHTEsnR8uuvGzszyY", "type": "message", "role": "assistant", "content": [], "model": "claude-opus-5", "stop_reason": null, "stop_sequence": null, "usage": {"input_tokens": 1200, "output_tokens": 1}}}

event: content_block_start
data: {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}

event: ping
data: {"type": "ping"}

event: content_block_delta
data: {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "## What happened\\n\\nThe vehicle HAL segfaulted at "}}

event: content_block_delta
data: {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "L23, taking CarService with it."}}

event: content_block_stop
data: {"type": "content_block_stop", "index": 0}

event: message_delta
data: {"type": "message_delta", "delta": {"stop_reason": "end_turn", "stop_sequence":null}, "usage": {"output_tokens": 42}}

event: message_stop
data: {"type": "message_stop"}

`

/**
 * A refusal. Same envelope, `stop_reason: "refusal"` on the message_delta —
 * the documented outcome when safety classifiers decline a request
 * (HTTP 200, not an error status).
 */
export const REFUSAL_STREAM = `event: message_start
data: {"type": "message_start", "message": {"id": "msg_1nZdL29xx5MUA1yADyHTEsnR8uuvGzszyY", "type": "message", "role": "assistant", "content": [], "model": "claude-opus-5", "stop_reason": null, "stop_sequence": null, "usage": {"input_tokens": 1200, "output_tokens": 1}}}

event: content_block_start
data: {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}

event: content_block_stop
data: {"type": "content_block_stop", "index": 0}

event: message_delta
data: {"type": "message_delta", "delta": {"stop_reason": "refusal", "stop_sequence":null}, "usage": {"output_tokens": 0}}

event: message_stop
data: {"type": "message_stop"}

`

/** Wrap raw SSE text in the Response shape the SDK expects. */
export function sseResponse(raw: string): Response {
  return new Response(raw, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  })
}
