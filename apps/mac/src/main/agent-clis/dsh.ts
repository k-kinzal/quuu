import type { CliDriver } from './types.js'

/**
 * DeepSeek Harness (`dsh`).
 *
 * The headless profile answers one task and exits; `--json` writes the session ID on the first
 * stdout line so Quuu can attach the persisted log and resume the same session with `--session-id`.
 */
export const dshCli: CliDriver = {
  command: 'dsh',
  name: 'DSH',
  resume: (id) => ['--profile', 'headless', '--session-id', id],
  prompt: { kind: 'positional' },
  argsTemplate: [
    '--profile',
    'headless',
    '--json',
    '--permission-mode',
    'danger-full-access',
    '--',
    '{{prompt}}'
  ],
  resumeArgsTemplate: [
    '--profile',
    'headless',
    '--json',
    '--permission-mode',
    'danger-full-access',
    '--session-id',
    '{{sessionId}}',
    '--',
    '{{prompt}}'
  ]
}
