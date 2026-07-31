/**
 * Bundled demo logs.
 *
 * These are synthetic — written by hand to exercise specific rule paths. They
 * are labelled as synthetic everywhere they appear in the UI, because a tool
 * that claims to find real problems should not be vague about whether its own
 * demo data is real.
 */
export interface Sample {
  id: string
  label: string
  description: string
  path: string
}

export const SAMPLES: Sample[] = [
  {
    id: 'vhal-cascade',
    label: 'Vehicle HAL death cascade',
    description:
      'A vendor HAL segfaults and takes CarService with it. Twelve findings, one root cause — the case this tool exists for.',
    path: `${import.meta.env.BASE_URL}samples/vhal-death-cascade.log`,
  },
  {
    id: 'anr-memory',
    label: 'Memory pressure into an ANR',
    description:
      'GC thrash builds for a minute, the heap gives out, and the app stops responding. The ANR is the symptom.',
    path: `${import.meta.env.BASE_URL}samples/memory-pressure-anr.log`,
  },
  {
    id: 'boot-loop',
    label: 'Bring-up boot loop',
    description:
      'An SELinux denial blocks a HAL from starting, init gives up, and the board never finishes booting.',
    path: `${import.meta.env.BASE_URL}samples/boot-loop-selinux.log`,
  },
]
