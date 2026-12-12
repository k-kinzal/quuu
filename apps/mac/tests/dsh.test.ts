import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { constants, zstdCompressSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DshSessionParser } from '../src/main/agent-adapters/dsh/parser.js'
import { dshProjectKey, encodeDshSegment } from '../src/main/agent-adapters/dsh/layout.js'
import { classifyDetachedDshResult, classifyDshResult } from '../src/main/agent-adapters/dsh/result.js'
import { adapterFor } from '../src/main/agent-adapters/registry.js'
import { promptAsValue, resumeInvocation } from '../src/main/agents/cli.js'
import * as repo from '../src/main/db/repo.js'
import { discoverSessions, startedByProgram } from '../src/main/import/adapters.js'
import { SessionImporter } from '../src/main/import/importer.js'
import { resetLivenessMemo } from '../src/main/import/liveness.js'
import { acceptsSessionId, expectedLogPath, readsWholeStore, resolveLogPath } from '../src/main/session/logAdapters.js'
import { canRecoverSessionId, findSessionId } from '../src/main/session/sessionIdentity.js'
import { sessionIdInStdout } from '../src/main/session/stdoutSessionId.js'
import { DEFAULT_SETTINGS } from '../src/main/settings/types.js'
import { isolateSessionDirs, memoryDb, releaseSessionDirs } from './helpers.js'

let root: string
let dshDir: string
let work: string

const jsonLine = (value: unknown): string => `${JSON.stringify(value)}\n`
const compressFrame = (text: string): Buffer =>
  zstdCompressSync(Buffer.from(text, 'utf8'), { params: { [constants.ZSTD_c_checksumFlag]: 1 } })

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'taskd-dsh-'))
  const dirs = isolateSessionDirs(root)
  dshDir = dirs.dsh
  work = join(root, 'work')
  mkdirSync(work, { recursive: true })
  resetLivenessMemo()
})

afterEach(() => {
  releaseSessionDirs()
  rmSync(root, { recursive: true, force: true })
})

function writeDshSession(
  sessionId: string,
  prompt: string,
  options: {
    cwd?: string
    title?: string
    origin?: 'subagent'
    ageMs?: number
    appendTornTail?: boolean
  } = {}
): string {
  const cwd = options.cwd ?? work
  const logPath = join(dshDir, dshProjectKey(cwd), encodeDshSegment(sessionId), 'session.v4.jsonl.zstd')
  mkdirSync(dirname(logPath), { recursive: true })

  const now = Date.now() - (options.ageMs ?? 0)
  const frame1 = compressFrame(
    [
      jsonLine({
        type: 'session',
        version: 4,
        id: sessionId,
        createdAt: now,
        cwd,
        isSeeded: false,
        delegationDepth: options.origin === 'subagent' ? 1 : 0,
        ...(options.origin ? { origin: options.origin } : {})
      }),
      jsonLine({
        type: 'model/selection',
        seq: 1,
        time: now + 10,
        data: { provider: 'localai', model: 'qwen4-35b-a3b', reasoningEffort: 'high' }
      }),
      jsonLine({
        type: 'user/message',
        seq: 2,
        time: now + 20,
        data: {
          id: 'u1',
          role: 'user',
          source: { kind: 'user' },
          content: [{ type: 'text', text: prompt }]
        },
        surfaceOp: 'append'
      }),
      // Injected workspace context must never appear as human input
      jsonLine({
        type: 'user/message',
        seq: 3,
        time: now + 21,
        data: {
          id: 'u-sys',
          role: 'user',
          source: { kind: 'time-context' },
          content: [{ type: 'text', text: 'Time sampled while preparing turn 1' }]
        },
        surfaceOp: 'append'
      }),
      jsonLine({
        type: 'user/message',
        seq: 4,
        time: now + 22,
        data: {
          id: 'u-rem',
          role: 'user',
          content: [{ type: 'text', text: '<system-reminder>Workspace rules</system-reminder>' }]
        },
        surfaceOp: 'append'
      }),
      ...(options.title
        ? [
            jsonLine({
              type: 'session/title',
              seq: 5,
              time: now + 25,
              data: { title: options.title, source: { kind: 'fallback' } }
            })
          ]
        : [])
    ].join('')
  )

  const frame2 = compressFrame(
    [
      jsonLine({
        type: 'assistant/message',
        seq: 6,
        time: now + 30,
        data: {
          turn: 1,
          step: 1,
          message: {
            id: 'a1',
            role: 'assistant',
            content: [{ type: 'reasoning', text: 'Checking probe.txt first' }]
          }
        }
      }),
      jsonLine({
        type: 'tool/call',
        seq: 7,
        time: now + 31,
        data: {
          turn: 1,
          step: 1,
          callId: 'call_1',
          name: 'read',
          arguments: JSON.stringify({ file_path: 'probe.txt' })
        }
      }),
      jsonLine({
        type: 'tool/result',
        seq: 8,
        time: now + 32,
        surfaceOp: 'append',
        data: {
          turn: 1,
          step: 1,
          message: {
            role: 'tool',
            toolCallId: 'call_1',
            source: { kind: 'tool', callId: 'call_1' },
            content: [{ type: 'text', text: 'ringo-6284' }],
            isError: false
          }
        }
      }),
      jsonLine({
        type: 'assistant/message',
        seq: 9,
        time: now + 40,
        data: {
          turn: 1,
          step: 2,
          message: {
            id: 'a2',
            role: 'assistant',
            content: [{ type: 'text', text: 'Done: ringo-6284' }]
          }
        }
      })
    ].join('')
  )

  // A truncated third Zstandard frame simulates a live mid-append write
  const torn = options.appendTornTail ? Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0x04, 0x00]) : Buffer.alloc(0)
  writeFileSync(logPath, Buffer.concat([frame1, frame2, torn]))
  const when = new Date(now)
  utimesSync(logPath, when, when)
  return logPath
}

