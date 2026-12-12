import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { dshSessionsDir } from '../../appPaths.js'
import type { SessionCandidate } from '../discovery.js'
import type { AdapterLayout } from '../layout.js'
import { sameDir } from '../sessionLookup.js'
import { readDshHeader } from './store.js'

const LOG_NAME = /^session(?:\.v([1-9]\d*))?\.jsonl(\.zstd)?$/

/**
 * Encode one path segment the way DSH's JSONL persistence backend does (`encodeSegment`), so
 * session lookup matches arbitrary IDs without traversal.
 */
export function encodeDshSegment(raw: string): string {
  if (raw.length === 0) return ''
  if (raw === '.') return '~002E'
  if (raw === '..') return '~002E~002E'
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    const ch = String.fromCharCode(code)
    if (ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch)) out += ch
    else out += `~${code.toString(16).toUpperCase().padStart(4, '0')}`
  }
  return out
}

/**
 * Directory key DSH assigns to a project path (`projectKey` in `dsh-session-persistence-jsonl`).
 * Separators collapse to `-`, unsafe characters escape as `~XXXX`, and the slug is capped at 251.
 */
export function dshProjectKey(cwd: string): string {
  if (cwd.length === 0) return '_no-cwd'
  let readable = ''
  let separatorRun = false
  for (let i = 0; i < cwd.length; i++) {
    const code = cwd.charCodeAt(i)
    const ch = String.fromCharCode(code)
    if (ch === '/' || ch === '\\' || ch === ':') {
      if (!separatorRun) readable += '-'
      separatorRun = true
    } else if (ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch)) {
      readable += ch
      separatorRun = false
    } else {
      readable += `~${code.toString(16).toUpperCase().padStart(4, '0')}`
      separatorRun = false
    }
  }
  const slug = readable.replace(/^-+/, '') || 'root'
  return `--${slug.slice(0, 251)}--`
}

/** Pick the highest-version canonical log file in a session directory (preferring `.zstd` on tie). */
export function findDshSessionLog(sessionDir: string): string | null {
  let names: string[]
  try {
    names = readdirSync(sessionDir)
  } catch {
    return null
  }
  let best: { version: number; zstd: boolean; name: string } | null = null
  for (const name of names) {
    const match = LOG_NAME.exec(name)
    if (!match) continue
    const version = match[1] ? Number(match[1]) : 0
    const zstd = Boolean(match[2])
    if (!best || version > best.version || (version === best.version && zstd && !best.zstd)) {
      best = { version, zstd, name }
    }
  }
  return best ? join(sessionDir, best.name) : null
}

function logInProjectDir(projectDir: string, sessionId: string, cwd?: string): string | null {
  const encoded = encodeDshSegment(sessionId)
  if (!encoded) return null
  const logPath = findDshSessionLog(join(projectDir, encoded))
  if (!logPath) return null
  const header = readDshHeader(logPath)
  if (header.id !== sessionId) return null
  if (cwd && (typeof header.cwd !== 'string' || !sameDir(header.cwd, cwd))) return null
  return logPath
}

export const layout: AdapterLayout = {
  // `--session-id` adopts an existing Session only; an unknown ID is rejected by headless startup.
  acceptsSessionId: false,
  wholeStore: true,
  root: dshSessionsDir,
  dirFor: (cwd) => join(dshSessionsDir(), dshProjectKey(cwd)),
  logPathFor: (cwd, sessionId) =>
    sessionId.length === 0 ? null : logInProjectDir(join(dshSessionsDir(), dshProjectKey(cwd)), sessionId, cwd),
  scan: (sessionId) => {
    if (sessionId.length === 0) return null
    const root = dshSessionsDir()
    let dirs: string[]
    try {
      dirs = readdirSync(root, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => join(root, e.name))
    } catch {
      return null
    }
    for (const dir of dirs) {
      const found = logInProjectDir(dir, sessionId)
      if (found) return found
    }
    return null
  }
}

export function sessionCandidates(cwd: string): SessionCandidate[] {
  const dir = layout.dirFor(cwd)
  if (!dir) return []
  let entries: Array<{ name: string; isDirectory(): boolean }>
  try {
    entries = readdirSync(dir, { withFileTypes: true, encoding: 'utf8' })
  } catch {
    return []
  }
  const found: SessionCandidate[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const logPath = findDshSessionLog(join(dir, entry.name))
    if (!logPath) continue
    try {
      const header = readDshHeader(logPath)
      if (typeof header.id !== 'string' || !header.id) continue
      // Project directory encoding is lossy, so the header's recorded cwd is authoritative.
      if (typeof header.cwd !== 'string' || !sameDir(header.cwd, cwd)) continue
      if (header.origin === 'subagent') continue
      const stat = statSync(logPath)
      const bornMs =
        typeof header.createdAt === 'number' && Number.isFinite(header.createdAt)
          ? header.createdAt
          : stat.birthtimeMs
      found.push({ sessionId: header.id, logPath, bornMs })
    } catch {
      // Skip unreadable or vanished session directories
    }
  }
  return found
}
