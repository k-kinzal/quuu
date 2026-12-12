import { existsSync, statSync } from 'node:fs'
import { isAbsolutePath } from '../../platform/pathText.js'
import { dirsAtDepth, firstLine, type ExternalFile, type ExternalLogs, type ExternalSession } from '../external.js'
import { collectText } from '../parserUtil.js'
import { findDshSessionLog, layout } from './layout.js'
import { object, readDshHeader, readDshRecords, timestamp } from './store.js'

const HEAD_FRAMES = 4

function readDshExternal(file: ExternalFile): ExternalSession | null {
  const header = readDshHeader(file.path)
  if (typeof header.id !== 'string' || !header.id) return null
  if (typeof header.cwd !== 'string' || !isAbsolutePath(header.cwd)) return null

  let explicitTitle: string | null = null
  let fallbackTitle: string | null = null
  for (const entry of readDshRecords(file.path, HEAD_FRAMES) ?? []) {
    const data = object(entry.data)
    if (entry.type === 'session/title' && typeof data.title === 'string' && data.title.trim()) {
      explicitTitle = data.title.trim()
    } else if (!fallbackTitle && entry.type === 'user/message') {
      const source = object(data.source)
      if (source.kind === 'user') fallbackTitle = firstLine(collectText(data.content))
    }
  }

  const stat = statSync(file.path)
  return {
    adapter: 'dsh',
    key: `dsh:${header.id}`,
    sessionId: header.id,
    cwd: header.cwd,
    title: explicitTitle ?? fallbackTitle,
    logPath: file.path,
    startedAt: timestamp(header.createdAt) ?? stat.birthtime.toISOString(),
    updatedAt: stat.mtime.toISOString(),
    command: 'dsh',
    entrypoint: header.origin === 'subagent' ? 'dsh-subagent' : null
  }
}

export const external: ExternalLogs = {
  files: (options) => {
    const root = layout.root()
    if (!existsSync(root)) return []
    const files: ExternalFile[] = []
    for (const sessionDir of dirsAtDepth(root, 2)) {
      const logPath = findDshSessionLog(sessionDir)
      if (!logPath) continue
      try {
        const stat = statSync(logPath)
        if (!stat.size) continue
        if (options.since && stat.mtimeMs < options.since.getTime()) continue
        files.push({ path: logPath, mtimeMs: stat.mtimeMs })
      } catch {
        // Ignore vanished files
      }
    }
    return files
  },
  read: (file) => readDshExternal(file)
}