describe('DSH session log parsing', () => {
  it('decodes concatenated zstd frames, keeps human prompts, folds tool results, and tracks model/cwd', () => {
    const path = writeDshSession('session-11111111-1111-1111-1111-111111111111', 'Read probe.txt', {
      title: 'Read probe.txt'
    })
    const parser = new DshSessionParser()
    const first = parser.reload(path, 'session-11111111-1111-1111-1111-111111111111')

    expect(first.readSucceeded).toBe(true)
    expect(first.changedFromIndex).toBe(0)
    expect(parser.title).toBe('Read probe.txt')

    // Only the human user prompt is kept; injected time-context and system-reminder are excluded
    const users = parser.messages.filter((m) => m.role === 'user')
    expect(users).toHaveLength(1)
    expect(users[0].blocks).toEqual([{ kind: 'text', text: 'Read probe.txt' }])
    expect(users[0].cwd).toBe(work)

    // Reasoning and tool call in turn 1 step 1 belong to the same assistant row
    const assistants = parser.messages.filter((m) => m.role === 'assistant')
    expect(assistants).toHaveLength(2)
    expect(assistants[0].model).toBe('qwen4-35b-a3b')
    expect(assistants[0].blocks.map((b) => b.kind)).toEqual(['thinking', 'tool'])
    const tool = assistants[0].blocks[1]
    expect(tool.kind === 'tool' && tool.tool.name).toBe('read')
    expect(tool.kind === 'tool' && tool.tool.target).toBe('probe.txt')
    expect(tool.kind === 'tool' && tool.tool.result).toBe('ringo-6284')
    expect(tool.kind === 'tool' && tool.tool.isError).toBe(false)
    expect(assistants[1].blocks).toEqual([{ kind: 'text', text: 'Done: ringo-6284' }])

    // Re-reading an unchanged file reports no diff
    expect(parser.reload(path, 'session-11111111-1111-1111-1111-111111111111')).toEqual({
      changedFromIndex: -1,
      readSucceeded: true
    })
  })

  it('tolerates a torn trailing zstd frame while preserving completed frames', () => {
    const path = writeDshSession('session-22222222-2222-2222-2222-222222222222', 'Check files', {
      appendTornTail: true
    })
    const parser = new DshSessionParser()
    const res = parser.reload(path, 'session-22222222-2222-2222-2222-222222222222')
    expect(res.readSucceeded).toBe(true)
    expect(parser.messages).toHaveLength(3)
  })
})

