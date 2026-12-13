import { statSync } from 'node:fs'
import { setImmediate as yieldToApp } from 'node:timers/promises'
import { startedByProgram, type DiscoverOptions, type ExternalFile, type ExternalLogs, type ExternalSession } from '../agent-adapters/external.js'
import { adapterFor } from '../agent-adapters/registry.js'
import { IMPORTABLE_ADAPTERS, type LogAdapter } from '../agents/cliAdapter.js'
import type { ChangedScope } from './changes.js'

export { startedByProgram }
export type { ExternalSession }

const READ_CACHE_LIMIT = 2000

export interface CachedExternalRead {
  stamp: string
  session: ExternalSession | null
}

interface ScanOptions extends DiscoverOptions {
  adapters?: ReadonlySet<LogAdapter>
  changedByAdapter?: ReadonlyMap<LogAdapter, ChangedScope>
  readCache?: Map<string, CachedExternalRead>
  /** Raw discovery can inspect program launches. Import only needs their count. */
  onProgram?: () => void
}

/** Import policy receives normalized sessions, never native provider records. */
export function discoverSessions(options: ScanOptions): ExternalSession[] {
  const scan = discover(options)
  let step = scan.next()
  while (!step.done) step = scan.next()
  return step.value
}

/** Timers still run on Electron's main thread; yield between providers and individual log reads. */
export async function discoverSessionsInBackground(options: ScanOptions, active: () => boolean): Promise<ExternalSession[]> {
  const scan = discover(options)
  while (true) {
    await yieldToApp()
    if (!active()) return []
    const step = scan.next()
    if (step.done) return step.value
  }
}

function fileReadStamp(adapter: LogAdapter, file: ExternalFile): string | null {
  if (adapterFor(adapter).layout.oneStore) return `store:${file.mtimeMs}`
  try {
    const st = statSync(file.path)
    return `${file.mtimeMs}:${st.size}:${st.ctimeMs}:${st.ino}`
  } catch {
    return null
  }
}

function readCached(
  cache: Map<string, CachedExternalRead> | undefined,
  adapter: LogAdapter,
  file: ExternalFile,
  source: ExternalLogs
): ExternalSession | null {
  if (!cache) return source.read(file)
  const key = `${adapter}:${file.path}:${file.sessionId ?? ''}`
  const stamp = fileReadStamp(adapter, file)
  if (stamp !== null) {
    const hit = cache.get(key)
    if (hit && hit.stamp === stamp) return hit.session
  }
  const session = source.read(file)
  if (stamp !== null) {
    if (cache.size >= READ_CACHE_LIMIT) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
    cache.set(key, { stamp, session })
  }
  return session
}

function* discover(options: ScanOptions): Generator<void, ExternalSession[]> {
  const files: Array<{ adapter: LogAdapter; file: ExternalFile; source: ExternalLogs }> = []
  const adapters = options.changedByAdapter ? [...options.changedByAdapter.keys()] : (options.adapters ?? IMPORTABLE_ADAPTERS)
  for (const id of adapters) {
    const source = adapterFor(id).external
    if (source) {
      const scope = options.changedByAdapter?.get(id)
      const fileOptions: DiscoverOptions = scope && scope !== 'all'
        ? { since: options.since, limit: options.limit, changedPaths: scope }
        : { since: options.since, limit: options.limit }
      for (const file of source.files(fileOptions)) files.push({ adapter: id, file, source })
    }
    yield
  }
  files.sort((a, b) => b.file.mtimeMs - a.file.mtimeMs)
  const sessions = new Map<string, ExternalSession>()
  for (const { adapter, file, source } of files) {
    if (sessions.size >= options.limit) break
    try {
      const session = readCached(options.readCache, adapter, file, source)
      if (session) {
        // Children must not displace a live parent. For duplicate logs keep the newest one.
        if (options.onProgram && startedByProgram(session.entrypoint)) options.onProgram()
        else if (!sessions.has(session.key)) sessions.set(session.key, session)
      }
    } catch { /* One broken external log must not prevent importing the others. */ }
    yield
  }
  return [...sessions.values()]
}
