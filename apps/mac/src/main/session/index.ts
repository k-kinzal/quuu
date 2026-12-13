import { adapterFor } from '../agent-adapters/registry.js'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'
import { setImmediate as yieldToApp } from 'node:timers/promises'
import type { Db } from '../db/database.js'
import { inTransaction } from '../db/database.js'
import * as repo from '../db/repo.js'
import type { Run } from '../execution/types.js'
import { IMPORTABLE_ADAPTERS, type LogAdapter } from '../agents/cliAdapter.js'
import { DERIVATION_VERSION, type SessionBatch, type SessionDerivation } from './derive.js'
import { readsWholeStore, sessionKeyFor } from './logAdapters.js'
import { IndexedMessages } from './messageBuffer.js'
import { sessionReadTarget, type SessionReadTarget } from './sessionAttach.js'
import { isStoreParser, newParser, snapshotStamp, stdoutToMessages } from './sessionWatcher.js'
import { outputSnapshot } from '../platform/boundedOutput.mjs'
import { isOutputSnapshot, isRuntimeOutput } from '../platform/runOutput.js'
import type { SessionMessage, SessionSnapshot } from './types.js'

export const SESSION_PAGE = 80
export const SESSION_WINDOW = 240
const CHUNK_BYTES = 64 * 1024
const PREVIEW_BYTES = 256 * 1024
/** Keep probing a just-finished run briefly in case the CLI flushes its log slightly after exit. */
const ABSENT_SETTLE_MS = 60_000

interface Reader {
  parser: ReturnType<typeof newParser>
  buffer: IndexedMessages
  offset: number
  inode: number
  decoder: StringDecoder
  partial: string
  generation: string
}

export function sessionKey(target: SessionReadTarget): string {
  return sessionKeyFor(target.mode, target.logPath, target.sessionId)
}

/** When the conversation's last entry was written, as an ISO time. Empty when it does not say. */
function lastEntryAt(messages: SessionMessage[]): string {
  const at = Date.parse(messages.at(-1)?.timestamp ?? '')
  return Number.isFinite(at) ? new Date(at).toISOString() : ''
}

/** Durable pages are the read path. Parsing is scheduled separately, even with every window closed. */
export class SessionIndex extends EventEmitter {
  private pending = new Map<string, { run: Run | null; target: SessionReadTarget; running: boolean; recorded: boolean }>()
  private readers = new Map<string, Reader>()
  private previewStamps = new Map<string, string>()
  /** Finished runs whose log was already confirmed missing on disk, keyed by run ID -> state signature. */
  private absentFinished = new Map<string, string>()
  private work: Promise<void> | null = null
  private stopped = false
  private activeKey: string | null = null
  /**
   * Tasks whose derivations have already been reset for re-reading.
   *
   * A task can hold more than one session (a follow-up that could not resume, a fallback to
   * another agent), and each is re-read on its own. Resetting per session would have the second
   * one wipe what the first just re-derived - the tab and the report line would disappear from
   * a task that really did produce them.
   */
  private rederived = new Set<string>()

  /**
   * @param derivations what is read off every page as it lands: review evidence, the working
   * directory. Applied inside the transaction that persists the page (`session/derive.ts`).
   */
  constructor(private db: Db, private derivations: SessionDerivation[] = []) { super() }

  /**
   * Bring pages materialized under a parser version no adapter reads any more onto the current one.
   *
   * A key carries the parser version that wrote it, so a bumped parser used to leave the old
   * pages behind and drop them here - losing, for good, every conversation whose log the CLI had
   * already deleted. They are carried to the current key instead, and read again only where the
   * log still exists (`repo.carryRetiredSessionIndexes`). Run once at startup, before the sweep
   * that re-reads the sessions under the current version.
   */
  sweepRetired(): { carried: number; dropped: number } {
    const adapters: LogAdapter[] = [...IMPORTABLE_ADAPTERS, 'stdout']
    const current = new Map(adapters.map(id => [id as string, adapterFor(id).parserVersion]))
    return inTransaction(this.db, () => repo.carryRetiredSessionIndexes(this.db, current))
  }

