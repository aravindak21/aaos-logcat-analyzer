/**
 * Report export.
 *
 * The output is meant to be pasted straight into a bug tracker, so it is
 * redacted unconditionally — an export is the moment a log stops being local.
 */
import type { AnalysisResult } from './analyze'
import { redactText } from './redact'
import { CATEGORY_LABEL } from './rules/types'
import type { Finding } from './rules/types'

function formatTime(ts: number | null): string {
  if (ts === null) return '—'
  const d = new Date(ts)
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes(),
  )}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

function findingSection(finding: Finding, byId: Map<string, Finding>): string {
  const lines: string[] = []
  const roleTag = finding.isRoot ? ' **[ROOT CAUSE]**' : ''

  lines.push(`### ${finding.title}${roleTag}`)
  lines.push('')
  lines.push(
    `- **Severity:** ${finding.severity} · **Category:** ${CATEGORY_LABEL[finding.category]} · **Confidence:** ${Math.round(finding.confidence * 100)}%`,
  )
  lines.push(`- **First seen:** ${formatTime(finding.ts)} · **Occurrences:** ${finding.occurrences}`)
  if (finding.process) lines.push(`- **Process:** ${finding.process}`)
  lines.push('')
  lines.push(redactText(finding.summary))
  lines.push('')
  lines.push(`**What this means.** ${finding.explanation}`)
  lines.push('')

  if (finding.causes && finding.causes.length > 0) {
    const names = finding.causes
      .map((id) => byId.get(id)?.title)
      .filter(Boolean)
      .join(', ')
    lines.push(`**Likely caused by:** ${names}`)
    lines.push('')
  }

  if (finding.nextSteps.length > 0) {
    lines.push('**Next steps.**')
    for (const step of finding.nextSteps) lines.push(`1. ${step}`)
    lines.push('')
  }

  if (finding.evidence.length > 0) {
    lines.push('<details><summary>Evidence</summary>')
    lines.push('')
    lines.push('```')
    for (const e of finding.evidence) lines.push(redactText(e.raw))
    lines.push('```')
    lines.push('')
    lines.push('</details>')
    lines.push('')
  }

  if (finding.docsUrl) {
    lines.push(`[Reference](${finding.docsUrl})`)
    lines.push('')
  }

  return lines.join('\n')
}

/** Render the analysis as a Markdown report. */
export function toMarkdown(result: AnalysisResult, sourceName: string): string {
  const { parsed, findings } = result
  const byId = new Map(findings.map((f) => [f.id, f]))
  // Same accounting as the on-screen verdict: informational markers are not
  // problems, and a report that inflates the count is not trustworthy.
  const issues = findings.filter((f) => f.severity !== 'info')
  const roots = issues.filter((f) => f.isRoot)
  const downstream = issues.filter((f) => !f.isRoot)
  const primary = roots[0] ?? issues[0]

  const lines: string[] = []
  lines.push(`# Log analysis — ${sourceName}`)
  lines.push('')

  // Lead with the verdict. A report that opens with metadata makes the reader
  // do the synthesis the tool was supposed to do for them.
  if (issues.length === 0) {
    lines.push(
      `**No known problems found** in ${parsed.stats.parsedEntries.toLocaleString()} entries. ` +
        'Every rule was checked and none matched, so the failure you are chasing may not be in this capture.',
    )
  } else {
    lines.push(
      `**${issues.length} ${issues.length === 1 ? 'problem' : 'problems'} found** in ` +
        `${parsed.stats.parsedEntries.toLocaleString()} log entries — ` +
        `${roots.length} to fix, ${downstream.length} downstream.`,
    )
    lines.push('')
    lines.push('## Start here')
    lines.push('')
    lines.push(`**${primary.title}** — ${redactText(primary.summary)}`)
    lines.push('')
    lines.push('How to approach it:')
    lines.push('')
    for (const step of primary.nextSteps.slice(0, 3)) lines.push(`1. ${step}`)
    lines.push('')

    if (roots.length > 1) {
      lines.push(
        `### ${roots.length - 1} other ${roots.length - 1 === 1 ? 'problem' : 'problems'} to fix`,
      )
      lines.push('')
      lines.push(
        `Nothing in this log explains ${roots.length - 1 === 1 ? 'it' : 'them'}, so ` +
          `${roots.length - 1 === 1 ? 'it is' : 'they are'} independent of the above.`,
      )
      lines.push('')
      for (const finding of roots.slice(1)) {
        lines.push(`- **${finding.title}** — ${redactText(finding.summary)}`)
      }
      lines.push('')
    }

    if (downstream.length > 0) {
      lines.push(
        `${downstream.length} further ${downstream.length === 1 ? 'finding is' : 'findings are'} ` +
          'downstream of the above — consequences, not causes. They should disappear once the causes are fixed.',
      )
      lines.push('')
    }
  }

  lines.push(
    `Format \`${parsed.format}\` · ${parsed.stats.parsedEntries.toLocaleString()} entries · ` +
      `${parsed.stats.countsByLevel.E + parsed.stats.countsByLevel.F} error lines`,
  )
  if (parsed.stats.firstTs !== null) {
    lines.push('')
    lines.push(
      `Covers ${formatTime(parsed.stats.firstTs)} to ${formatTime(parsed.stats.lastTs)}.`,
    )
  }
  lines.push('')
  lines.push('> Generated by Search Log. Values that looked personal or vehicle-identifying are redacted.')
  lines.push('')

  lines.push('## All findings')
  lines.push('')
  for (const finding of findings) lines.push(findingSection(finding, byId))

  return lines.join('\n')
}

/** Machine-readable export, for anyone who wants to post-process. */
export function toJson(result: AnalysisResult, sourceName: string): string {
  return JSON.stringify(
    {
      source: sourceName,
      generatedAt: new Date().toISOString(),
      format: result.parsed.format,
      stats: result.parsed.stats,
      findings: result.findings.map((f) => ({
        ...f,
        summary: redactText(f.summary),
        evidence: f.evidence.map((e) => ({ ...e, raw: redactText(e.raw) })),
      })),
      edges: result.edges,
    },
    null,
    2,
  )
}

/** Trigger a browser download without touching the network. */
export function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}
