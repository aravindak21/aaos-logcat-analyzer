/**
 * The rule registry.
 *
 * Adding a signature means writing it in the relevant pack and it appears here
 * automatically. Order does not matter — every rule sees every entry, and
 * ranking happens later.
 */
import { aaosRules } from './aaos'
import { anrRules } from './anr'
import { binderRules } from './binder'
import { bootRules } from './boot'
import { crashRules } from './crash'
import { memoryRules } from './memory'
import { selinuxRules } from './selinux'
import { watchdogRules } from './watchdog'
import type { Rule } from './types'

export const ALL_RULES: Rule[] = [
  ...crashRules,
  ...anrRules,
  ...binderRules,
  ...watchdogRules,
  ...memoryRules,
  ...bootRules,
  ...selinuxRules,
  ...aaosRules,
]

export { aaosRules, anrRules, binderRules, bootRules, crashRules, memoryRules, selinuxRules, watchdogRules }
