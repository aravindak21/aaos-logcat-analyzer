# Search Log

A browser-based root-cause analyser for Android and Android Automotive (AAOS) logcat.

Drop in a logcat and it returns a **ranked list of probable root causes** rather than a flat
list of errors — with the exact log lines cited for every claim, and a causal chain linking
symptoms back to the fault that produced them.

**Everything runs in your browser.** There is no server, no upload, and no account. Real
automotive logs contain VINs and GPS fixes, so that is a design constraint, not a nicety.

---

## Why the ranking matters

A log where the Vehicle HAL died contains one HAL death and forty `DeadObjectException`s.
Sorting by severity puts the forty exceptions on top, and an engineer reads the loudest
symptom first. Search Log links findings through a table of directed causal rules — "a HAL
death causes DeadObjectException in its clients within 60 seconds" — then ranks by the graph:
things that *explain* other things outrank things that *are explained*.

On the bundled cascade sample, 16 findings collapse to a single root cause: a segfault in
`libvhal_impl.so`.

## How it works

```
raw text
   ↓  parser/     format detection, line parsing, multi-line stitching, process table
   ↓  rules/      ~30 signatures, each with an explanation and next steps
   ↓  correlate   directed causal links within time windows
   ↓  rank        roots first; explained findings sink
findings
```

**Parser** — auto-detects `threadtime`, `time`, `brief`, `tag` and `long` formats, extracts
logcat sections out of plain-text bugreports, stitches stack traces and tombstones into single
blocks, and reconstructs timestamps (logcat prints no year, so December-to-January rollover is
handled explicitly).

**Rules** — generic Android signatures (ANR, Java and native crashes, binder failures,
watchdog, LMK, boot loops, SELinux) plus an AAOS pack that is the reason this exists:
Vehicle HAL death, CarService restarts, CarPropertyService errors with **VehicleProperty ID
decoding**, CarWatchdog, power-state and Garage Mode transitions, UX restrictions, multi-user
switching, car audio and EVS.

Two rules are statistical rather than signature-based, because the signal is a rate no single
line reports: GC thrash and boot-loop detection.

## Performance

| Input | Parse + analyse | DOM nodes |
|---|---|---|
| 100,005 lines (8.4 MB) | ~400 ms | 51 |

Analysis runs in a Web Worker; the log view is virtualised, so only the visible window is
mounted regardless of log size.

## The AI layer

Optional, off by default, and **bring-your-own-key** — the deployed tool costs its
owner nothing no matter how much traffic it gets.

Claude never sees your log. It receives only the extract in
`src/lib/ai/payload.ts`: the ranked findings, the causal edges, and a bounded sample of
**redacted** evidence lines prefixed with their line numbers so it can cite `L23:`. Log
content that matched no rule never leaves the browser. That boundary is one module and
it has tests.

The key goes browser → `api.anthropic.com` and nowhere else. A "what will be sent"
preview shows the literal JSON before you click.

## Development

```bash
npm install
npm run dev      # http://localhost:5176
npm test         # 79 tests
npm run build
```

To skip retyping your key while developing, export it before starting the dev server:

```bash
ANTHROPIC_API_KEY=sk-ant-... npm run dev
```

`vite.config.ts` reads that (Node has `process.env`; browsers don't) and substitutes it
into the app — **only for `vite dev`**. Vite's `define` is a build-time text
substitution, so doing the same on `vite build` would bake the key into the public JS
bundle where any visitor could read it in devtools. In a production build the value is
always `''`. Verify it yourself:

```bash
ANTHROPIC_API_KEY=sk-ant-canary npm run build && grep -r "sk-ant-canary" dist/ ; echo "exit $? (1 = clean)"
```

Node 20.19+ is preferred. On Node 20.18 the rolldown native binding is skipped by npm's engine
check, which is why `@rolldown/binding-darwin-arm64` is pinned in `optionalDependencies` — it
is skipped automatically on other platforms, including Vercel's Linux builders.

## Sample logs

The three bundled samples are **synthetic** — hand-written to exercise specific rule paths, and
labelled as synthetic everywhere they appear. They are not captures from a real vehicle.

## Status and limitations

- **The findings are AI-free.** Every one traces to a named rule and the lines that
  triggered it, and the whole analysis runs with no key and no network. The AI narrative
  is an optional layer *on top* of that output, never a replacement for it.
- Correlation is a heuristic. Findings say "likely caused by", never "caused by".
- The `PROPERTY_NAMES` table in `src/lib/rules/vehicleProperty.ts` is best-effort and should be
  checked against `VehicleProperty.aidl` for your target AOSP version. Unknown IDs still decode
  structurally from their bitfield, which is always correct.
- Plain-text bugreports only; ZIP extraction is not implemented.
