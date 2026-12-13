import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as yieldToApp } from 'node:timers/promises'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as repo from '../src/main/db/repo.js'
import { SessionIndex, sessionKey } from '../src/main/session/index.js'
import { attachSessionLog, sessionReadTarget } from '../src/main/session/sessionAttach.js'
import { SessionProjections } from '../src/main/session/projections.js'
import { isolateSessionDirs, makeAgent, makeProject, makeTask, memoryDb, occupy, releaseSessionDirs } from './helpers.js'

let dir: string
let db: ReturnType<typeof memoryDb>
let index: SessionIndex
let projections: SessionProjections
let runs: string[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'quuu-projections-'))
  isolateSessionDirs(dir)
  db = memoryDb()
  index = new SessionIndex(db)
  projections = new SessionProjections(db, index)
  const agent = makeAgent(db, { name: 'fixture' })
  const project = makeProject(db, { name: 'fixture', path: dir, targetId: agent })
  runs = Array.from({ length: 8 }, (_, i) => {
    const task = makeTask(db, project, `Task ${i}`)
    const id = occupy(db, task, agent)
    repo.updateRun(db, id, { status: i === 0 ? 'running' : 'succeeded' })
    return id
  })
})

afterEach(() => {
  projections.stop()
  index.stop()
  if (db.isOpen) db.close()
  releaseSessionDirs()
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

it('returns before discovery, prioritizes live work and lets the app respond between historical runs', async () => {
  const request = vi.spyOn(index, 'request').mockImplementation(() => {})
  const work = projections.refresh()
  expect(request).not.toHaveBeenCalled()
  expect(projections.refresh()).toBe(work)
  await yieldToApp()
  expect(request.mock.calls.map(([run]) => run.id)).toEqual([runs[0]])
  await work
  expect(request).toHaveBeenCalledTimes(runs.length)
})

it('checks active and changed runs each round, and unchanged history only once a minute', async () => {
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  const request = vi.spyOn(index, 'request').mockImplementation(() => {})
  await projections.refresh()
  request.mockClear()
  repo.updateRun(db, runs[1], { sessionLogPath: join(dir, 'relocated.jsonl') })
  now += 5000
  await projections.refresh()
  expect(request.mock.calls.map(([run]) => run.id).sort()).toEqual([runs[0], runs[1]].sort())
  request.mockClear()
  now += 60_000
  await projections.refresh()
  expect(request).toHaveBeenCalledTimes(runs.length)
})

it('uses current run data after yielding and does not recreate a deleted task', async () => {
  const request = vi.spyOn(index, 'request').mockImplementation(() => {})
  const work = projections.refresh()
  await yieldToApp()
  const removed = repo.getRun(db, runs[1])!
  repo.deleteTask(db, removed.taskId)
  repo.updateRun(db, runs[2], { sessionId: 'rebound' })
  await work
  expect(request.mock.calls.some(([run]) => run.id === runs[1])).toBe(false)
  expect(request.mock.calls.find(([run]) => run.id === runs[2])?.[0].sessionId).toBe('rebound')
})

it.each([false, true])('stops discovery before the database closes, including before its first turn (%s)', async started => {
  const request = vi.spyOn(index, 'request').mockImplementation(() => {})
  const work = projections.refresh()
  if (started) await yieldToApp()
  projections.stop()
  db.close()
  await work
  await projections.refresh()
  expect(request).toHaveBeenCalledTimes(started ? 1 : 0)
})

it('keeps finished indexed runs bound without rescanning provider trees after the CLI deletes old logs', async () => {
  const log = join(dir, 'archived-session.jsonl')
  writeFileSync(log, JSON.stringify({ type: 'assistant', uuid: 'm1', message: { content: [{ type: 'text', text: 'Kept' }] } }) + '\n')
  const updated = repo.updateRun(db, runs[1], {
    status: 'succeeded',
    endedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
    sessionLogPath: log
  })
  const target = sessionReadTarget(db, updated)
  index.request(updated, target, true)
  await index.ready(sessionKey(target))

  // Simulate the provider pruning its old log file on disk.
  rmSync(log)
  const reattached = attachSessionLog(db, updated)
  expect(reattached.sessionLogPath).toBe(log)
  expect(index.page(target).messages).toHaveLength(1)

  // Periodic background probes remember settled absent runs and skip re-probing them until state changes or priority is requested.
  const settled = repo.updateRun(db, runs[2], {
    status: 'failed',
    endedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
    sessionLogPath: null
  })
  const getRunSpy = vi.spyOn(repo, 'getSessionIndex')
  index.request(settled)
  const firstCalls = getRunSpy.mock.calls.length
  expect(firstCalls).toBeGreaterThan(0)
  getRunSpy.mockClear()
  index.request(settled)
  expect(getRunSpy).not.toHaveBeenCalled()
  // Explicit priority lookup (e.g. opening the conversation view) still checks live.
  index.request(settled, undefined, true)
  expect(getRunSpy).toHaveBeenCalled()
})
