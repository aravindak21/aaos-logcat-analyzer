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

## Development

```bash
npm install
npm run dev      # http://localhost:5176
npm test         # 59 tests
npm run build
```

Node 20.19+ is preferred. On Node 20.18 the rolldown native binding is skipped by npm's engine
check, which is why `@rolldown/binding-darwin-arm64` is pinned in `optionalDependencies` — it
is skipped automatically on other platforms, including Vercel's Linux builders.

## Sample logs

The three bundled samples are **synthetic** — hand-written to exercise specific rule paths, and
labelled as synthetic everywhere they appear. They are not captures from a real vehicle.

## Status and limitations

- **No AI in the loop.** Every finding traces to a named rule and the lines that triggered it.
  An AI narrative layer is planned as a later addition on top of the extracted clusters.
- Correlation is a heuristic. Findings say "likely caused by", never "caused by".
- The `PROPERTY_NAMES` table in `src/lib/rules/vehicleProperty.ts` is best-effort and should be
  checked against `VehicleProperty.aidl` for your target AOSP version. Unknown IDs still decode
  structurally from their bitfield, which is always correct.
- Plain-text bugreports only; ZIP extraction is not implemented.
