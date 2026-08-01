# Search Log

**Paste an Android logcat. Get back what actually broke, and what to do about it.**

**→ [Try it: aaos-logcat-analyzer.vercel.app](https://aaos-logcat-analyzer.vercel.app)** —
three sample logs are built in, so you can see it work without supplying your own.

Debugging Android Automotive means reading logs. A single boot can produce 200,000 lines,
and when something fails you get a wall of red — dozens of errors, most of which are
*consequences* of one real problem. Finding that one problem is a slow, manual scroll.

Search Log does that reading for you. Drop in a log and it answers three questions:

1. **How many real problems are in here?**
2. **Which one should I look at first, and why?**
3. **What do I actually do about it?**

It runs entirely in your browser. Your log is never uploaded anywhere.

---

## What it looks like

Given a log where the vehicle HAL crashed, it opens with a verdict rather than statistics:

> **14 problems found** in 50 log entries — 4 to fix, 10 downstream.
>
> **Start here** — Native crash (tombstone)
> `android.hardware.automotive.vehicle@2.0-service` died from SIGSEGV in
> `libvhal_impl.so (VehiclePropertyStore::readValue(int)+72)` — abort message:
> *"null vehicle property store"*
>
> **How to approach it**
> 1. Pull the matching tombstone: `adb pull /data/tombstones/`
> 2. Symbolize the backtrace — frame #00 is in `libvhal_impl.so`
> 3. The abort message names the failed check — grep the vendor source for it
>
> **10 downstream, safe to skip** — these are explained by the problems above.
> Expect them to disappear once the causes are fixed; don't debug them directly.

That last line is most of the value. Telling an engineer which 10 of 14 errors *not* to
chase saves more time than finding the first one.

---

## How it works

Three stages, in order.

### 1. Read the log

Android prints logs in several different formats depending on the command used
(`adb logcat -v threadtime`, `-v brief`, `-v long`, …). Search Log detects which one it's
looking at and parses accordingly. It also:

- Stitches multi-line stack traces back into one block instead of loose lines.
- Figures out which process each PID belongs to, so findings say
  `com.android.car` instead of `pid 2456`.
- Reconstructs timestamps. Logcat prints the month and day but **not the year**, so a log
  captured on 31 December and read on 1 January needs care to not appear eleven months
  out of order.

### 2. Find the problems

About 30 rules look for known failure signatures. Each rule knows what its signature
means and what an engineer should do next.

Standard Android: app crashes, ANRs ("Application Not Responding"), native crashes,
out-of-memory, binder/IPC failures, watchdog kills, SELinux denials, boot loops.

**Android Automotive specifically** — this is the part that makes it more than a generic
log viewer: vehicle HAL (hardware abstraction layer) deaths, CarService restarts,
CarWatchdog health-check failures, vehicle property errors, power-state and Garage Mode
transitions, driver-distraction (UX restriction) changes, and multi-user switching
failures.

Every finding cites the exact log lines that triggered it. Nothing is asserted without
evidence you can click through to.

### 3. Work out what caused what

This is the part that turns a list into an answer.

Errors in a log are rarely independent. If the vehicle HAL dies, CarService loses its
connection and crashes, apps talking to CarService then fail, and the watchdog kills
something for being unresponsive. That's **one** bug producing four errors.

Search Log links findings using timing and process relationships — "a binder timeout in
this process, then an ANR in the same process 8 seconds later" — and then ranks them.
Anything with a cause is a symptom. Anything with no cause but with effects is a **root
cause**, and gets shown first.

Because this is a judgement call and not a certainty, findings say *"likely caused by"*,
never *"caused by"*, and the tool shows you the reasoning so you can disagree with it.

---

## The optional AI layer

Everything above is plain code — pattern rules and timing logic. It works with no API
key, no account, and no internet connection. **That was deliberate:** the analysis has to
be explainable and reproducible, and an answer you can't trace back to a log line is not
useful in engineering.

On top of that, you can optionally have Claude write a narrative: a causal story of the
failure, an honest assessment of which of the tool's causal links are well-supported vs.
shaky, and one merged action plan.

Two things about it:

- **Claude never sees your log.** It receives only the findings the rules already
  extracted — plus a redacted sample of the specific lines that triggered them, so it can
  cite them. Log content that matched no rule never leaves your browser.
- **You bring your own API key.** It's stored in your browser and goes only to Anthropic.
  Nothing is sent until you click, and a preview shows the exact data first.

---

## Privacy

Automotive logs are sensitive: they contain vehicle identifiers, GPS fixes, and — just as
importantly for a manufacturer — internal package names, supplier libraries, and
unreleased feature flags.

**There is no server.** Not "we don't store your data" — there is no backend to store it
in. The log is read by JavaScript in your own browser and never transmitted. This holds
whether you run it locally or open a hosted copy: it's a property of the code, not of
where the code is served from. Verify it yourself — open DevTools → Network, drop in a
log, and watch that no request is made.

**The browser enforces it.** The deployed build ships a Content-Security-Policy whose
`connect-src` permits exactly two destinations: its own origin, and `api.anthropic.com`
if you turn on the AI layer. Any attempt to send data anywhere else — including via
`sendBeacon` or a tracking pixel — is blocked by the browser, not merely absent from the
code. There are no analytics or telemetry of any kind.

For the three places data *can* leave — exporting a report, screenshotting, or using the
optional AI layer — a redaction pass masks VINs, GPS coordinates, IMEIs, MAC addresses,
emails, and phone numbers. It's on by default; revealing is a deliberate click.

See [PRIVACY.md](PRIVACY.md) for the full picture: what redaction does *not* cover, what
changes when the tool is hosted rather than run locally, and when you should self-host or
leave the AI layer switched off.

---

## Running it

There are two ways, and which you should pick depends on your logs.

**Try it online** — nothing to install. Your log is still parsed entirely in your own
browser; a hosted copy serves the same static files a local one does, so the log is never
transmitted either way. Good for demos, sample logs, and anything not confidential.

**Run it yourself** — recommended for real vehicle logs. No third-party host is involved
at all:

```bash
npm install
npm run build    # static files in dist/
npx serve dist   # or host dist/ on an internal server
```

Once the page has loaded it needs no internet connection unless you use the AI layer.

For development:

```bash
npm run dev      # http://localhost:5176
npm test         # 79 tests
```

No database, no environment variables, no services.

Optional, for development only — prefill your API key instead of retyping it:

```bash
ANTHROPIC_API_KEY=sk-ant-... npm run dev
```

This works only for the dev server. Production builds never embed the key (they'd
otherwise ship it in the public JavaScript where any visitor could read it). Verify:

```bash
ANTHROPIC_API_KEY=sk-ant-canary npm run build && grep -r "sk-ant-canary" dist/
# exit code 1 = clean
```

---

## Tech

React + TypeScript, built with Vite. Analysis runs in a Web Worker so a large log doesn't
freeze the page; the log viewer is virtualized so 200,000 lines scroll smoothly. 79 tests
cover the parser, each rule, the causal linking, and the boundary of what the AI layer is
allowed to see.

```
src/lib/parser/    reading logcat into structured entries
src/lib/rules/     ~30 failure signatures, incl. the Android Automotive set
src/lib/analyze/   causal linking and ranking
src/lib/ai/        optional narrative layer (and its data boundary)
src/components/    UI
```

## Sample logs

Three bundled samples let you try it without your own log: a vehicle HAL death cascade, a
memory-pressure ANR, and a bring-up boot loop caused by an SELinux denial.

**These are synthetic** — hand-written to exercise specific rules, and labelled as such in
the UI. They are not captures from a real vehicle.

## Known limitations

- The findings are pattern rules, not magic. An unusual failure with no matching
  signature will not be found.
- Causal linking is a timing heuristic. It can connect two things that merely happened
  close together. The tool shows its reasoning so you can overrule it.
- The vehicle property name table is best-effort and should be checked against
  `VehicleProperty.aidl` for your AOSP version.
- Text logs only. Bugreport ZIPs must be extracted first.