describe('DSH session layout and identity recovery', () => {
  it('uses whole-store reloads, refuses pre-assigned session IDs, and resolves logs by cwd or scan', () => {
    expect(acceptsSessionId('dsh')).toBe(false)
    expect(readsWholeStore('dsh')).toBe(true)
    expect(canRecoverSessionId('dsh')).toBe(true)

    const id = 'session-33333333-3333-3333-3333-333333333333'
    const logPath = writeDshSession(id, 'Inspect repo')
    expect(expectedLogPath('dsh', work, id)).toBe(logPath)
    expect(resolveLogPath('dsh', work, id)).toBe(logPath)
    // Scan still locates the session even when the caller passes another cwd
    expect(resolveLogPath('dsh', '/somewhere-else', id)).toBe(logPath)
  })

  it('extracts the session ID from headless --json stdout and recovers from disk as fallback', () => {
    const stdout = join(root, 'run.log')
    writeFileSync(
      stdout,
      [
        '# cmd: dsh --profile headless --json -- "hi"',
        jsonLine({ type: 'session', sessionId: 'session-44444444-4444-4444-4444-444444444444', cwd: work }).trim(),
        jsonLine({ type: 'status', phase: 'turn_start', turn: 1 }).trim()
      ].join('\n')
    )
    expect(sessionIdInStdout(stdout, 'dsh')).toBe('session-44444444-4444-4444-4444-444444444444')

    const startedAtMs = Date.now() - 10_000
    writeDshSession('session-55555555-5555-5555-5555-555555555555', 'Fallback recovery')
    expect(
      findSessionId('dsh', { cwd: work, startedAtMs, claimed: new Set<string>() })
    ).toBe('session-55555555-5555-5555-5555-555555555555')
  })

  it('escapes traversal segments safely', () => {
    expect(encodeDshSegment('..')).toBe('~002E~002E')
    expect(encodeDshSegment('a/b')).toBe('a~002Fb')
  })
})

describe('DSH external import, classification, and CLI invocation', () => {
  it('imports user sessions and skips subagent sessions', () => {
    const settings = { ...DEFAULT_SETTINGS, importHistoryDays: 30 }
    writeDshSession('session-66666666-6666-6666-6666-666666666666', 'User task', {
      ageMs: 60 * 60 * 1000
    })
    writeDshSession('session-77777777-7777-7777-7777-777777777777', 'Child task', {
      ageMs: 60 * 60 * 1000,
      origin: 'subagent'
    })

    const found = discoverSessions({ since: null, limit: 100 }).filter((s) => s.adapter === 'dsh')
    expect(found).toHaveLength(2)
    expect(startedByProgram(found.find((s) => s.sessionId.startsWith('session-7777'))?.entrypoint ?? null)).toBe(true)

    const db = memoryDb()
    const result = new SessionImporter(db).sync(settings)
    expect(result.createdTasks).toBe(1)
    expect(result.skipped).toBe(1)
    expect(repo.listTasks(db).map((t) => t.title)).toContain('User task')
    expect(repo.listAgents(db).map((a) => a.name)).toContain('DSH (external)')
    db.close()
  })

  it('classifies structured headless --json errors cleanly and treats limits as unstated scope', () => {
    const errorStream = [
      jsonLine({ type: 'session', sessionId: 'session-1', cwd: work }),
      jsonLine({
        type: 'final',
        sessionId: 'session-1',
        reason: { kind: 'error', error: { code: 'PROVIDER_ERROR', message: 'LocalAI unavailable' } },
        text: ''
      })
    ].join('')
    expect(
      classifyDshResult({
        exitCode: 1,
        signal: null,
        output: errorStream,
        limitPatterns: [],
        timedOut: false,
        canceled: false
      })
    ).toEqual({ kind: 'nonzero-exit', message: 'PROVIDER_ERROR: LocalAI unavailable' })

    const startupError = jsonLine({ type: 'error', message: '429 rate limit exceeded' })
    expect(classifyDetachedDshResult({ output: startupError, limitPatterns: [] }).kind).toBe('limit')
    expect(adapterFor('dsh').limitScope('429 rate limit exceeded')).toEqual({ kind: 'unstated' })
  })

  it('builds resume invocations and protects positional prompts with --', () => {
    expect(resumeInvocation({ command: 'dsh', sessionId: 'session-abc' })).toEqual({
      command: 'dsh',
      args: ['--profile', 'headless', '--session-id', 'session-abc'],
      cliName: 'DSH'
    })
    expect(
      promptAsValue('dsh', ['--profile', 'headless', '--json', '{{prompt}}'])
    ).toEqual(['--profile', 'headless', '--json', '--', '{{prompt}}'])
  })
})
