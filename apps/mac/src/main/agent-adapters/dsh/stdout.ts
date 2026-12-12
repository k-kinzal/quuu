import { closeSync, openSync, readSync } from 'node:fs'
import { record } from './store.js'

const CHUNK_BYTES = 8 * 1024
const MAX_STARTUP_BYTES = 2 * 1024 * 1024

/**
 * Pick the session ID off the opening `{"type":"session","sessionId":"..."}` event that
 * `dsh --profile headless --json` prints before the turn begins.
 */
export function dshSessionIdInStdout(logPath: string): string | null {
  let fd: number
  try {
    fd = openSync(logPath, 'r')
  } catch {
    return null
  }
  try {
    const buffer = Buffer.allocUnsafe(CHUNK_BYTES)
    let carry = ''
    for (let offset = 0; offset < MAX_STARTUP_BYTES; ) {
      const count = readSync(fd, buffer, 0, buffer.length, offset)
      if (!count) break
      offset += count
      const text = carry + buffer.subarray(0, count).toString('utf8')
      const lines = text.split('\n')
      carry = lines.pop() ?? ''
      for (const line of lines) {
        const entry = record(line)
        if (entry.type === 'session' && typeof entry.sessionId === 'string' && entry.sessionId.length > 0) {
          return entry.sessionId
        }
      }
    }
    if (carry) {
      const entry = record(carry)
      if (entry.type === 'session' && typeof entry.sessionId === 'string' && entry.sessionId.length > 0) {
        return entry.sessionId
      }
    }
    return null
  } catch {
    return null
  } finally {
    closeSync(fd)
  }
}
