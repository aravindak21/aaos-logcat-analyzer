/**
 * API-key resolution, split from the client so the UI can import it without
 * pulling the Anthropic SDK into the initial bundle.
 *
 * Two sources, in priority order:
 *   1. localStorage — what the visitor typed into the panel.
 *   2. `__DEV_API_KEY__` — the shell's ANTHROPIC_API_KEY, substituted by
 *      vite.config.ts *only* when running the dev server.
 *
 * Source 2 is empty in every production build (see the comment in
 * vite.config.ts): Vite's `define` is a build-time text substitution, so a key
 * embedded during `vite build` would ship inside the public JS bundle where any
 * visitor could read it. Deployed, the tool is bring-your-own-key by design.
 */
const STORAGE_KEY = 'search-log:anthropic-key'

/** The dev-server key, if one was exported when the server started. */
export function devApiKey(): string {
  return typeof __DEV_API_KEY__ === 'string' ? __DEV_API_KEY__ : ''
}

export function loadApiKey(): string {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored) return stored
  } catch {
    // Private-mode storage failures fall through to the dev key.
  }
  return devApiKey()
}

export function saveApiKey(key: string): void {
  try {
    // Don't persist a key that came from the environment — it is already
    // available on every dev reload, and writing it to storage would leave it
    // behind after the env var is gone.
    if (key && key !== devApiKey()) localStorage.setItem(STORAGE_KEY, key)
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Private-mode storage failures just mean the key won't persist.
  }
}
