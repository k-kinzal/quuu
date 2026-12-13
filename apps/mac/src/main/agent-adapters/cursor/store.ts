import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite'
import { readBlobChat, type BlobChat } from '../blobChat.js'

export { scanFields, type BlobMessage as CursorMessage, type BlobChat as CursorChat } from '../blobChat.js'

/**
 * Reading a Cursor CLI (cursor-agent) chat.
 *
 * Layout (observed; `~/.cursor/chats/<md5(cwd)>/<chatId>/`):
 *
 *   meta.json … {schemaVersion, cwd, createdAtMs, updatedAtMs, hasConversation}
 *   store.db  … SQLite. Just two tables: `meta(key,value)` and `blobs(id, data)`
 *
 * The conversation is stored **content-addressed**. `meta['0']` is
 * hex-encoded JSON whose `latestRootBlobId` points at the current
 * conversation root. The root blob is protobuf; its field number 1 lists the
 * utterance blob IDs (32 bytes) in order. Utterance blobs themselves are JSON.
 * Field 4 holds inline JSON for assistant tool calls that are still running;
 * they do not move into field 1 until the tool returns.
 *
 * So this is **not an append-only log**. The root is swapped every turn, so
 * the "read on from a byte position" follow that other adapters use is
 * impossible. Re-read on change (SessionWatcher's snapshot mode).
 *
 * The protobuf definition is not published, so scan the wire format without
 * holding a schema. Unknown fields can be skipped by type, so Cursor adding
 * fields won't break this. When it becomes unreadable, fall back to
 * "not there yet".
 */

/**
 * Reads store.db and assembles the conversation. null when unreadable.
 *
 * Reads can happen mid-write, so failure is treated as a normal outcome
 * (just re-read next cycle; throwing here would crash the conversation view).
 */
export function readCursorChat(
  storePath: string,
  chatId: string,
  options: {
    /**
     * How many items to read from the start. Import only wants identity and
     * title, so this cap avoids reading the whole conversation (tens of MB).
     */
    maxMessages?: number
  } = {}
): BlobChat | null {
  return readBlobChat(storePath, chatId, db => {
    const meta = readMeta(db)
    return meta && { ...meta, readBlob: id => readBlob(db, id) }
  }, options.maxMessages)
}

interface CursorMeta {
  latestRootBlobId: string | null
  name: string | null
}

/** `meta['0']` is hex-encoded JSON. */
function readMeta(db: DatabaseSyncType): CursorMeta | null {
  let row: { value?: unknown } | undefined
  try {
    row = db.prepare("SELECT value FROM meta WHERE key = '0'").get()
  } catch {
    // No meta table (an aborted chat)
    return null
  }
  if (typeof row?.value !== 'string') return null

  let decoded: string
  try {
    decoded = Buffer.from(row.value, 'hex').toString('utf8')
  } catch {
    return null
  }

  try {
    const json = JSON.parse(decoded) as { latestRootBlobId?: unknown; name?: unknown }
    return {
      latestRootBlobId: typeof json.latestRootBlobId === 'string' ? json.latestRootBlobId : null,
      name: typeof json.name === 'string' ? json.name : null
    }
  } catch {
    return null
  }
}

function readBlob(db: DatabaseSyncType, id: string): Uint8Array | null {
  try {
    const row = db.prepare('SELECT data FROM blobs WHERE id = ?').get(id) as
      | { data?: unknown }
      | undefined
    const data = row?.data
    if (data instanceof Uint8Array) return data
    if (typeof data === 'string') return Buffer.from(data, 'utf8')
    return null
  } catch {
    return null
  }
}
