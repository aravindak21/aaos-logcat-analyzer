/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ command }) => ({
  plugins: [react()],
  server: { port: 5176 },

  define: {
    /**
     * Dev convenience: pipe the shell's ANTHROPIC_API_KEY into the app so you
     * don't retype it every reload. `process.env` exists here because this
     * config runs in Node — it does not exist in the browser, which is why the
     * app cannot read it directly.
     *
     * **Hard-gated to `serve`.** Vite `define` performs a build-time text
     * substitution, so on `build` the key would be baked into the public JS
     * bundle in plain text and readable by any visitor via devtools — on a
     * public deployment that is a leaked credential anyone could drain. In a
     * production build this is always the empty string, and the app falls back
     * to asking each visitor for their own key.
     */
    __DEV_API_KEY__: JSON.stringify(
      command === 'serve' ? (process.env.ANTHROPIC_API_KEY ?? '') : '',
    ),
  },

  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
}))
