import { existsSync, watch, type FSWatcher } from 'node:fs'
import { adapterFor } from '../agent-adapters/registry.js'
import { IMPORTABLE_ADAPTERS, type LogAdapter } from '../agents/cliAdapter.js'

/** Cap per-adapter tracked paths before falling back to a full provider scan. */
const MAX_TRACKED_PATHS = 64

export type ChangedScope = Set<string> | 'all'

/**
 * Coalesce native notifications until the next liveness tick. Keeping the relative paths reported
 * by `fs.watch` lets incremental scans stat only the touched logs instead of walking thousands of
 * historical provider directories every few seconds. When a platform omits the filename or emits a
 * burst, it falls back to scanning the whole provider root.
 */
export class SessionLogChanges {
  private watchers = new Map<string, FSWatcher>()
  private pending = new Map<LogAdapter, ChangedScope>()

  private mark(id: LogAdapter, name: string | null | undefined, oneStore: boolean): void {
    const existing = this.pending.get(id)
    if (existing === 'all') return
    if (oneStore || !name) {
      this.pending.set(id, 'all')
      return
    }
    const set = existing ?? new Set<string>()
    set.add(name)
    this.pending.set(id, set.size > MAX_TRACKED_PATHS ? 'all' : set)
  }

  take(): Set<LogAdapter> {
    return new Set(this.takeScopes().keys())
  }

  takeScopes(): Map<LogAdapter, ChangedScope> {
    for (const id of IMPORTABLE_ADAPTERS) {
      const layout = adapterFor(id).layout
      for (const root of [layout.root(), ...(layout.additionalRoots?.() ?? [])]) {
        const key = `${id}:${root}`
        if (this.watchers.has(key)) continue
        // A CLI's first launch can create its directory long after Quuu opened.
        if (!root || !existsSync(root)) continue
        try {
          const oneStore = layout.oneStore === true
          const watcher = watch(root, { recursive: !oneStore, persistent: false }, (_, name) => {
            // SQLite readers update the shared-memory file themselves.
            if (typeof name === 'string' && name.endsWith('-shm')) return
            this.mark(id, typeof name === 'string' ? name : null, oneStore)
          })
          watcher.on('error', () => {
            watcher.close()
            if (this.watchers.get(key) === watcher) this.watchers.delete(key)
          })
          this.watchers.set(key, watcher)
          this.pending.set(id, 'all')
        } catch {
          // The directory may have disappeared. Retry on the next tick.
        }
      }
    }
    const changes = this.pending
    this.pending = new Map()
    return changes
  }

  close(): void {
    for (const watcher of this.watchers.values()) watcher.close()
    this.watchers.clear()
    this.pending.clear()
  }
}
