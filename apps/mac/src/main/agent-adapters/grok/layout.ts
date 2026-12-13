import { existsSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { grokAgentHostSessionsDir, grokSessionsDir } from '../../appPaths.js'
import { candidatesIn } from '../discovery.js'
import { scanLeaf } from '../files.js'
import type { AdapterLayout } from '../layout.js'
import { sameDir } from '../sessionLookup.js'
import { grokMetadata, isGrokStore, STORE_NAME } from './store.js'

export function grokDirName(cwd: string): string {
  return encodeURIComponent(cwd)
}

export const layout: AdapterLayout = {
  scan: (id) => scanLeaf(grokSessionsDir(), id, 'chat_history.jsonl'),
  acceptsSessionId: true,
  root: grokSessionsDir,
  additionalRoots: () => [grokAgentHostSessionsDir()],
  dirFor: (cwd) => join(grokSessionsDir(), grokDirName(cwd)),
  logPathFor: (cwd, sessionId) => {
    const store = join(grokAgentHostSessionsDir(), sessionId, STORE_NAME)
    if (existsSync(store)) return store
    return join(grokSessionsDir(), grokDirName(cwd), sessionId, 'chat_history.jsonl')
  },
  companions: path => {
    if (!isGrokStore(path)) return []
    const files = [join(dirname(path), 'meta.json')]
    // Opening a closed WAL database read-only can create an empty WAL. That is not activity.
    const wal = path + '-wal'
    if (statSync(wal, { throwIfNoEntry: false })?.size) files.push(wal)
    return files
  }
}

export const hostLayout: AdapterLayout = { ...layout, root: grokAgentHostSessionsDir, dirFor: grokAgentHostSessionsDir }

export function sessionCandidates(cwd: string) {
  const legacy = candidatesIn(layout, cwd, (dir, name) => ({ sessionId: name, logPath: join(dir, name, 'chat_history.jsonl') }))
  const stores = candidatesIn(hostLayout, cwd, (dir, name) => {
    const logPath = join(dir, name, STORE_NAME)
    const meta = grokMetadata(logPath)
    if (!meta || !sameDir(meta.cwd, cwd)) return null
    return { sessionId: name, logPath }
  })
  return [...stores, ...legacy]
}
