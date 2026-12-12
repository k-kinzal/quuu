import { existsSync, watch, type FSWatcher } from 'node:fs'
import { adapterFor } from '../agent-adapters/registry.js'
import { IMPORTABLE_ADAPTERS, type LogAdapter } from '../agents/cliAdapter.js'

/**
 * Coalesce native notifications until the next liveness tick. A notification only names
 * the provider to rescan: its adapter still decides which paths and sessions are valid.
 * The full sync covers lost notifications and filesystems that cannot be watched.
 */
export class SessionLogChanges {
  private watchers = new Map<LogAdapter, FSWatcher>()
  private pending = new Set<LogAdapter>()

  take(): Set<LogAdapter> {
    for (const id of IMPORTABLE_ADAPTERS) {
      if (this.watchers.has(id)) continue
      const layout = adapterFor(id).layout
      const root = layout.root()
      // A CLI's first launch can create its directory long after Quuu opened.
      if (!root || !existsSync(root)) continue
      try {
        const watcher = watch(root, { recursive: !layout.oneStore, persistent: false }, (_, name) => {
          // SQLite readers update the shared-memory file themselves.
          if (!name?.endsWith('-shm')) this.pending.add(id)
        })
        watcher.on('error', () => {
          watcher.close()
          if (this.watchers.get(id) === watcher) this.watchers.delete(id)
        })
        this.watchers.set(id, watcher)
        this.pending.add(id)
      } catch {
        // The directory may have disappeared. Retry on the next tick.
      }
    }
    const changes = this.pending
    this.pending = new Set()
    return changes
  }

  close(): void {
    for (const watcher of this.watchers.values()) watcher.close()
    this.watchers.clear()
    this.pending.clear()
  }
}
