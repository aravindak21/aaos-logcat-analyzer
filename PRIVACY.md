# Privacy and confidentiality

Automotive logs are sensitive twice over. They carry **personal data** (VINs, GPS fixes,
paired phone identifiers) and **commercially confidential data** (internal package names,
supplier libraries, unreleased feature flags, build fingerprints). A tool that asks you
to upload one is a tool most engineers can't use at work.

This document states exactly where your data goes, and — as importantly — where the
protections stop.

---

## 1. The architectural guarantee

**There is no server.**

This is not a policy claim ("we don't store your logs"), which requires trusting the
operator. It is a structural fact: the application is a static bundle of HTML, CSS, and
JavaScript. There is no backend, no database, no logging endpoint, and no operator who
*could* see your data.

Your log is read by `FileReader` in your own browser, parsed in a Web Worker, and held in
memory. Closing the tab destroys it.

**Verify it yourself in 30 seconds:**

1. Open DevTools → Network, tick "Preserve log"
2. Drop in a log file
3. Observe: zero requests

The complete list of network requests this application can make:

| Request | When | Contains your log? |
|---|---|---|
| Page assets (HTML/JS/CSS) | On load, from whoever hosts it | No |
| `/samples/*.log` | Only if you click a bundled sample | No — it's sending *you* a sample |
| `api.anthropic.com` | Only if you enable the AI layer and click Generate | No — see §3 |

There are no analytics, no error reporting, no telemetry, no fonts or scripts from a CDN.
The documentation links on findings are ordinary `<a href>` links — inert until clicked.

**This tier covers everything, including commercial confidentiality**, because nothing is
transmitted at all. Internal package names and supplier paths are as safe as VINs, for
the same reason: they never move.

For maximum assurance, `npm run build` produces static files you can host on an internal
server or open from disk — no internet required after load.

---

## 2. Redaction — for the paths where data *does* leave

Data leaves the browser in exactly three ways, all initiated by you: **exporting** a
report, **screenshotting** the screen, and the **optional AI layer**. Redaction exists for
those paths.

Masked by default:

| Type | Example | Notes |
|---|---|---|
| VIN | `1HGBH41JXMN109186` | 17 chars, VIN alphabet, must mix letters and digits |
| GPS coordinates | `lat=12.976543`, `(12.97654, 77.59123)` | Keyed and bare-pair forms |
| IMEI / IMSI / ICCID | `imei=490154203237518` | Keyword-anchored |
| MAC / Bluetooth | `A4:C1:38:9F:2B:01` | |
| Email | `driver@example.com` | |
| Phone | `+41 79 123 4567` | |
| Android ID / SSAID | `android_id=9774d56d682e549c` | |
| Wi-Fi SSID | `ssid="HomeNetwork"` | |

Design choices worth knowing:

- **On by default.** Revealing is a deliberate click, not the other way round.
- **Deliberately over-eager.** Masking a build hash that looked like an Android ID is an
  annoyance. Leaking a VIN into a public bug tracker is not. The patterns are tuned to
  prefer the first mistake.
- **Exports are always redacted**, whatever the on-screen toggle says. The exported file
  is the artifact most likely to be pasted into a shared ticket.

---

## 3. The AI layer — read this before enabling it

Off by default. The entire analysis works without it.

If you enable it, here is precisely what happens:

**What is sent:** the findings the rules already extracted — title, severity, process
name, summary, causal links — plus up to six **redacted** log lines per finding as
evidence, so Claude can cite them. Plus counts (entries, error lines, duration).

**What is not sent:** the log. Any line that matched no rule never leaves your browser.
This boundary is a single module (`src/lib/ai/payload.ts`) with tests that plant a secret
in an unmatched line and assert it never appears in the payload.

**You can see it first.** Before anything is transmitted, the panel shows a
*"Exactly what will be sent"* preview containing the literal JSON. Read it, then decide.

**Your key** is stored in your browser's localStorage and sent only to `api.anthropic.com`.
There is no proxy in between. Requests are subject to
[Anthropic's API terms](https://www.anthropic.com/legal/commercial-terms) — by default,
API inputs are not used to train models.

### ⚠️ The limitation that matters most for automotive

**Redaction targets personal and vehicle identifiers. It does not target commercial
confidentiality.**

The following are *not* masked, and if you enable the AI layer they can travel with the
evidence lines:

- Internal package names — `com.oem.project_falcon.hmi` may name an unreleased program
- Vendor paths — `/vendor/oem/<supplier>/lib*.so` may reveal a supplier relationship
- Build fingerprints — target hardware, platform version, build variant
- Class and method names in stack traces — internal architecture
- Custom vendor property IDs (`0x7…`) — may correspond to unannounced features

This is not an oversight that can be regexed away: those strings are *exactly* the
information that makes a finding actionable. A finding that hides which library crashed
is not a finding.

**The right control is therefore the architectural one, not the regex one:** if your
organization's policy prohibits sending build internals to a third party, **leave the AI
layer off.** It is off by default, everything else works fully without it, and there is
nothing to configure — just don't enter a key.

If you want the narrative anyway, use the preview to check the specific payload against
your own policy before each run.

---

## 4. What is stored on your machine

| Item | Where | Cleared by |
|---|---|---|
| Your Anthropic API key, if entered | `localStorage` | The "Forget key" button, or clearing site data |
| Your log | Memory only | Closing the tab |

Nothing else. No cookies, no IndexedDB, no service worker cache.

---

## 5. Summary

| Concern | Protection | Strength |
|---|---|---|
| Log leaving your machine | No server exists | **Architectural** — verifiable, not a promise |
| Personal data in exports/screenshots | Redaction, on by default | Good, pattern-based |
| Commercial data in exports/screenshots | Redaction does not target this | **Review before sharing** |
| Anything at all reaching a third party | AI layer off by default | **Your choice, per run** |
| Commercial data via the AI layer | Not masked | **Leave the AI layer off** if policy requires |

The honest one-line version: *the analysis is completely private by construction; the
optional AI narrative is the only thing that transmits anything, it shows you what it
would send before it sends it, and you should leave it off if your build internals can't
go to a third party.*
