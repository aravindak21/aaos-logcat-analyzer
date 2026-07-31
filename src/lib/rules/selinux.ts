/**
 * SELinux denials.
 *
 * Ubiquitous during bring-up and almost always the real reason a HAL or service
 * "just doesn't start". Most denials in a running system are benign noise, so
 * this rule stays at medium severity and leans on the correlation layer to
 * raise a denial that is followed by a failure in the same process.
 */
import { patternRule } from './helpers'
import type { Rule } from './types'

const RE_AVC =
  /avc:\s+denied\s+\{\s*(.+?)\s*\}\s+for\s+(?:.*?\s)?(?:comm="([^"]*)"\s+)?.*?scontext=(\S+)\s+tcontext=(\S+)\s+tclass=(\S+)/

const avcDenied = patternRule({
  id: 'selinux-denial',
  title: 'SELinux denial',
  severity: 'medium',
  category: 'security',
  confidence: 0.9,
  pattern: RE_AVC,
  // One finding per (source domain, target type, class, permission set) — the
  // same denial repeats constantly and only the distinct tuples are interesting.
  groupKey: (m) => `${m[3]}|${m[4]}|${m[5]}|${m[1]}`,
  summary: (m) =>
    `${m[3].split(':')[2] ?? m[3]} was denied ${m[1]} on ${m[5]} ${m[4].split(':')[2] ?? m[4]}` +
    (m[2] ? ` (comm="${m[2]}")` : ''),
  explanation:
    'The kernel blocked an operation that the process’s SELinux domain is not ' +
    'allowed to perform. During bring-up this is the single most common reason a ' +
    'vendor HAL fails to start, register with hwservicemanager, or open a device ' +
    'node — and the resulting Android-side error rarely mentions SELinux at all.',
  nextSteps: [
    'Reproduce with `adb shell dmesg | grep avc` to catch denials that never reached logcat.',
    'Generate a candidate policy with `audit2allow -p policy < denials.txt`, then review it rather than pasting it in — audit2allow will happily suggest an unsafe rule.',
    'Add the allow rule to the correct vendor .te file; never widen an AOSP core domain.',
    'Check whether this denial immediately precedes a service failing to start — that is the pairing that matters.',
  ],
  docsUrl: 'https://source.android.com/docs/security/features/selinux/validate',
})

export const selinuxRules: Rule[] = [avcDenied]
