import { readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { isAbsolutePath } from '../../platform/pathText.js'
import { readBlobChat, type BlobChat } from '../blobChat.js'

export const STORE_NAME = 'session.sqlite'

export function isGrokStore(path: string): boolean {
  return basename(path) === STORE_NAME
}

/** The directory listing is enough for discovery. Only the database manifest owns the current root. */
export function grokMetadata(path: string) {
  const dir = dirname(path)
  try {
    const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as {
      sessionId?: unknown; workspacePaths?: unknown; createdAtMs?: unknown; title?: unknown
    }
    const cwd: unknown = Array.isArray(meta.workspacePaths) ? meta.workspacePaths[0] : null
    if (meta.sessionId !== basename(dir) || typeof cwd !== 'string' || !isAbsolutePath(cwd)) return null
    return {
      sessionId: meta.sessionId,
      cwd,
      createdAtMs: typeof meta.createdAtMs === 'number' && Number.isFinite(meta.createdAtMs) ? meta.createdAtMs : null,
      title: typeof meta.title === 'string' && meta.title.trim() ? meta.title : null
    }
  } catch { return null }
}

export function readGrokChat(path: string, sessionId: string, limit?: number): BlobChat | null {
  return readBlobChat(path, sessionId, db => {
    const value = db.prepare("SELECT value FROM ItemTable WHERE key = 'agentHost:sessionManifest'").get()?.value
    if (typeof value !== 'string' && !(value instanceof Uint8Array)) return null
    const manifest = JSON.parse(typeof value === 'string' ? value : Buffer.from(value).toString('utf8')) as {
      sessionId?: unknown; latestRootBlobIdHex?: unknown
    }
    const root = manifest.latestRootBlobIdHex
    if (manifest.sessionId !== sessionId || typeof root !== 'string' || !/^[a-f0-9]{64}$/.test(root)) return null
    const blob = db.prepare('SELECT value FROM cursorDiskKV WHERE key = ?')
    return {
      latestRootBlobId: root,
      name: null,
      readBlob(id) {
        const bytes = blob.get('agentKv:blob:' + id)?.value
        return bytes instanceof Uint8Array ? bytes : null
      }
    }
  }, limit)
}
