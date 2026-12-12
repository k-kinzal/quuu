import { DEFAULT_LIMIT_PATTERNS } from '../../agents/defaults.js'
import { t } from '../../i18n/index.js'
import { classifyDetachedResult, classifyRunResult, type Classification, type ClassifyInput } from '../result.js'
import { object, record } from './store.js'

interface TerminalResult {
  failed: boolean
  message: string
}

/**
 * Read terminal status from `dsh --profile headless --json` stdout events.
 *
 * A headless run emits `{"type":"error","message":"..."}` on startup/driver errors, or a terminal
 * `{"type":"final","reason":{"kind":"completed"|"error"|...}}`. Extracting the structured reason
 * avoids displaying raw JSON lines as the failure message.
 */
function terminalResult(output: string): TerminalResult | null {
  let result: TerminalResult | null = null
  for (const line of output.split('\n')) {
    const entry = record(line)
    if (entry.type === 'error' && typeof entry.message === 'string' && entry.message.length > 0) {
      result = { failed: true, message: entry.message }
      continue
    }
    if (entry.type === 'final') {
      const reason = object(entry.reason)
      if (reason.kind === 'completed') {
        result = { failed: false, message: '' }
      } else if (reason.kind === 'error') {
        const err = object(reason.error)
        const msg =
          typeof err.message === 'string' && err.message.length > 0
            ? typeof err.code === 'string' && err.code.length > 0
              ? `${err.code}: ${err.message}`
              : err.message
            : t('runErrorKind.nonzero-exit')
        result = { failed: true, message: msg }
      } else if (typeof reason.kind === 'string' && reason.kind.length > 0) {
        result = {
          failed: true,
          message: reason.kind === 'aborted' ? t('run.canceled') : reason.kind
        }
      }
    }
  }
  return result
}

export function classifyDshResult(input: ClassifyInput): Classification {
  if (input.canceled || input.timedOut) return classifyRunResult(input)
  const result = terminalResult(input.output)
  if (result?.failed) {
    return classifyRunResult({
      ...input,
      exitCode: input.exitCode || 1,
      output: result.message,
      limitPatterns: [...DEFAULT_LIMIT_PATTERNS, ...input.limitPatterns]
    })
  }
  return classifyRunResult(input)
}

export function classifyDetachedDshResult(input: {
  output: string
  limitPatterns: string[]
}): Classification {
  const result = terminalResult(input.output)
  if (!result) return classifyDetachedResult(input)
  return classifyRunResult({
    ...input,
    output: result.message,
    exitCode: result.failed ? 1 : 0,
    signal: null,
    canceled: false,
    timedOut: false,
    limitPatterns: [...DEFAULT_LIMIT_PATTERNS, ...input.limitPatterns]
  })
}