  /**
   * Remove the conversations of sessions that have not changed in `days` days. 0 keeps everything.
   *
   * Pages are the only copy once a CLI deletes its own old logs, so nothing goes unless a person
   * set how long to keep them (`AppSettings.retentionDays`).
   */
  prune(days: number, now = new Date()): number {
    if (!(days > 0)) return 0
    const before = new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString()
    return inTransaction(this.db, () => repo.pruneSessionPages(this.db, before, now.toISOString()))
  }

  request(run: Run, target?: SessionReadTarget, priority = false): void {
    const active = run.status === 'running' || run.status === 'starting'
    const sig = !active ? `${run.status}:${run.sessionId}:${run.sessionLogPath ?? ''}:${run.stdoutLogPath}` : null
    if (!priority && target === undefined && sig !== null && this.absentFinished.get(run.id) === sig) return
    const resolved = target ?? sessionReadTarget(this.db, run)
    const state = this.enqueue(run, resolved, run.status === 'running', priority)
    if (state === 'absent' && sig !== null) {
      const settledAt = Date.parse(run.endedAt ?? run.startedAt)
      if (Number.isFinite(settledAt) && Date.now() - settledAt >= ABSENT_SETTLE_MS) {
        this.absentFinished.set(run.id, sig)
      }
    } else if (state !== 'absent') {
      this.absentFinished.delete(run.id)
    }
  }

  /** Auxiliary conversations share the durable reader, without deriving task state or evidence. */
  requestAuxiliary(target: SessionReadTarget, running: boolean): void {
    this.enqueue(null, target, running, true)
  }

  private enqueue(run: Run | null, target: SessionReadTarget, running: boolean, priority: boolean): 'absent' | 'unchanged' | 'queued' {
    if (this.stopped) return 'unchanged'
    const key = sessionKey(target)
    const stamp = snapshotStamp(target.logPath)
    const saved = repo.getSessionIndex(this.db, key)
    // A native conversation owns chat history. Its temporary console preview must not become
    // a second durable transcript. Old saved pages remain readable for compatibility.
    if (target.awaitingStructured && isRuntimeOutput(target.logPath)) {
      if (this.previewStamps.get(key) !== stamp) {
        this.previewStamps.set(key, stamp)
        this.emit('indexed', key, run?.taskId)
      }
      if (stamp === '-|-') {
        this.previewStamps.delete(key)
        return 'absent'
      }
      return 'unchanged'
    }
    // Existing chat survives retiring legacy receipts; do not replace it with a shortened copy.
    if (run && !['running', 'starting'].includes(run.status) && saved && target.mode === 'stdout' &&
      isRuntimeOutput(target.logPath) && !isOutputSnapshot(target.logPath)) return 'unchanged'
    const rederive = saved && saved.evidenceVersion !== DERIVATION_VERSION
    if (stamp === '-|-' && !rederive) return 'absent'
    if (saved?.stamp === stamp && !rederive) {
      if (!running) this.readers.delete(key)
      return 'unchanged'
    }
    // Whether the run is a row now, so the read can tell a run deleted while it waited from one that never was one.
    const job = { run, target, running, recorded: run !== null && repo.getRun(this.db, run.id) !== null }
    if (priority) this.pending = new Map([[key, job], ...[...this.pending].filter(([other]) => other !== key)])
    else this.pending.set(key, job)
    this.schedule()
    return 'queued'
  }

  private schedule(): void {
    if (!this.work && !this.stopped && this.pending.size) {
      // The first read must return before any history parsing begins.
      this.work = yieldToApp().then(() => this.drain()).finally(() => {
        this.work = null
        // A reader can enqueue its next page after indexed fires but before drain's promise settles.
        this.schedule()
      })
    }
  }

  async settled(): Promise<void> { await this.work }

  openPage(target: SessionReadTarget): SessionSnapshot {
    const saved = repo.getSessionIndex(this.db, sessionKey(target))
    const stamp = snapshotStamp(target.logPath)
    // Only streams have a readable tail. Keep the last good page while a store reloads.
    if (saved && stamp !== '-|-' && saved.stamp !== stamp && !readsWholeStore(target.mode, target.logPath)) {
      return this.preview(target)
    }
    return this.page(target)
  }

