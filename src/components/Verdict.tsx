import type { AnalysisResult } from '../lib/analyze'
import { redactLine } from '../lib/redact'
import type { Finding, Severity } from '../lib/rules/types'

interface VerdictProps {
  result: AnalysisResult
  redact: boolean
  onSelect(finding: Finding): void
}

const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low']

/**
 * The plain-language answer, before any detail.
 *
 * The whole point of the tool is to save someone reading a log line by line, so
 * opening with a metadata bar — entries, duration, format — makes them do the
 * synthesis themselves. This panel states the three things a person actually
 * came for: how many real problems are in here, which one to open first, and
 * what to do about it. Everything below is supporting evidence.
 */
export function Verdict({ result, redact, onSelect }: VerdictProps) {
  const { findings, parsed } = result

  // Informational markers ("Boot completed") are not problems and must not be
  // counted as such — inflating the number is the fastest way to lose trust.
  const issues = findings.filter((f) => f.severity !== 'info')
  const roots = issues.filter((f) => f.isRoot)
  const downstream = issues.filter((f) => !f.isRoot)
  const primary = roots[0] ?? issues[0]

  const display = (text: string) => (redact ? redactLine(text).text : text)

  const counts = SEVERITY_ORDER.map((severity) => ({
    severity,
    count: issues.filter((f) => f.severity === severity).length,
  })).filter((c) => c.count > 0)

  if (parsed.format === 'unknown') {
    return (
      <section className="panel verdict">
        <div className="verdict-headline">
          <span className="verdict-status warn">Could not read this log</span>
          <p>
            No logcat format was recognised, so no analysis could run. Capture with{' '}
            <code>adb logcat -v threadtime</code> and try again.
          </p>
        </div>
      </section>
    )
  }

  if (issues.length === 0) {
    return (
      <section className="panel verdict">
        <div className="verdict-headline">
          <span className="verdict-status clear">No known problems found</span>
          <p>
            {parsed.stats.parsedEntries.toLocaleString()} entries checked against every
            rule, and none matched. That is a good sign — but it also means the failure
            you are chasing may not be in this capture. Widen it with{' '}
            <code>adb logcat -b all</code>.
          </p>
        </div>
      </section>
    )
  }

  return (
    <section className="panel verdict">
      <div className="verdict-headline">
        <div>
          <span className="verdict-status">
            {issues.length} {issues.length === 1 ? 'problem' : 'problems'} found
          </span>
          <span className="verdict-sub">
            {' '}
            in {parsed.stats.parsedEntries.toLocaleString()} log entries
          </span>
        </div>
        <div className="verdict-counts">
          {counts.map(({ severity, count }) => (
            <span key={severity} className={`tag sev-${severity}`}>
              {count} {severity}
            </span>
          ))}
        </div>
      </div>

      <div className="verdict-body">
        <div className="verdict-lead">
          <h3>Start here</h3>
          <button className="verdict-primary" onClick={() => onSelect(primary)}>
            <span className="verdict-primary-title">{primary.title}</span>
            <span className="verdict-primary-summary">{display(primary.summary)}</span>
          </button>

          <h3>How to approach it</h3>
          <ol className="verdict-steps">
            {primary.nextSteps.slice(0, 3).map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ol>
        </div>

        <div className="verdict-aside">
          {roots.length > 1 && (
            <>
              <h3>
                {roots.length - 1} other{' '}
                {roots.length - 1 === 1 ? 'problem' : 'problems'} to fix
              </h3>
              <p className="verdict-note">
                Nothing in this log explains {roots.length - 1 === 1 ? 'it' : 'them'}, so
                {roots.length - 1 === 1 ? ' it is' : ' they are'} independent of the one
                above and{roots.length - 1 === 1 ? ' needs' : ' need'} fixing separately.
              </p>
              <ul className="verdict-list">
                {roots.slice(1, 5).map((finding) => (
                  <li key={finding.id}>
                    <button onClick={() => onSelect(finding)}>
                      <span className={`sev-dot sev-${finding.severity}`} />
                      {finding.title}
                      {finding.process && <em> — {finding.process}</em>}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}

          {downstream.length > 0 && (
            <>
              <h3>{downstream.length} downstream, safe to skip</h3>
              <p className="verdict-note">
                {downstream.length === 1 ? 'This one is' : 'These are'} explained by the
                problems above — consequences, not causes. Expect{' '}
                {downstream.length === 1 ? 'it' : 'them'} to disappear once the causes are
                fixed, and do not debug {downstream.length === 1 ? 'it' : 'them'} directly.
              </p>
            </>
          )}
        </div>
      </div>
    </section>
  )
}
