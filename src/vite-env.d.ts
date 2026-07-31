/// <reference types="vite/client" />

/**
 * The shell's ANTHROPIC_API_KEY, substituted at build time by vite.config.ts.
 * Populated only when running `vite dev`; always `''` in a production build,
 * so a deployed bundle never carries a key.
 */
declare const __DEV_API_KEY__: string
