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
memory. Closing the tab destroys it. **This is true whether you run it locally or use a
hosted copy** — it is a property of the code, not of where the code is served from.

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

### The browser enforces it, too

The hosted build ships a strict `Content-Security-Policy` (see `vercel.json`). The
relevant line is:

```
connect-src 'self' https://api.anthropic.com
```

That means the **browser itself** refuses to let this page send data anywhere except its
own origin and Anthropic — regardless of what the JavaScript tries to do. It closes the
sneaky paths too, not just `fetch`: `navigator.sendBeacon` and image-pixel tracking are
blocked by the same directive.

This matters because it changes the nature of the guarantee. Without it you are trusting
a code review. With it, even a compromised dependency could not exfiltrate your log to a
third-party host — the request never leaves the browser.

Verified against a production build served with the real headers:

| Attempted exfiltration | Result |
|---|---|
| `fetch()` to an arbitrary host | Blocked — `connect-src` violation |
| `navigator.sendBeacon()` | Blocked — `connect-src` violation |
| Image-pixel (`new Image().src = …`) | Blocked |
| `api.anthropic.com` | Reachable (the one permitted destination) |

The policy also sets `frame-ancestors 'none'` (the page cannot be embedded in someone
else's site), `object-src 'none'`, `form-action 'none'`, and a `Permissions-Policy` that
switches off geolocation, camera, microphone, USB, serial and Bluetooth.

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

## 4. What changes when it's hosted (e.g. on Vercel)

A fair question, since "runs locally" and "runs on someone's cloud" sound very different.

**What does not change — the core guarantee.** The log is still read and parsed entirely
in your browser and is still never transmitted. Vercel hosts *static files*; there is no
server-side code, so there is nothing on their side that could receive a log even in
principle. The DevTools check in §1 gives the same answer on the hosted copy as on
localhost: dropping a log produces zero requests.

**What is genuinely new:**

| Change | Detail |
|---|---|
| The host sees connection metadata | Vercel serves the files, so their access logs record your IP address, user agent, and the time you loaded the page — as with any website. They never see your log's **contents**, but they do see that a request happened. |
| Your employer's network sees the visit | If you use a hosted copy from a corporate machine, your IT proxy records that you visited it. The log doesn't leave, but *the visit* is visible — and at some manufacturers that alone is policy-relevant. |
| You now trust the deployment, not just the source | Running from source, you build the bundle yourself. On a hosted copy you are trusting that the deployed JavaScript matches the public repository. |

**What is stronger when hosted:** the CSP in §1 is delivered as an HTTP response header, so
it applies to the hosted build and *not* to the local dev server. The deployed copy is, in
that one respect, more locked down than a dev machine.

**Analytics are deliberately not enabled.** Vercel offers Web Analytics and Speed
Insights; adding either would inject a tracking script and start collecting visitor data.
Neither is installed, and neither should be.

### If your logs are confidential, self-host

The mitigations for all three rows above are the same, and they take about a minute:

```bash
git clone https://github.com/aravindak21/aaos-logcat-analyzer
cd aaos-logcat-analyzer && npm install && npm run build
# serve dist/ from your own machine or an internal server
npx serve dist
```

Now there is no third-party host, no external DNS lookup, no access log anywhere but your
own — and you are running a bundle you built from source you can read. After the page has
loaded, it needs no internet connection at all unless you use the AI layer.

**For work with real vehicle logs, this is the recommended way to use the tool.** The
public deployment exists so people can try it without installing anything.

---

## 5. What is stored on your machine

| Item | Where | Cleared by |
|---|---|---|
| Your Anthropic API key, if entered | `localStorage` | The "Forget key" button, or clearing site data |
| Your log | Memory only | Closing the tab |

Nothing else. No cookies, no IndexedDB, no service worker cache.

---

## 6. Summary

| Concern | Protection | Strength |
|---|---|---|
| Log leaving your machine | No server exists to send it to | **Architectural** — verifiable, not a promise |
| A dependency trying to exfiltrate | CSP `connect-src` allows only Anthropic | **Browser-enforced**, not code-review-based |
| Personal data in exports/screenshots | Redaction, on by default | Good, pattern-based |
| Commercial data in exports/screenshots | Redaction does not target this | **Review before sharing** |
| Anything at all reaching a third party | AI layer off by default | **Your choice, per run** |
| Commercial data via the AI layer | Not masked | **Leave the AI layer off** if policy requires |
| A host seeing that you visited | Inherent to any website | **Self-host** (§4) if this matters |

The honest one-line version: *the analysis is private by construction and the browser
enforces it; the optional AI narrative is the only thing that transmits anything, it
shows you exactly what it would send before it sends it, and if your build internals
can't go to a third party you should leave it off — or self-host and never think about
it again.*