  async ready(key: string): Promise<void> {
    if (!this.pending.has(key) && this.activeKey !== key) return
    await new Promise<void>((resolve, reject) => {
      const cleanup = (): void => { this.off('indexed', done); this.off('failed', failed) }
      const done = (completed: string): void => { if (completed === key) { cleanup(); resolve() } }
      const failed = (completed: string, error: Error): void => { if (completed === key) { cleanup(); reject(error) } }
      this.on('indexed', done)
      this.on('failed', failed)
    })
  }

  stop(): void {
    this.stopped = true
    for (const key of new Set([...this.pending.keys(), ...(this.activeKey ? [this.activeKey] : [])])) {
      this.emit('failed', key, new Error('Session indexing stopped'))
    }
    this.pending.clear()
    this.readers.clear()
    this.previewStamps.clear()
    this.absentFinished.clear()
  }

  page(target: SessionReadTarget, end?: number, count = SESSION_PAGE): SessionSnapshot {
    const key = sessionKey(target)
    const saved = repo.getSessionIndex(this.db, key)
    if (!saved) return this.preview(target)
    const last = Math.min(saved.total, end ?? saved.total)
    const first = Math.max(0, last - count)
    return {
      sessionId: target.sessionId, logPath: target.logPath, exists: true, title: saved.title,
      messages: repo.readSessionMessages(this.db, key, saved.generation, first, last - first),
      totalMessages: saved.total, hasMore: first > 0, hasNewer: last < saved.total,
      first, last, generation: saved.generation, indexing: false,
      ...(saved.prunedAt ? { prunedAt: saved.prunedAt } : {})
    }
  }

  image(target: SessionReadTarget, id: string): string | null {
    return repo.readSessionImage(this.db, sessionKey(target), id)
  }

