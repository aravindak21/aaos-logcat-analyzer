/// <reference lib="webworker" />
/**
 * Analysis runs off the main thread.
 *
 * Parsing a 100k-line log takes long enough to drop frames, and the whole point
 * of the tool is that it handles logs that are genuinely large. Doing this in a
 * worker keeps the page responsive while it works.
 */
import { analyze } from '../lib/analyze'
import type { AnalysisResult } from '../lib/analyze'

export interface AnalyzeRequest {
  text: string
}

export type AnalyzeResponse =
  | { ok: true; result: AnalysisResult }
  | { ok: false; error: string }

const ctx = self as unknown as DedicatedWorkerGlobalScope

ctx.onmessage = (event: MessageEvent<AnalyzeRequest>) => {
  try {
    const result = analyze(event.data.text)
    ctx.postMessage({ ok: true, result } satisfies AnalyzeResponse)
  } catch (error) {
    ctx.postMessage({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    } satisfies AnalyzeResponse)
  }
}
