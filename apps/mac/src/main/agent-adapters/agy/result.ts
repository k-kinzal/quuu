import { DEFAULT_LIMIT_PATTERNS } from '../../agents/defaults.js'
import { t } from '../../i18n/index.js'
import { classifyDetachedResult, classifyRunResult, type Classification, type ClassifyInput } from '../result.js'

interface AgyResultEnvelope {
  failed: boolean
  message: string
}

/**
 * Read the terminal `{"event":"result","result":{...}}` line emitted by `agy --output-format stream-json`.
 *
 * When a run fails (for example, an invalid model or quota error), the JSON envelope nests the
 * explanation under `result.error`, which the generic line extractor does not unwrap.
 */
function resultEnvelope(output: string): AgyResultEnvelope | null {
  const lines = output.trim().split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim()
    if (!line.startsWith('{')) continue
    try {
      const row = JSON.parse(line) as Record<string, unknown>
      if (row.event !== 'result' || !row.result || typeof row.result !== 'object') continue
      const res = row.result as Record<string, unknown>
      const status = typeof res.status === 'string' ? res.status.toUpperCase() : ''
      const failed = status === 'ERROR' || status === 'FAILED' || res.finished_reason === 'error'
      const rawError = typeof res.error === 'string' ? res.error.trim() : ''
      const firstLine = rawError.split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? ''
      return {
        failed,
        message: firstLine || (failed ? t('runErrorKind.nonzero-exit') : '')
      }
    } catch {
      // Plain text or partial stream lines carry no result envelope
    }
  }
  return null
}

export function classifyAgyResult(input: ClassifyInput): Classification {
  if (input.canceled || input.timedOut) return classifyRunResult(input)
  const envelope = resultEnvelope(input.output)
  if (envelope?.failed) {
    return classifyRunResult({
      ...input,
      exitCode: input.exitCode || 1,
      output: envelope.message,
      limitPatterns: [...DEFAULT_LIMIT_PATTERNS, ...input.limitPatterns]
    })
  }
  return classifyRunResult(input)
}

export function classifyDetachedAgyResult(input: {
  output: string
  limitPatterns: string[]
}): Classification {
  const envelope = resultEnvelope(input.output)
  if (envelope && !envelope.failed) return { kind: null, message: '' }
  if (envelope?.failed) {
    return classifyRunResult({
      ...input,
      output: envelope.message,
      exitCode: 1,
      signal: null,
      canceled: false,
      timedOut: false,
      limitPatterns: [...DEFAULT_LIMIT_PATTERNS, ...input.limitPatterns]
    })
  }
  return classifyDetachedResult(input)
}