  private preview(target: SessionReadTarget): SessionSnapshot {
    let messages: SessionMessage[] = []
    let exists = false
    let more = false
    let title: string | null = null
    const parser = newParser(target.mode, target.logPath, sessionKey(target))
    if (!isStoreParser(parser)) {
      let fd: number | undefined
      try {
        const size = statSync(target.logPath).size
        exists = true
        const start = Math.max(0, size - PREVIEW_BYTES)
        more = start > 0
        fd = openSync(target.logPath, 'r')
        const bytes = Buffer.allocUnsafe(size - start)
        const read = readSync(fd, bytes, 0, bytes.length, start)
        let text = bytes.subarray(0, read).toString('utf8')
        // A tail can start inside a UTF-8 sequence or a JSON line. Only complete records count.
        if (start > 0) { const newline = text.indexOf('\n'); text = newline < 0 ? '' : text.slice(newline + 1) }
        if (target.mode === 'stdout') messages = stdoutToMessages(text)
        else {
          parser.pushLines(text.split('\n').slice(0, -1))
          messages = parser.messages
          title = parser.title
          this.saveImages(sessionKey(target), parser, messages)
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('Session preview failed', error)
      } finally { if (fd !== undefined) closeSync(fd) }
    } else {
      try { exists = statSync(target.logPath).isFile() } catch { /* The CLI may not have created it yet. */ }
    }
    return {
      sessionId: target.sessionId, logPath: target.logPath, exists, title,
      messages: messages.slice(-SESSION_PAGE).map(message => ({ ...message, id: `preview:${message.id}` })),
      totalMessages: messages.length, hasMore: more || messages.length > SESSION_PAGE,
      hasNewer: false, indexing: exists, generation: 'preview'
    }
  }

  private async drain(): Promise<void> {
    while (!this.stopped && this.pending.size) {
      const [key, job] = this.pending.entries().next().value!
      this.pending.delete(key)
      this.activeKey = key
      try { await this.ingest(key, job.run, job.target, job.running, job.recorded) }
      catch (error) {
        this.readers.delete(key)
        if (!this.stopped) console.warn('Session indexing failed', error)
        this.emit('failed', key, error)
      }
      this.activeKey = null
    }
  }

  private async ingest(key: string, run: Run | null, target: SessionReadTarget, running: boolean, recorded = false): Promise<void> {
    /*
     * Deleting a task releases its conversations (`repo.releaseSessionKeys`), and a read still
     * queued or under way would write them straight back with nothing left to remove them. Whoever
     * else wants the log asks for it on their own.
     */
    const deleted = (): boolean => recorded && run !== null && !repo.getRun(this.db, run.id)
    if (deleted()) {
      this.readers.delete(key)
      this.emit('indexed', key, run?.taskId)
      return
    }
    const stamp = snapshotStamp(target.logPath)
    const saved = repo.getSessionIndex(this.db, key)
    if (saved && saved.evidenceVersion !== DERIVATION_VERSION) {
      /*
       * Re-reading is how a corrected rule reaches what is already recorded, so it has to be
       * able to take something away: a Pull Request the old rule filed as this task's work
       * stays on the task forever if re-reading can only add. Only when there is something to
       * re-derive from - resetting against no durable messages would leave the task with nothing.
       */
      if (run && saved.total > 0 && !this.rederived.has(run.taskId)) {
        this.rederived.add(run.taskId)
        for (const derivation of this.derivations) derivation.reset?.(this.db, run.taskId)
      }
      // Re-derive from durable messages in bounded batches, even if the original log
      // is gone. A changed rule must not require parsing all history again.
      for (let start = 0; start < saved.total; start += SESSION_PAGE) {
        if (this.stopped) return
        const messages = repo.readSessionMessages(this.db, key, saved.generation, start, SESSION_PAGE)
        inTransaction(this.db, () => this.derive(run, { key, generation: saved.generation, start, messages }))
        await yieldToApp()
      }
      if (this.stopped) return
      repo.finishSessionEvidence(this.db, key, DERIVATION_VERSION)
    }
    if (stamp === '-|-' || repo.getSessionIndex(this.db, key)?.stamp === stamp) {
      // Another queued read may already have indexed this version. Every waiter still needs completion.
      this.emit('indexed', key, run?.taskId)
      return
    }
    const stat = statSync(target.logPath)
    let reader = this.readers.get(key)
    // A reader continues the pages it wrote. Once those were released, what it remembers is a tail with no beginning.
    const released = reader && reader.offset > 0 && repo.getSessionIndex(this.db, key)?.generation !== reader.generation
    if (!reader || released || target.mode === 'stdout' && isRuntimeOutput(target.logPath) || reader.inode !== stat.ino || reader.offset > stat.size ||
        (reader.offset === stat.size && !isStoreParser(reader.parser))) {
      const generation = randomUUID()
      const buffer = new IndexedMessages(ordinal => repo.readSessionMessages(this.db, key, generation, ordinal, 1)[0])
      reader = { parser: newParser(target.mode, target.logPath, key, buffer), buffer, offset: 0, inode: stat.ino,
        decoder: new StringDecoder('utf8'), partial: '', generation }
    }
    this.readers.delete(key)
    this.readers.set(key, reader)
    // Running sessions keep only parser metadata and incomplete input. Their completed bodies live in SQLite.
    const { parser, generation, buffer: messageBuffer } = reader
    const persist = async (from: number, messages: SessionMessage[]): Promise<void> => {
      if (from < 0) return
      for (let start = from; start < messages.length; start += SESSION_PAGE) {
        if (this.stopped) return
        const batch = messages.slice(start, start + SESSION_PAGE)
        inTransaction(this.db, () => {
          repo.writeSessionMessages(this.db, key, generation, start, batch)
          this.saveImages(key, parser, batch)
          // Derivation happens at ingestion, never while assembling a screen.
          this.derive(run, { key, generation, start, messages: batch })
        })
        await yieldToApp()
      }
    }
    const persistChanges = async (): Promise<void> => {
      const changes = messageBuffer.takeChanges()
      for (let start = 0; start < changes.length; start += SESSION_PAGE) {
        if (this.stopped) return
        const batch = changes.slice(start, start + SESSION_PAGE)
        const messages = batch.map(entry => entry.message)
        inTransaction(this.db, () => {
          for (const entry of batch) {
            repo.writeSessionMessages(this.db, key, generation, entry.index, [entry.message])
            this.derive(run, { key, generation, start: entry.index, messages: [entry.message] })
          }
          this.saveImages(key, parser, messages)
        })
        await yieldToApp()
      }
    }
    if (target.mode === 'stdout' && isRuntimeOutput(target.logPath)) {
      // Snapshots replace each other, so never treat a changed tail as appended conversation.
      const snapshot = outputSnapshot(target.logPath).toString('utf8')
      if (!isStoreParser(parser) && parser.pushChunk) parser.pushChunk(snapshot)
      await persistChanges()
      reader.offset = stat.size
    } else if (isStoreParser(parser)) {
      const result = parser.reload(target.logPath, target.sessionId)
      if (!result.readSucceeded) {
        this.emit('failed', key, new Error('Session store is temporarily unreadable'))
        return
      }
      /*
       * One store holds every session, so a session the CLI deleted does not make the store go
       * away - it reads back as empty. A conversation never shrinks to nothing, so that is the
       * session being gone, and the pages already here are the only copy of it.
       */
      const known = repo.getSessionIndex(this.db, key)
      if (parser.messages.length === 0 && known && known.total > 0) {
        this.readers.delete(key)
        this.emit('indexed', key, run?.taskId)
        return
      }
      /*
       * The store changes whenever any of its sessions does. A session retention emptied that
       * has nothing newer than when it last changed has not gone on - reading it back in would
       * undo the retention every time another conversation moved.
       */
      const last = lastEntryAt(parser.messages)
      if (known?.prunedAt && last && last <= known.updatedAt) {
        repo.markSessionStamp(this.db, key, stamp)
        this.readers.delete(key)
        this.emit('indexed', key, run?.taskId)
        return
      }
      await persist(result.changedFromIndex, parser.messages)
      reader.offset = stat.size
    } else {
      const fd = openSync(target.logPath, 'r')
      try {
        const buffer = Buffer.allocUnsafe(CHUNK_BYTES)
        while (reader.offset < stat.size && !this.stopped) {
          const length = Math.min(buffer.length, stat.size - reader.offset)
          const read = readSync(fd, buffer, 0, length, reader.offset)
          if (!read) break
          reader.offset += read
          const chunk = reader.decoder.write(buffer.subarray(0, read))
          if (parser.pushChunk) {
            parser.pushChunk(chunk)
            await persistChanges()
          } else {
            const lines = chunk.split('\n')
            if (lines.length === 1) reader.partial += chunk
            else {
              lines[0] = reader.partial + lines[0]
              reader.partial = lines.pop() ?? ''
              parser.pushLines(lines)
              await persistChanges()
            }
          }
          await yieldToApp()
        }
      } finally { closeSync(fd) }
    }
    if (this.stopped) return
    const total = isStoreParser(parser) ? parser.messages.length : messageBuffer.length
    // A shared store changes whenever any of its sessions does; the session's own last entry says when it did.
    const updatedAt = (isStoreParser(parser) ? lastEntryAt(parser.messages) : '') || stat.mtime.toISOString()
    const kept = inTransaction(this.db, () => {
      repo.finishSessionIndex(this.db, key, {
        generation, stamp, title: parser.title, total, evidenceVersion: DERIVATION_VERSION, updatedAt
      })
      return !deleted() || repo.releaseSessionKeys(this.db, [key]) === 0
    })
    if (!running || !kept) this.readers.delete(key)
    this.emit('indexed', key, run?.taskId)
  }

  /** Hand one persisted page to every derivation. A task that is gone has nothing to file against. */
  private derive(run: Run | null, batch: SessionBatch): void {
    if (!run || this.derivations.length === 0 || !repo.getTask(this.db, run.taskId)) return
    for (const derivation of this.derivations) derivation.apply(this.db, run, batch)
  }

  private saveImages(key: string, parser: ReturnType<typeof newParser>, messages: SessionMessage[]): void {
    if (!parser.images) return
    for (const message of messages) for (const block of message.blocks) {
      const images = block.kind === 'image' ? [block.image] : block.kind === 'tool' ? block.tool.images : []
      for (const image of images) {
        const data = parser.images.get(image.id)
        if (data) {
          repo.writeSessionImage(this.db, key, image.id, data)
          parser.images.release(image.id)
        }
      }
    }
  }
}
