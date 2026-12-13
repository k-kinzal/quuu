import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import * as repo from '../src/main/db/repo.js'
import { discoverSessions } from '../src/main/import/adapters.js'
import { readConversationTail } from '../src/main/mobile-sync/sessionText.js'
import { SessionHistory } from '../src/main/session/history.js'
import { SessionIndex } from '../src/main/session/index.js'
import { lastWrittenMs, resolveLogPath } from '../src/main/session/logAdapters.js'
import { discoverSessionLog } from '../src/main/session/sessionAttach.js'
import { SessionView } from '../src/main/session/view.js'
import { isolateSessionDirs, makeAgent, makeProject, makeTask, memoryDb, releaseSessionDirs, sessioned } from './helpers.js'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite')
let root: string
let store: string
let writer: InstanceType<typeof DatabaseSync>
let db: ReturnType<typeof memoryDb>
let runId: string
let sessionId: string
let index: SessionIndex
let history: SessionHistory
const prompt = '  音楽の設定を確認してください。\n'
const question = { role: 'user', content: [{ type: 'text', text: `<timestamp>now</timestamp>\n<user_query>\n${prompt}\n</user_query>` }] }
const call = { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'id', toolName: 'Shell', args: { command: 'pwd' } }] }
const answer = { role: 'assistant', content: [{ type: 'text', text: '確認しました。' }] }

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'quuu-grok-'))
  const dirs = isolateSessionDirs(root)
  db = memoryDb()
  const agentId = makeAgent(db, { name: 'Grok', command: 'grok', logAdapter: 'grok' })
  const projectId = makeProject(db, { name: 'Fixture', targetId: agentId })
  const taskId = makeTask(db, projectId, prompt)
  runId = sessioned(db, taskId, agentId, 'review', { stdoutLogPath: join(root, 'gone.log') })
  sessionId = repo.getRun(db, runId)!.sessionId
  store = join(dirs.grok, sessionId, 'session.sqlite')
  mkdirSync(dirname(store), { recursive: true })
  writeFileSync(join(dirname(store), 'meta.json'), JSON.stringify({
    sessionId, workspacePaths: [root], createdAtMs: Date.now(), title: 'Check music settings'
  }))
  writer = new DatabaseSync(store)
  writer.exec(`PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;
    CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB);
    CREATE TABLE cursorDiskKV (key TEXT PRIMARY KEY, value BLOB)`)
  index = new SessionIndex(db)
  history = new SessionHistory(db, index)
})

afterEach(async () => {
  index.stop()
  await index.settled()
  db.close()
  writer.close()
  releaseSessionDirs()
  rmSync(root, { recursive: true, force: true })
})

function blob(bytes: Buffer): Buffer {
  const id = createHash('sha256').update(bytes).digest()
  writer.prepare('INSERT OR IGNORE INTO cursorDiskKV VALUES (?, ?)').run('agentKv:blob:' + id.toString('hex'), bytes)
  return id
}

// Grok 2 stores the ordered references in root field 1. Older roots and unrelated blobs remain.
function publish(messages: unknown[], id = sessionId): void {
  const refs = messages.map(message => Buffer.concat([Buffer.from([10, 32]), blob(Buffer.from(JSON.stringify(message)))]))
  const latestRootBlobIdHex = blob(Buffer.concat(refs)).toString('hex')
  writer.prepare('INSERT OR REPLACE INTO ItemTable VALUES (?, ?)').run('agentHost:sessionManifest', JSON.stringify({ sessionId: id, latestRootBlobIdHex }))
}

it('recovers an already finished Grok run from its current root without stdout or a rerun', async () => {
  publish([{ role: 'assistant', content: [{ type: 'text', text: 'obsolete' }] }])
  publish([
    { role: 'user', content: '<user_info>\ncontext\n</user_info>' },
    question, call, { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'id', result: '/tmp' }] },
    { role: 'user', content: '<system-reminder>\nBackground task finished\n</system-reminder>' }, answer
  ])
  const page = await history.page({ runId })
  expect(page.exists).toBe(true)
  expect(page.messages).toMatchObject([
    { role: 'user', blocks: [{ kind: 'text', text: prompt }] },
    { role: 'assistant', blocks: [{ kind: 'tool', tool: { name: 'Shell', result: '/tmp' } }] },
    { role: 'assistant', blocks: [{ kind: 'text', text: '確認しました。' }] }
  ])
  expect(repo.getRun(db, runId)).toMatchObject({ sessionId, sessionLogPath: store, status: 'succeeded' })
  const view = new SessionView(db, index)
  try {
    expect(view.loadSession(runId).messages).toEqual(page.messages)
  } finally { view.closeSession() }
  expect(readConversationTail(store, 'grok', sessionId, 1, 1000, 1000).messages).toMatchObject([{ text: '確認しました。' }])
})

it('picks up WAL-only changes and preserves indexed answers during incomplete or mismatched reads', async () => {
  publish([question])
  writer.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  expect((await history.page({ runId })).total).toBe(1)
  const before = statSync(store).mtimeMs
  publish([question, answer])
  expect(statSync(store).mtimeMs).toBe(before)
  expect((await history.page({ runId })).total).toBe(2)
  publish([question], 'other')
  await expect(history.page({ runId })).rejects.toThrow(/unreadable/)
  publish([question, call])
  writer.prepare('DELETE FROM cursorDiskKV WHERE key = ?').run('agentKv:blob:' + createHash('sha256').update(JSON.stringify(call)).digest('hex'))
  await expect(history.page({ runId })).rejects.toThrow(/unreadable/)
  expect(index.openPage({ sessionId, logPath: store, mode: 'grok', awaitingStructured: false }).totalMessages).toBe(2)
})

it('discovers the new layout by workspace and human prompt and follows WAL notifications', () => {
  publish([question, answer])
  const run = { ...repo.getRun(db, runId)!, cwd: root, promptPreview: prompt, sessionId: 'provisional' }
  expect(discoverSessionLog(db, run)).toEqual({ sessionId, logPath: store })
  expect(discoverSessionLog(db, { ...run, cwd: join(root, 'other') })).toBeNull()
  expect(discoverSessionLog(db, { ...run, promptPreview: '確認しました。' })).toBeNull()
  const sessions = discoverSessions({ since: null, limit: 5, changedByAdapter: new Map([['grok', new Set([join(sessionId, 'session.sqlite-wal')])]]) })
  expect(sessions).toMatchObject([{ sessionId, cwd: root, logPath: store, title: 'Check music settings' }])
  expect(lastWrittenMs('grok', store)).toBeGreaterThanOrEqual(statSync(store + '-wal').mtimeMs)
  writeFileSync(join(dirname(store), 'grok-headless'), '')
  const skipped: string[] = []
  expect(discoverSessions({ since: null, limit: 5, onProgram: () => skipped.push('program') })).toEqual([])
  expect(skipped).toHaveLength(1)
})

it('continues to index the legacy JSONL history alongside a new store', async () => {
  publish([question, answer])
  const legacy = join(dirname(dirname(store)), encodeURIComponent('/tmp'), 'old', 'chat_history.jsonl')
  mkdirSync(dirname(legacy), { recursive: true })
  writeFileSync(legacy, JSON.stringify({ type: 'assistant', content: 'old result' }) + '\n')
  repo.updateRun(db, runId, { sessionId: 'old' })
  expect(resolveLogPath('grok', '/tmp', 'old')).toBe(legacy)
  expect((await history.page({ runId })).messages).toMatchObject([{ blocks: [{ text: 'old result' }] }])
})
