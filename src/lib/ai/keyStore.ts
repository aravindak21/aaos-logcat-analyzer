/**
 * API-key persistence, split from the client so the UI can import it without
 * pulling the Anthropic SDK into the initial bundle — the SDK loads lazily,
 * only when the user actually asks for a narrative.
 */
const STORAGE_KEY = 'search-log:anthropic-key'

export function loadApiKey(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

export function saveApiKey(key: string): void {
  try {
    if (key) localStorage.setItem(STORAGE_KEY, key)
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Private-mode storage failures just mean the key won't persist.
  }
}
