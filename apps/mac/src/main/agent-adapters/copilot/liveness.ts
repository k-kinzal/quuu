import { readLogTail } from '../../platform/runProcess.js'
import { NO_LIVENESS, type ProviderLiveness } from '../liveness.js'
import { copilotEventsPath } from './paths.js'

export function probeLiveness(): ProviderLiveness {
  return { ...NO_LIVENESS, finished: copilotHasShutdown }
}

/**
 * Resuming appends to the same log. Only the newest lifecycle event counts, and quoting
 * an event in a prompt or tool result must never close the session.
 */
function copilotHasShutdown(sessionId: string): boolean {
  const lines = readLogTail(copilotEventsPath(sessionId)).split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]
    if (!line.includes('"session.')) continue
    try {
      const event = JSON.parse(line) as { type?: string } | null
      if (event?.type === 'session.shutdown') return true
      if (event?.type === 'session.resume' || event?.type === 'session.start') return false
    } catch {
      // The bounded tail may start or end partway through a record.
    }
  }
  return false
}
