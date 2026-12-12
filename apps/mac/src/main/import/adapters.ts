import { setImmediate as yieldToApp } from 'node:timers/promises'
import { startedByProgram, type DiscoverOptions, type ExternalFile, type ExternalLogs, type ExternalSession } from '../agent-adapters/external.js'
import { adapterFor } from '../agent-adapters/registry.js'
import { IMPORTABLE_ADAPTERS, type LogAdapter } from '../agents/cliAdapter.js'

export { startedByProgram }
export type { ExternalSession }

interface ScanOptions extends DiscoverOptions {
  adapters?: ReadonlySet<LogAdapter>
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

function* discover(options: ScanOptions): Generator<void, ExternalSession[]> {
  const files: Array<{ file: ExternalFile; source: ExternalLogs }> = []
  for (const id of options.adapters ?? IMPORTABLE_ADAPTERS) {
    const source = adapterFor(id).external
    if (source) for (const file of source.files(options)) files.push({ file, source })
    yield
  }
  files.sort((a, b) => b.file.mtimeMs - a.file.mtimeMs)
  const sessions = new Map<string, ExternalSession>()
  for (const { file, source } of files) {
    if (sessions.size >= options.limit) break
    try {
      const session = source.read(file)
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
