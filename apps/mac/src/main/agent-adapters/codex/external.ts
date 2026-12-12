import {
  statSync
} from 'node:fs'
import { DEEP_BYTES, HEAD_BYTES, discoverFiles, firstLine, readHead, startedByProgram, type ExternalLogs, type ExternalSession } from '../external.js'
import { layout } from './layout.js'

// ---------------------------------------------------------------------------
// Codex
// ---------------------------------------------------------------------------

function readCodexSession(path: string, bytes = HEAD_BYTES): ExternalSession | null {
  const head = readHead(path, bytes)
  const lines = head.split('\n')

  let cwd = ''
  let sessionId = ''
  let startedAt = ''
  let title: string | null = null
  let originator: string | null = null

  for (const line of lines) {
    if (line.trim().length === 0) continue
    let entry: Record<string, unknown>
    try {
      entry = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    const payload = entry.payload as Record<string, unknown> | undefined

    if (entry.type === 'session_meta' && payload) {
      // A spawned thread can share session_id with the parent while writing its own rollout.
      const source = payload.source
      if (payload.parent_thread_id || source === 'subagent' ||
        (source && typeof source === 'object' && 'subagent' in source)) return null
      if (typeof payload.cwd === 'string') cwd = payload.cwd
      if (typeof payload.session_id === 'string' && payload.session_id) sessionId = payload.session_id
      else if (typeof payload.id === 'string') sessionId = payload.id
      if (typeof payload.timestamp === 'string') startedAt = payload.timestamp
      // Origin. `codex exec` (program-started) and interactive sessions split here
      if (source === 'exec') originator = 'codex_exec'
      else if (typeof payload.originator === 'string') originator = payload.originator
    }

    // Use the first human-written message as the title.
    // The developer role is preamble (AGENTS.md etc.), so skip it.
    if (!title && entry.type === 'response_item' && payload?.type === 'message') {
      if (payload.role === 'user') {
        const content = payload.content
        if (Array.isArray(content)) {
          const text = content
            .map((c) => (c && typeof c === 'object' ? String((c as { text?: string }).text ?? '') : ''))
            .join('')
          const candidate = firstLine(text)
          if (candidate && !candidate.startsWith('# AGENTS.md')) title = candidate
        }
      }
    }
    if (cwd && sessionId && startedAt && title) break
  }

  const stat = statSync(path)
  // Base instructions can push the end of session_meta itself beyond the normal head.
  if ((!cwd || !sessionId || (!title && !startedByProgram(originator))) && bytes < DEEP_BYTES && stat.size > bytes) {
    return readCodexSession(path, DEEP_BYTES)
  }
  if (!cwd || !sessionId) return null
  return {
    adapter: 'codex',
    key: `codex:${sessionId}`,
    sessionId,
    cwd,
    title,
    logPath: path,
    startedAt: startedAt || stat.birthtime.toISOString(),
    updatedAt: stat.mtime.toISOString(),
    command: 'codex',
    entrypoint: originator
  }
}
export const external: ExternalLogs = {
  files: options => discoverFiles(layout, options),
  read: file => readCodexSession(file.path)
}
