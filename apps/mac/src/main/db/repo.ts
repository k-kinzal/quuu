import type { RemoteRunner, RemoteJob, RunnerWorkspace } from '../runners/types.js'
import type { HookEvent } from '../hooks/types.js'
import type { StoredHookRun } from '../hooks/stored.js'
import { afterCommit, inTransaction } from './database.js'
import type { LogAdapter } from '../agents/cliAdapter.js'
import type { Agent, AgentCooldown, AgentGroup, AgentGroupInput, AgentInput, GroupStrategy, RunTargetKind } from '../agents/types.js'
import type { TaskRule, TaskRuleInput } from '../automation/conditions.js'
import type { Run, RunErrorKind, RunKind, RunOutcome } from '../execution/types.js'
import { isBuiltInProject, QUUU_PROJECT_ID, type Project, type ProjectInput } from '../projects/types.js'
import type { CommitIdentityMode } from '../settings/identity.js'
import type { PullRequestPromptMode } from '../settings/pullRequestPrompts.js'
import type { AppSettings } from '../settings/types.js'
import { DEFAULT_SETTINGS } from '../settings/types.js'
import { dependencyCleared, orderTasks, wouldCycle as wouldCycleIn } from '../tasks/ordering.js'
import type { DependsMode, Priority, RecordSource, RunStatus, TaskStatus } from '../tasks/status.js'
import { ACTIVE_RUN_STATUSES, HOLDING_PRIORITY } from '../tasks/status.js'
import type { Task, TaskDependency, TaskInput, TaskPatch } from '../tasks/types.js'

import type { SyncOutcome, SyncReceipt } from '../mobile-sync/protocol.js'
import type { SessionMessage } from '../session/types.js'
import type { ReportStatus, StoredReport, StoredProjectReport } from '../report/types.js'
import type { ObservedCommit, ReviewEvidence, ReviewSnapshot, VerifiedPullRequest } from '../review/types.js'
import { b2i, i2b, newId, nowIso, parseJson } from '../util.js'
import type { Db } from './database.js'
import type { AssistantCheck, AssistantProposal, AssistantTurn } from '../assistant/types.js'
import { createHash } from 'node:crypto'

type Row = Record<string, unknown>

// Match String.trim(), so whitespace-only assistant output cannot become a reply or unread mark.
const ASSISTANT_TEXT = "TRIM(json_extract(block.value, '$.text'), char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))"

export interface SessionIndexRecord {
  stamp: string
  generation: string
  title: string | null
  total: number
  evidenceVersion: number
  /** When the session last changed. Retention measures its age from here. */
  updatedAt: string
  /** When retention removed the pages. null while they are kept. */
  prunedAt?: string | null
}

export function getSessionIndex(db: Db, key: string): SessionIndexRecord | null {
  const row = db.prepare('SELECT * FROM session_indexes WHERE log_key = ?').get(key) as Row | undefined
  return row ? { stamp: s(row.stamp), generation: s(row.generation), title: sn(row.title), total: n(row.total), evidenceVersion: n(row.evidence_version), updatedAt: s(row.updated_at), prunedAt: sn(row.pruned_at) } : null
}

export function writeSessionMessages(db: Db, key: string, generation: string, start: number, messages: SessionMessage[]): void {
  const insert = db.prepare('INSERT OR REPLACE INTO session_messages (log_key, generation, ordinal, message) VALUES (?, ?, ?, ?)')
  messages.forEach((message, i) => insert.run(key, generation, start + i, JSON.stringify(message)))
}

export function readSessionMessages(db: Db, key: string, generation: string, start: number, limit: number): SessionMessage[] {
  return (db.prepare('SELECT message FROM session_messages WHERE log_key = ? AND generation = ? AND ordinal >= ? ORDER BY ordinal LIMIT ?')
    .all(key, generation, start, limit) as Row[]).map(row => JSON.parse(s(row.message)) as SessionMessage)
}

export function finishSessionIndex(db: Db, key: string, record: SessionIndexRecord): void {
  db.prepare(`INSERT OR REPLACE INTO session_indexes (log_key, stamp, generation, title, total, evidence_version, updated_at, pruned_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`)
    .run(key, record.stamp, record.generation, record.title, record.total, record.evidenceVersion, record.updatedAt)
  db.prepare('DELETE FROM session_messages WHERE log_key = ? AND (generation <> ? OR ordinal >= ?)').run(key, record.generation, record.total)
  db.prepare('DELETE FROM session_workdirs WHERE log_key = ? AND (generation <> ? OR ordinal >= ?)').run(key, record.generation, record.total)
}

const SESSION_TABLES = ['session_indexes', 'session_messages', 'session_images', 'session_workdirs'] as const

/**
 * Move every session materialized under a retired parser version onto the current one.
 *
 * A parser that learned to read something new gets a new version, and with it a new key, so its
 * sessions are read again from the log. But the CLIs delete their own old logs, and for those
 * the pages are the only copy left: dropping them lost the conversation for good. So the pages
 * move to the current key with an empty stamp - a log that still exists differs from it and is
 * read again under the new parser, replacing them; a log that is gone leaves them as they are.
 *
 * @param current the parser version each adapter reads with now. A session whose adapter is not
 * here any more can never be opened again, and neither can one the current key already holds.
 */
export function carryRetiredSessionIndexes(db: Db, current: Map<string, string>): { carried: number; dropped: number } {
  let carried = 0
  let dropped = 0
  const keys = (db.prepare('SELECT log_key FROM session_indexes').all() as Row[]).map(row => s(row.log_key))
  const known = new Set(keys)
  for (const key of keys) {
    const match = /^([^:]*):([^:]*):(.*)$/s.exec(key)
    const version = match ? current.get(match[2]) : undefined
    if (match && version === match[1]) continue
    const next = match && version !== undefined ? `${version}:${match[2]}:${match[3]}` : null
    if (next && !known.has(next)) {
      for (const table of SESSION_TABLES) db.prepare(`UPDATE ${table} SET log_key = ? WHERE log_key = ?`).run(next, key)
      db.prepare("UPDATE session_indexes SET stamp = '' WHERE log_key = ?").run(next)
      known.add(next)
      carried++
    } else {
      for (const table of SESSION_TABLES) db.prepare(`DELETE FROM ${table} WHERE log_key = ?`).run(key)
      dropped++
    }
    known.delete(key)
  }
  // Pages or images left under a key with no index row are unreachable: nothing names them.
  for (const table of SESSION_TABLES.slice(1)) {
    const remove = db.prepare(`DELETE FROM ${table} WHERE log_key = ?`)
    if (table === 'session_images') {
      // Images are keyed by id, unlike the paged tables below. Read keys, never image bytes.
      const keys = db.prepare(`SELECT DISTINCT log_key FROM ${table}`).all() as Row[]
      for (const row of keys) if (!known.has(s(row.log_key))) remove.run(s(row.log_key))
      continue
    }
    // Seek once per session through the primary index. Even DISTINCT would walk every
    // message's index entry; a direct NOT IN delete also reads gigabytes of message bodies.
    const next = db.prepare(`SELECT log_key FROM ${table} WHERE log_key > ? ORDER BY log_key LIMIT 1`)
    let row = db.prepare(`SELECT log_key FROM ${table} ORDER BY log_key LIMIT 1`).get()
    while (row) {
      const key = s(row.log_key)
      if (!known.has(key)) remove.run(key)
      row = next.get(key)
    }
  }
  return { carried, dropped }
}

/**
 * Remove the conversation of every session that has not changed since `before`.
 *
 * The index row stays, marked, so an unchanged log is not read straight back in and the screen can
 * say why the conversation is empty. The working directories stay too: they are a few rows, and
 * the review and the terminal still open where the agent worked. What the pages filed against the
 * task (commits, Pull Requests) lives on the task and is not touched.
 */
export function pruneSessionPages(db: Db, before: string, now: string): number {
  const expired = "SELECT log_key FROM session_indexes WHERE pruned_at IS NULL AND updated_at <> '' AND updated_at < ?"
  db.prepare(`DELETE FROM session_messages WHERE log_key IN (${expired})`).run(before)
  db.prepare(`DELETE FROM session_images WHERE log_key IN (${expired})`).run(before)
  return Number(db.prepare(`UPDATE session_indexes SET total = 0, pruned_at = ?
    WHERE pruned_at IS NULL AND updated_at <> '' AND updated_at < ?`).run(now, before).changes)
}

/** A log as a row names it: where it is, and which of its sessions. */
interface SessionLogRef { path: string | null; sessionId: string | null }

/**
 * How a session key ends for each log: its path, or `path:sessionId` where one store holds every
 * session (`sessionKey` in `session/index.ts`). The parser version and adapter in front of it say
 * how the log was read, not which log it is, so they take no part in telling logs apart.
 */
function sessionLogNames(refs: SessionLogRef[]): Set<string> {
  const names = new Set<string>()
  for (const { path, sessionId } of refs) {
    if (!path) continue
    names.add(path)
    if (sessionId) names.add(`${path}:${sessionId}`)
  }
  return names
}

function sessionLogName(key: string): string {
  return /^[^:]*:[^:]*:(.*)$/s.exec(key)?.[1] ?? key
}

function runSessionLogs(db: Db, where = '1', ...params: string[]): SessionLogRef[] {
  const rows = db.prepare(`SELECT session_id, session_log_path, stdout_log_path FROM runs WHERE ${where}`).all(...params) as Row[]
  return rows.flatMap(row => [row.session_log_path, row.stdout_log_path].map(path => ({ path: sn(path), sessionId: sn(row.session_id) })))
}

function hookSessionLogs(db: Db, where = '1', ...params: string[]): SessionLogRef[] {
  const rows = db.prepare(`SELECT json_extract(data, '$.sessionId') AS session_id, json_extract(data, '$.sessionLogPath') AS session_log_path,
    json_extract(data, '$.logPath') AS log_path FROM hook_runs WHERE ${where}`).all(...params) as Row[]
  return rows.flatMap(row => [row.session_log_path, row.log_path].map(path => ({ path: sn(path), sessionId: sn(row.session_id) })))
}

/**
 * Remove the saved conversations among `keys` that nothing can open any more. Returns how many went.
 *
 * Pages hang off a log, not a task, so nothing takes them along when the task goes. A log is
 * still wanted while a run, a hook's history or a report names it: a hook or a report reads through
 * the same index without ever being a run, and its conversation outlives the task it was about.
 *
 * Unlike retention the index row goes too. A conversation whose task is gone has no screen left
 * to explain an empty pane on, and nothing left that would read its log back in.
 */
export function releaseSessionKeys(db: Db, keys: string[]): number {
  if (keys.length === 0) return 0
  const reports = listOutputReports(db).flatMap(report => [report.logPath, report.conversation?.sessionLogPath]
    .map(path => ({ path: path ?? null, sessionId: report.conversation?.sessionId ?? null })))
  const held = sessionLogNames([...runSessionLogs(db), ...hookSessionLogs(db), ...reports])
  const free = keys.filter(key => !held.has(sessionLogName(key)))
  if (free.length === 0) return 0
  // One statement per table: images have no index on the key, so each statement walks them once.
  const list = JSON.stringify(free)
  for (const table of SESSION_TABLES) db.prepare(`DELETE FROM ${table} WHERE log_key IN (SELECT value FROM json_each(?))`).run(list)
  return free.length
}

/** Release the conversations of logs whose rows are being deleted. Call once those rows are gone. */
function releaseSessionLogs(db: Db, logs: SessionLogRef[]): number {
  const names = sessionLogNames(logs)
  if (names.size === 0) return 0
  const keys = (db.prepare('SELECT log_key FROM session_indexes').all() as Row[]).map(row => s(row.log_key))
  return releaseSessionKeys(db, keys.filter(key => names.has(sessionLogName(key))))
}

/** The directories one message recorded. Nothing is written for a message that recorded none. */
export function writeSessionWorkDirs(db: Db, key: string, generation: string, ordinal: number, dirs: string[]): void {
  if (dirs.length === 0) {
    db.prepare('DELETE FROM session_workdirs WHERE log_key = ? AND generation = ? AND ordinal = ?').run(key, generation, ordinal)
    return
  }
  db.prepare('INSERT OR REPLACE INTO session_workdirs (log_key, generation, ordinal, dirs) VALUES (?, ?, ?, ?)')
    .run(key, generation, ordinal, JSON.stringify(dirs))
}

/** Every directory the session's pages recorded, in log order. Repeats are not collapsed here. */
export function readSessionWorkDirs(db: Db, key: string, generation: string): string[] {
  const rows = db.prepare('SELECT dirs FROM session_workdirs WHERE log_key = ? AND generation = ? ORDER BY ordinal').all(key, generation) as Row[]
  return rows.flatMap(row => {
    const dirs = parseJson<unknown>(s(row.dirs), [])
    return Array.isArray(dirs) ? dirs.filter((dir): dir is string => typeof dir === 'string') : []
  })
}

/** The log was looked at and found to add nothing: remember that, so it is not looked at again. */
export function markSessionStamp(db: Db, key: string, stamp: string): void {
  db.prepare('UPDATE session_indexes SET stamp = ? WHERE log_key = ?').run(stamp, key)
}

export function finishSessionEvidence(db: Db, key: string, version: number): void {
  db.prepare('UPDATE session_indexes SET evidence_version = ? WHERE log_key = ?').run(version, key)
}

export function writeSessionImage(db: Db, key: string, id: string, dataUrl: string): void {
  db.prepare('INSERT OR IGNORE INTO session_images (id, log_key, data_url) VALUES (?, ?, ?)').run(id, key, dataUrl)
}

export function readSessionImage(db: Db, key: string, id: string): string | null {
  const row = db.prepare('SELECT data_url FROM session_images WHERE log_key = ? AND id = ?').get(key, id) as Row | undefined
  return row ? s(row.data_url) : null
}

export function recordReviewEvidence(db: Db, taskId: string, kind: 'commit' | 'pull-request' | 'observed-commit' | 'verified-pull-request', value: string): void {
  db.prepare('INSERT OR IGNORE INTO task_review_evidence (task_id, kind, value) VALUES (?, ?, ?)').run(taskId, kind, value)
}

/**
 * Forget what was recorded of that kind, so re-reading a conversation under a corrected rule
 * **replaces** the answer instead of adding to it. A receipt that no longer counts as this
 * task's work has to be able to leave the task.
 */
export function clearReviewEvidence(db: Db, taskId: string, kind: 'commit' | 'pull-request'): void {
  db.prepare('DELETE FROM task_review_evidence WHERE task_id = ? AND kind = ?').run(taskId, kind)
}

export function recordObservedCommits(db: Db, taskId: string, commits: ObservedCommit[]): void {
  inTransaction(db, () => {
    for (const commit of commits) recordReviewEvidence(db, taskId, 'observed-commit', JSON.stringify(commit))
  })
}

export function recordVerifiedPullRequest(db: Db, taskId: string, proof: VerifiedPullRequest): void {
  recordReviewEvidence(db, taskId, 'verified-pull-request', JSON.stringify(proof))
}

export function reviewEvidence(db: Db, taskId: string): ReviewEvidence {
  const rows = db.prepare('SELECT kind, value FROM task_review_evidence WHERE task_id = ?').all(taskId) as Row[]
  return {
    commits: rows.filter(row => row.kind === 'commit').map(row => s(row.value)),
    pullRequestCandidates: rows.filter(row => row.kind === 'pull-request').map(row => s(row.value)),
    observedCommits: rows.filter(row => row.kind === 'observed-commit').map(row => JSON.parse(s(row.value)) as ObservedCommit),
    verifiedPullRequests: rows.filter(row => row.kind === 'verified-pull-request').map(row => JSON.parse(s(row.value)) as VerifiedPullRequest)
  }
}

/** Read the change token without loading a potentially multi-megabyte file tree. */
export function reviewSnapshotVersion(db: Db, taskId: string): string | null {
  const row = db.prepare('SELECT updated_at FROM task_review_snapshots WHERE task_id = ?').get(taskId) as Row | undefined
  return row ? s(row.updated_at) : null
}

export function getReviewSnapshot(db: Db, taskId: string): { updatedAt: string; snapshot: ReviewSnapshot } | null {
  const row = db.prepare('SELECT * FROM task_review_snapshots WHERE task_id = ?').get(taskId) as Row | undefined
  return row ? { updatedAt: s(row.updated_at), snapshot: JSON.parse(s(row.snapshot)) as ReviewSnapshot } : null
}

/** Keep the tiny PR summary table aligned with any review snapshots whose version moved. */
function syncStaleReviewPullRequests(db: Db, whereClause: string, params: string[]): void {
  const stale = db.prepare(`
    SELECT s.task_id, s.updated_at
      FROM tasks t
      JOIN task_review_snapshots s ON s.task_id = t.id
      LEFT JOIN task_review_pr_synced m ON m.task_id = s.task_id
     WHERE ${whereClause}
       AND (m.updated_at IS NULL OR m.updated_at <> s.updated_at)`).all(...params) as Row[]
  if (stale.length === 0) return
  inTransaction(db, () => {
    const clear = db.prepare('DELETE FROM task_review_pull_requests WHERE task_id = ?')
    const populate = db.prepare(`
      INSERT INTO task_review_pull_requests (task_id, ord, url, state, pull_request)
      SELECT s.task_id, CAST(pr.key AS INTEGER),
             COALESCE(json_extract(pr.value, '$.url'), ''),
             COALESCE(json_extract(pr.value, '$.state'), 'open'),
             pr.value
        FROM task_review_snapshots s, json_each(s.snapshot, '$.pullRequests') pr
       WHERE s.task_id = ?`)
    const mark = db.prepare('INSERT OR REPLACE INTO task_review_pr_synced (task_id, updated_at) VALUES (?, ?)')
    for (const row of stale) {
      const taskId = s(row.task_id)
      clear.run(taskId)
      populate.run(taskId)
      mark.run(taskId, s(row.updated_at))
    }
  })
}

/**
 * The Pull Requests kept in the reviews of a project's tasks, one row per task and Pull Request.
 * Reads the small materialized PR index instead of scanning multi-megabyte snapshot diffs.
 */
export function listProjectPullRequests(db: Db, projectId: string): Array<{ taskId: string; title: string; pullRequest: string }> {
  syncStaleReviewPullRequests(db, 't.project_id = ? AND t.archived = 0', [projectId])
  const rows = db.prepare(`
    SELECT t.id AS task_id, t.title AS title, pr.pull_request AS pull_request
      FROM tasks t
      JOIN task_review_pull_requests pr ON pr.task_id = t.id
     WHERE t.project_id = ? AND t.archived = 0
     ORDER BY t.seq, pr.ord`).all(projectId) as Row[]
  return rows.map(row => ({ taskId: s(row.task_id), title: s(row.title), pullRequest: s(row.pull_request) }))
}

export function saveReviewSnapshot(db: Db, taskId: string, snapshot: ReviewSnapshot): void {
  // Local and GitHub projections can land in the same millisecond. Keep the token increasing
  // even then (or if the wall clock moves backwards), so no saved update is missed by a reader.
  const previous = Date.parse(reviewSnapshotVersion(db, taskId) ?? '')
  const updatedAt = new Date(Math.max(Date.now(), Number.isFinite(previous) ? previous + 1 : 0)).toISOString()
  inTransaction(db, () => {
    db.prepare('INSERT OR REPLACE INTO task_review_snapshots (task_id, updated_at, snapshot) VALUES (?, ?, ?)')
      .run(taskId, updatedAt, JSON.stringify(snapshot))
    db.prepare('DELETE FROM task_review_pull_requests WHERE task_id = ?').run(taskId)
    const insert = db.prepare(
      'INSERT INTO task_review_pull_requests (task_id, ord, url, state, pull_request) VALUES (?, ?, ?, ?, ?)'
    )
    const prs = Array.isArray(snapshot.pullRequests) ? snapshot.pullRequests : []
    prs.forEach((pr, index) => {
      insert.run(taskId, index, typeof pr.url === 'string' ? pr.url : '', pr.state ?? 'open', JSON.stringify(pr))
    })
    db.prepare('INSERT OR REPLACE INTO task_review_pr_synced (task_id, updated_at) VALUES (?, ?)')
      .run(taskId, updatedAt)
  })
}

/** Review tasks with an open or not-yet-observed PR, without loading their file trees. */
export function listReviewPullRequestTasks(db: Db): string[] {
  syncStaleReviewPullRequests(db, "t.status = 'review' AND t.archived = 0", [])
  const rows = db.prepare(`
    SELECT t.id FROM tasks t
     WHERE t.status = 'review' AND t.archived = 0 AND (
       EXISTS (SELECT 1 FROM task_review_pull_requests pr
                WHERE pr.task_id = t.id AND pr.state = 'open')
       OR EXISTS (SELECT 1 FROM task_review_evidence e
                   WHERE e.task_id = t.id AND e.kind = 'pull-request'
                     AND NOT EXISTS (SELECT 1 FROM task_review_pull_requests pr
                                      WHERE pr.task_id = t.id AND pr.url = e.value))
     )
     ORDER BY t.seq`).all() as Row[]
  return rows.map(row => s(row.id))
}

export interface ReviewHistoryEntry {
  runId: string
  taskId: string
  recordedAt: string
}

export function hasReviewHistory(db: Db, runId: string): boolean {
  return db.prepare('SELECT 1 FROM task_review_history WHERE run_id = ?').get(runId) !== undefined
}

export function recordReviewHistory(db: Db, runId: string, taskId: string, snapshot: ReviewSnapshot): void {
  db.prepare('INSERT OR IGNORE INTO task_review_history (run_id, task_id, recorded_at, snapshot) VALUES (?, ?, ?, ?)')
    .run(runId, taskId, nowIso(), JSON.stringify(snapshot))
}

/** Newest first, without the snapshots: a list to pick from. */
export function listReviewHistory(db: Db, taskId: string): ReviewHistoryEntry[] {
  return (db.prepare('SELECT run_id, task_id, recorded_at FROM task_review_history WHERE task_id = ? ORDER BY recorded_at DESC')
    .all(taskId) as Row[]).map(row => ({ runId: s(row.run_id), taskId: s(row.task_id), recordedAt: s(row.recorded_at) }))
}

export function getReviewHistory(db: Db, taskId: string, runId: string): ReviewSnapshot | null {
  const row = db.prepare('SELECT snapshot FROM task_review_history WHERE task_id = ? AND run_id = ?').get(taskId, runId) as Row | undefined
  return row ? JSON.parse(s(row.snapshot)) as ReviewSnapshot : null
}

/** What retention is about to remove, with where each was projected so its Git refs can go too. */
export function expiredReviewHistory(db: Db, before: string): Array<ReviewHistoryEntry & { cwd: string }> {
  return (db.prepare(`SELECT run_id, task_id, recorded_at, json_extract(snapshot, '$.cwd') AS cwd
    FROM task_review_history WHERE recorded_at < ?`).all(before) as Row[])
    .map(row => ({ runId: s(row.run_id), taskId: s(row.task_id), recordedAt: s(row.recorded_at), cwd: s(row.cwd) }))
}

export function deleteReviewHistory(db: Db, runId: string): void {
  db.prepare('DELETE FROM task_review_history WHERE run_id = ?').run(runId)
}

export function getMeta(db: Db, key: string): string | null {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as Row | undefined
  return row ? s(row.value) : null
}

// ---------------------------------------------------------------------------
// Change reports
// ---------------------------------------------------------------------------

function toReport(r: Row): StoredReport {
  const conversation = JSON.parse(s(r.conversation, '{}')) as StoredReport['conversation']
  return {
    ...(conversation?.adapter ? { conversation } : {}),
    taskId: s(r.task_id),
    status: s(r.status, 'generating') as ReportStatus,
    revision: s(r.revision),
    path: s(r.path),
    logPath: s(r.log_path),
    error: s(r.error),
    startedAt: s(r.started_at),
    endedAt: sn(r.ended_at),
    cwd: s(r.cwd),
    pid: r.pid === null || r.pid === undefined ? null : n(r.pid),
    pending: s(r.pending),
    exitPath: s(r.exit_path)
  }
}

export function getTaskReport(db: Db, taskId: string): StoredReport | null {
  const row = db.prepare('SELECT * FROM task_reports WHERE task_id = ?').get(taskId) as Row | undefined
  return row ? toReport(row) : null
}

/** The generations still to be settled. Read from storage, so a restart resumes where it left off. */
export function listGeneratingReports(db: Db): StoredReport[] {
  const rows = db.prepare("SELECT * FROM task_reports WHERE status = 'generating'").all() as Row[]
  return rows.map(toReport)
}

/** Runtime receipts are collected independently of the historical report pages. */
export function listOutputReports(db: Db): Array<StoredReport | StoredProjectReport> {
  return [...(db.prepare('SELECT * FROM task_reports').all() as Row[]).map(toReport),
    ...(db.prepare('SELECT * FROM project_reports').all() as Row[]).map(toProjectReport)]
}

export function saveTaskReport(db: Db, report: StoredReport): void {
  db.prepare(
    `INSERT OR REPLACE INTO task_reports (task_id, status, revision, path, pending, log_path,
       exit_path, error, cwd, pid, started_at, ended_at, conversation)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    report.taskId,
    report.status,
    report.revision,
    report.path,
    report.pending,
    report.logPath,
    report.exitPath,
    report.error,
    report.cwd,
    report.pid,
    report.startedAt,
    report.endedAt,
    JSON.stringify(report.conversation ?? {})
  )
}

function toProjectReport(row: Row): StoredProjectReport {
  const { taskId: _taskId, ...report } = toReport(row)
  return {
    ...report, projectId: s(row.project_id), checkedAt: s(row.checked_at),
    pendingRevision: s(row.pending_revision), retryAt: sn(row.retry_at), retryKey: s(row.retry_key)
  }
}

export function getProjectReport(db: Db, projectId: string): StoredProjectReport | null {
  const row = db.prepare('SELECT * FROM project_reports WHERE project_id = ?').get(projectId) as Row | undefined
  return row ? toProjectReport(row) : null
}

export function listGeneratingProjectReports(db: Db): StoredProjectReport[] {
  return (db.prepare("SELECT * FROM project_reports WHERE status = 'generating'").all() as Row[]).map(toProjectReport)
}

export function saveProjectReport(db: Db, report: StoredProjectReport): void {
  db.prepare(`INSERT OR REPLACE INTO project_reports (project_id, status, cwd, revision,
    pending_revision, checked_at, path, pending, log_path, exit_path, error, pid, started_at, ended_at, retry_at, retry_key)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    report.projectId, report.status, report.cwd, report.revision, report.pendingRevision,
    report.checkedAt, report.path, report.pending, report.logPath, report.exitPath, report.error,
    report.pid, report.startedAt, report.endedAt, report.retryAt ?? null, report.retryKey ?? ''
  )
}

export function markProjectReportChecked(db: Db, projectId: string, checkedAt: string): void {
  db.prepare('UPDATE project_reports SET checked_at = ? WHERE project_id = ?').run(checkedAt, projectId)
}

/** Whose page it is. A task's change report, or a project's daily assessment. */
export type ReportOwner = { taskId: string; projectId?: never } | { projectId: string; taskId?: never }

export interface ReportHistoryEntry {
  id: string
  path: string
  revision: string
  generatedAt: string
}

export function addReportHistory(db: Db, owner: ReportOwner, entry: Omit<ReportHistoryEntry, 'id'>): void {
  db.prepare('INSERT INTO report_history (id, task_id, project_id, path, revision, generated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(newId('rph'), owner.taskId ?? null, owner.projectId ?? null, entry.path, entry.revision, entry.generatedAt)
}

const toReportHistory = (row: Row): ReportHistoryEntry =>
  ({ id: s(row.id), path: s(row.path), revision: s(row.revision), generatedAt: s(row.generated_at) })

/** Newest first. */
export function listReportHistory(db: Db, owner: ReportOwner): ReportHistoryEntry[] {
  const [column, id] = owner.taskId !== undefined ? ['task_id', owner.taskId] : ['project_id', owner.projectId]
  return (db.prepare(`SELECT * FROM report_history WHERE ${column} = ? ORDER BY generated_at DESC, rowid DESC`).all(id) as Row[])
    .map(toReportHistory)
}

export function getReportHistory(db: Db, owner: ReportOwner, id: string): ReportHistoryEntry | null {
  return listReportHistory(db, owner).find(entry => entry.id === id) ?? null
}

/**
 * The pages retention may remove: older than `before`, and not the page a report shows now.
 * The current one is never taken, however old - it is the report the task or project has.
 */
export function expiredReportHistory(db: Db, before: string): ReportHistoryEntry[] {
  return (db.prepare(`SELECT h.* FROM report_history h
    LEFT JOIN task_reports t ON t.task_id = h.task_id
    LEFT JOIN project_reports p ON p.project_id = h.project_id
    WHERE h.generated_at < ? AND h.path <> COALESCE(t.path, p.path, '')`).all(before) as Row[]).map(toReportHistory)
}

export function deleteReportHistory(db: Db, id: string): void {
  db.prepare('DELETE FROM report_history WHERE id = ?').run(id)
}

export interface TaskReviewBase {
  taskId: string
  cwd: string
  startedAt: string
  baseHead: string | null
  baseTree: string | null
}

const s = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d)
const n = (v: unknown, d = 0): number => (typeof v === 'number' ? v : d)
const sn = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null)

// ---------------------------------------------------------------------------
// Mappers
// ---------------------------------------------------------------------------

function toAgent(r: Row): Agent {
  return {
    id: s(r.id),
    name: s(r.name),
    description: s(r.description),
    command: s(r.command),
    argsTemplate: parseJson<string[]>(r.args_template, []),
    resumeArgsTemplate: parseJson<string[]>(r.resume_args_template, []),
    env: parseJson<Record<string, string>>(r.env, {}),
    concurrency: n(r.concurrency, 1),
    fallbackAgentId: sn(r.fallback_agent_id),
    limitPatterns: parseJson<string[]>(r.limit_patterns, []),
    cooldownSeconds: n(r.cooldown_seconds, 900),
    timeoutSeconds: n(r.timeout_seconds, 0),
    logAdapter: s(r.log_adapter, 'claude') as LogAdapter,
    enabled: i2b(r.enabled),
    source: s(r.source, 'user') as RecordSource,
    sortOrder: n(r.sort_order),
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at)
  }
}

function toProject(r: Row): Project {
  return {
    runnerEnabled: i2b(r.runner_enabled),
    runnerLabels: parseJson(s(r.runner_labels), []),
    gitRemote: s(r.git_remote),
    taskHooks: parseJson(s(r.task_hooks), []),
    id: s(r.id),
    builtIn: isBuiltInProject(s(r.id)),
    name: s(r.name),
    path: s(r.path),
    color: s(r.color, '#4EA8DE'),
    priority: n(r.priority, 2),
    targetKind: s(r.target_kind, 'agent') as RunTargetKind,
    targetId: sn(r.target_id),
    maxConcurrent: n(r.max_concurrent, 1),
    enabled: i2b(r.enabled),
    deletedAt: sn(r.deleted_at),
    importSince: sn(r.import_since),
    commitIdentityMode: s(r.commit_identity_mode, 'inherit') as CommitIdentityMode,
    commitIdentity: {
      appSlug: s(r.commit_app_slug),
      botUserId: s(r.commit_bot_user_id),
      appId: s(r.commit_app_id),
      setupVersion: n(r.commit_setup_version)
    },
    worktreeMode: s(r.worktree_mode, 'inherit') as Project['worktreeMode'],
    editorApp: s(r.editor_app),
    reportEnabled: i2b(r.report_enabled),
    pullRequestPromptMode: s(r.pull_request_prompt_mode, 'inherit') as PullRequestPromptMode,
    pullRequestFailurePrompt: s(r.pull_request_failure_prompt),
    pullRequestPendingPrompt: s(r.pull_request_pending_prompt),
    pullRequestConflictPrompt: s(r.pull_request_conflict_prompt),
    pullRequestFailureEnabled: i2b(r.pull_request_failure_enabled),
    pullRequestPendingEnabled: i2b(r.pull_request_pending_enabled),
    pullRequestConflictEnabled: i2b(r.pull_request_conflict_enabled),
    source: s(r.source, 'user') as RecordSource,
    sortOrder: n(r.sort_order),
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at)
  }
}

function toTask(r: Row, dependsOn: TaskDependency[]): Task {
  return {
    id: s(r.id),
    projectId: s(r.project_id),
    title: s(r.title),
    prompt: s(r.prompt),
    status: s(r.status, 'draft') as TaskStatus,
    priority: n(r.priority, 2) as Priority,
    seq: n(r.seq),
    scheduledAt: sn(r.scheduled_at),
    currentRunId: sn(r.current_run_id),
    sessionId: sn(r.session_id),
    agentOverrideId: sn(r.agent_override_id),
    pendingMessage: s(r.pending_message),
    reservedMessage: s(r.reserved_message),
    reviewNote: s(r.review_note),
    dependsOn,
    source: s(r.source, 'user') as RecordSource,
    ruleId: sn(r.rule_id),
    externalKey: sn(r.external_key),
    archived: i2b(r.archived),
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at),
    doneAt: sn(r.done_at)
  }
}

function toRun(r: Row): Run {
  return {
    runnerId: sn(r.runner_id),
    id: s(r.id),
    taskId: s(r.task_id),
    agentId: s(r.agent_id),
    resolvedFromGroupId: sn(r.resolved_from_group_id),
    sessionId: s(r.session_id),
    kind: s(r.kind, 'initial') as RunKind,
    status: s(r.status, 'starting') as RunStatus,
    attempt: n(r.attempt, 1),
    fallbackFromRunId: sn(r.fallback_from_run_id),
    pid: typeof r.pid === 'number' ? r.pid : null,
    cwd: s(r.cwd),
    command: s(r.command),
    args: parseJson<string[]>(r.args, []),
    logAdapter: s(r.log_adapter, 'stdout') as LogAdapter,
    limitPatterns: parseJson<string[]>(r.limit_patterns, []),
    promptPreview: s(r.prompt_preview),
    exitCode: typeof r.exit_code === 'number' ? r.exit_code : null,
    errorKind: (sn(r.error_kind) as RunErrorKind | null) ?? null,
    errorMessage: s(r.error_message),
    sessionLogPath: sn(r.session_log_path),
    stdoutLogPath: s(r.stdout_log_path),
    source: s(r.source, 'user') as RecordSource,
    externalKey: sn(r.external_key),
    startedAt: s(r.started_at),
    endedAt: sn(r.ended_at)
  }
}

const activePlaceholders = ACTIVE_RUN_STATUSES.map(() => '?').join(',')

// ---------------------------------------------------------------------------
// Agents
// ---------------------------------------------------------------------------

export function listAgents(db: Db): Agent[] {
  return (db.prepare('SELECT * FROM agents ORDER BY sort_order, name').all() as Row[]).map(toAgent)
}

/**
 * A note the app leaves itself, alongside the schema version.
 *
 * Used for "has this already been done once" — a question that belongs to no row, and whose
 * answer must survive a restart (`seed.ts` remembers which definitions it has already offered).
 */
export function getMetaValue(db: Db, key: string): string | null {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as Row | undefined
  return row ? s(row.value) : null
}

export function setMetaValue(db: Db, key: string, value: string): void {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?')
    .run(key, value, value)
}

export function getAgent(db: Db, id: string): Agent | null {
  const r = db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as Row | undefined
  return r ? toAgent(r) : null
}

export function insertAgent(db: Db, input: AgentInput, id = newId('agt')): Agent {
  const ts = nowIso()
  db.prepare(
    `INSERT INTO agents (id, name, description, command, args_template, resume_args_template, env,
       concurrency, fallback_agent_id, limit_patterns, cooldown_seconds, timeout_seconds,
       log_adapter, enabled, source, sort_order, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    id,
    input.name,
    input.description ?? '',
    input.command,
    JSON.stringify(input.argsTemplate ?? []),
    JSON.stringify(input.resumeArgsTemplate ?? []),
    JSON.stringify(input.env ?? {}),
    input.concurrency ?? 1,
    input.fallbackAgentId ?? null,
    JSON.stringify(input.limitPatterns ?? []),
    input.cooldownSeconds ?? 900,
    input.timeoutSeconds ?? 0,
    input.logAdapter ?? 'claude',
    b2i(input.enabled ?? true),
    input.source ?? 'user',
    input.sortOrder ?? 0,
    ts,
    ts
  )
  return getAgent(db, id)!
}

/**
 * Never update `source`. Ownership (user / Quuu) is settled when the record is created; letting
 * it be rewritten later would turn a user's own definition into a built-in one and hide it from view.
 */
export function updateAgent(db: Db, id: string, patch: Partial<AgentInput>): Agent {
  const cur = getAgent(db, id)
  if (!cur) throw new Error(`agent not found: ${id}`)
  // undefined in a partial update means "not specified". No entry point (GUI, CLI, sync) erases an existing value.
  const next = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) }
  db.prepare(
    `UPDATE agents SET name=?, description=?, command=?, args_template=?, resume_args_template=?,
       env=?, concurrency=?, fallback_agent_id=?, limit_patterns=?, cooldown_seconds=?,
       timeout_seconds=?, log_adapter=?, enabled=?, sort_order=?, updated_at=?
     WHERE id=?`
  ).run(
    next.name,
    next.description,
    next.command,
    JSON.stringify(next.argsTemplate),
    JSON.stringify(next.resumeArgsTemplate),
    JSON.stringify(next.env),
    next.concurrency,
    next.fallbackAgentId ?? null,
    JSON.stringify(next.limitPatterns),
    next.cooldownSeconds,
    next.timeoutSeconds,
    next.logAdapter,
    b2i(next.enabled),
    next.sortOrder,
    nowIso(),
    id
  )
  return getAgent(db, id)!
}

export function deleteAgent(db: Db, id: string): void {
  db.prepare('UPDATE agents SET fallback_agent_id = NULL WHERE fallback_agent_id = ?').run(id)
  db.prepare('DELETE FROM agent_group_members WHERE agent_id = ?').run(id)
  db.prepare(
    "UPDATE projects SET target_id = NULL WHERE target_kind = 'agent' AND target_id = ?"
  ).run(id)
  db.prepare('UPDATE task_rules SET agent_override_id = NULL WHERE agent_override_id = ?').run(id)
  // A pick that names nothing would silently fall through to the project's target; clearing it
  // keeps the row honest about what the task will run on
  db.prepare('UPDATE tasks SET agent_override_id = NULL WHERE agent_override_id = ?').run(id)
  db.prepare('DELETE FROM agent_cooldowns WHERE agent_id = ?').run(id)
  db.prepare('DELETE FROM agents WHERE id = ?').run(id)
}

/** How many slots that agent is using right now. */
export function countActiveRunsByAgent(db: Db, agentId: string): number {
  const r = db
    .prepare(
      `SELECT COUNT(*) AS c FROM runs WHERE agent_id = ? AND status IN (${activePlaceholders})`
    )
    .get(agentId, ...ACTIVE_RUN_STATUSES) as Row
  const hooks = db.prepare("SELECT COUNT(*) AS c FROM hook_runs WHERE status IN ('starting', 'running') AND json_extract(data, '$.agentId') = ?").get(agentId) as Row
  return n(r.c) + n(hooks.c)
}

/**
 * Active runs of one kind, counted per agent.
 *
 * Whether a run still has a fallback ahead of it depends on its kind, so the kind is asked for
 * here instead of loading every run and filtering on the other side.
 */
export function activeRunCountsByAgent(db: Db, kind: RunKind): Map<string, number> {
  const rows = db
    .prepare(
      `SELECT agent_id, COUNT(*) AS c FROM runs
       WHERE kind = ? AND status IN (${activePlaceholders})
       GROUP BY agent_id`
    )
    .all(kind, ...ACTIVE_RUN_STATUSES) as Row[]
  return new Map(rows.map((r) => [s(r.agent_id), n(r.c)]))
}

export function countActiveRunsByProject(db: Db, projectId: string): number {
  const r = db
    .prepare(
      `SELECT COUNT(*) AS c FROM runs r JOIN tasks t ON t.id = r.task_id
       WHERE t.project_id = ? AND r.status IN (${activePlaceholders})`
    )
    .get(projectId, ...ACTIVE_RUN_STATUSES) as Row
  return n(r.c)
}

export function countActiveRuns(db: Db): number {
  const r = db
    .prepare(`SELECT COUNT(*) AS c FROM runs WHERE status IN (${activePlaceholders})`)
    .get(...ACTIVE_RUN_STATUSES) as Row
  return n(r.c)
}

/**
 * The recent runs of those agents, newest first, as outcomes.
 *
 * Read when a limit names no moment, to see where the week of the allowance they share last
 * turned. Capped rather than paged: a limit that recurs weekly is settled by the last few weeks,
 * and the ones before that say nothing a newer observation does not say better.
 */
export function listRunOutcomesByAgents(db: Db, agentIds: readonly string[], limit = 500): RunOutcome[] {
  if (agentIds.length === 0) return []
  const rows = db
    .prepare(
      `SELECT status, error_message, started_at FROM runs
       WHERE agent_id IN (${agentIds.map(() => '?').join(',')}) ORDER BY started_at DESC, rowid DESC LIMIT ?`
    )
    .all(...agentIds, limit) as Row[]
  return rows.map((r) => ({
    status: s(r.status) as RunStatus,
    errorMessage: s(r.error_message),
    startedAt: s(r.started_at)
  }))
}

// ---------------------------------------------------------------------------
// Cooldowns
// ---------------------------------------------------------------------------

export function setCooldown(db: Db, agentId: string, until: string, reason: string): void {
  db.prepare(
    `INSERT INTO agent_cooldowns (agent_id, until, reason) VALUES (?,?,?)
     ON CONFLICT(agent_id) DO UPDATE SET until = ?, reason = ?`
  ).run(agentId, until, reason, until, reason)
}

export function clearCooldown(db: Db, agentId: string): void {
  db.prepare('DELETE FROM agent_cooldowns WHERE agent_id = ?').run(agentId)
}

export function listCooldowns(db: Db): AgentCooldown[] {
  const now = nowIso()
  db.prepare('DELETE FROM agent_cooldowns WHERE until <= ?').run(now)
  return (db.prepare('SELECT * FROM agent_cooldowns').all() as Row[]).map((r) => ({
    agentId: s(r.agent_id),
    until: s(r.until),
    reason: s(r.reason)
  }))
}

/**
 * When that agent's cooldown ends, or null when it is not cooling down.
 * An expired one is swept as it is read, so the row never outlives the wait it describes.
 */
export function cooldownEnd(db: Db, agentId: string): string | null {
  const r = db.prepare('SELECT until FROM agent_cooldowns WHERE agent_id = ?').get(agentId) as
    | Row
    | undefined
  if (!r) return null
  if (s(r.until) <= nowIso()) {
    clearCooldown(db, agentId)
    return null
  }
  return s(r.until)
}

export function isCoolingDown(db: Db, agentId: string): boolean {
  return cooldownEnd(db, agentId) !== null
}

// ---------------------------------------------------------------------------
// Groups
// ---------------------------------------------------------------------------

export function listGroups(db: Db): AgentGroup[] {
  const rows = db.prepare('SELECT * FROM agent_groups ORDER BY sort_order, name').all() as Row[]
  const memberStmt = db.prepare(
    'SELECT agent_id FROM agent_group_members WHERE group_id = ? ORDER BY sort_order'
  )
  return rows.map((r) => ({
    id: s(r.id),
    name: s(r.name),
    description: s(r.description),
    strategy: s(r.strategy, 'priority') as GroupStrategy,
    memberIds: (memberStmt.all(s(r.id)) as Row[]).map((m) => s(m.agent_id)),
    isDefault: i2b(r.is_default),
    sortOrder: n(r.sort_order),
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at)
  }))
}

export function getGroup(db: Db, id: string): AgentGroup | null {
  return listGroups(db).find((g) => g.id === id) ?? null
}

/** The group a project added without a run target is assigned to. null while none is marked. */
export function getDefaultGroup(db: Db): AgentGroup | null {
  const r = db.prepare('SELECT id FROM agent_groups WHERE is_default = 1 LIMIT 1').get() as Row | undefined
  return r ? getGroup(db, s(r.id)) : null
}

export function insertGroup(db: Db, input: AgentGroupInput, id = newId('grp')): AgentGroup {
  const ts = nowIso()
  const isDefault = input.isDefault ?? false
  db.prepare(
    `INSERT INTO agent_groups (id, name, description, strategy, is_default, sort_order, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?)`
  ).run(id, input.name, input.description ?? '', input.strategy ?? 'priority', b2i(isDefault), input.sortOrder ?? 0, ts, ts)
  if (isDefault) clearOtherDefaults(db, id)
  replaceGroupMembers(db, id, input.memberIds ?? [])
  return getGroup(db, id)!
}

export function updateGroup(db: Db, id: string, patch: Partial<AgentGroupInput>): AgentGroup {
  const cur = getGroup(db, id)
  if (!cur) throw new Error(`group not found: ${id}`)
  const next = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) }
  const isDefault = patch.isDefault ?? cur.isDefault
  db.prepare(
    'UPDATE agent_groups SET name=?, description=?, strategy=?, is_default=?, sort_order=?, updated_at=? WHERE id=?'
  ).run(next.name, next.description, next.strategy, b2i(isDefault), next.sortOrder, nowIso(), id)
  if (patch.isDefault) clearOtherDefaults(db, id)
  if (patch.memberIds) replaceGroupMembers(db, id, patch.memberIds)
  return getGroup(db, id)!
}

/** One default at most. Marking a group takes the mark off every other in the same write. */
function clearOtherDefaults(db: Db, keepId: string): void {
  db.prepare('UPDATE agent_groups SET is_default = 0 WHERE id != ? AND is_default = 1').run(keepId)
}

function replaceGroupMembers(db: Db, groupId: string, memberIds: string[]): void {
  db.prepare('DELETE FROM agent_group_members WHERE group_id = ?').run(groupId)
  const stmt = db.prepare(
    'INSERT INTO agent_group_members (group_id, agent_id, sort_order) VALUES (?,?,?)'
  )
  memberIds.forEach((agentId, i) => stmt.run(groupId, agentId, i))
}

/**
 * Who went last in that group's rotation (round-robin), or null when nobody has.
 *
 * **One position per group**, shared by everything that launches on it - the scheduler and the
 * report feature both read and advance it. A position per caller would let the same group rotate
 * on two clocks, and a member that just wrote a report would be next in line for a task as well.
 */
export function groupRotation(db: Db, groupId: string): string | null {
  return getSetting(db, rotationKey(groupId))
}

export function advanceGroupRotation(db: Db, groupId: string, agentId: string): void {
  setSetting(db, rotationKey(groupId), agentId)
}

function rotationKey(groupId: string): string {
  return `rr:${groupId}`
}

export function deleteGroup(db: Db, id: string): void {
  db.prepare('DELETE FROM agent_group_members WHERE group_id = ?').run(id)
  db.prepare("UPDATE projects SET target_id = NULL WHERE target_kind = 'group' AND target_id = ?").run(
    id
  )
  db.prepare('DELETE FROM agent_groups WHERE id = ?').run(id)
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

/**
 * Live projects. **Deleted ones are never returned.**
 *
 * Both the UI and the scheduler come through here, so the exclusion is not left to the caller
 * (forget it in one place and the deleted project shows up on that one screen).
 */
export function listProjects(db: Db): Project[] {
  return (
    db
      .prepare(
        'SELECT * FROM projects WHERE deleted_at IS NULL ORDER BY priority, sort_order, name'
      )
      .all() as Row[]
  ).map(toProject)
}

/** Count every task run in the rolling week, including completed and archived work. */
export function recentRunCountsByProject(db: Db, now = Date.now()): Record<string, number> {
  const since = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString()
  const until = new Date(now).toISOString()
  const rows = db.prepare(`
    SELECT tasks.project_id, COUNT(*) AS run_count
    FROM tasks
    JOIN projects ON projects.id = tasks.project_id AND projects.deleted_at IS NULL
    JOIN runs ON runs.task_id = tasks.id
    WHERE runs.started_at >= ? AND runs.started_at <= ?
    GROUP BY tasks.project_id
  `).all(since, until) as Row[]
  return Object.fromEntries(rows.map((row) => [s(row.project_id), n(row.run_count)]))
}

/** Look up by id. Deleted ones are returned too (references from run history stay followable). */
export function getProject(db: Db, id: string): Project | null {
  const r = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Row | undefined
  return r ? toProject(r) : null
}

/**
 * Look up by path. **Deleted ones are included.**
 *
 * The only way import can notice "this directory was deleted before".
 * Filter deleted rows out here and import recreates the same row, resurrecting it.
 */
export function findProjectByPath(db: Db, path: string): Project | null {
  const r = db
    .prepare('SELECT * FROM projects WHERE path = ? ORDER BY deleted_at IS NULL DESC LIMIT 1')
    .get(path) as Row | undefined
  return r ? toProject(r) : null
}

export function insertProject(db: Db, input: ProjectInput, id = newId('prj')): Project {
  const ts = nowIso()
  db.prepare(
    `INSERT INTO projects (id, name, path, color, priority, target_kind, target_id,
       max_concurrent, enabled, commit_identity_mode, commit_app_slug, commit_bot_user_id,
       commit_app_id, commit_setup_version, editor_app, report_enabled,
       pull_request_prompt_mode, pull_request_failure_prompt, pull_request_pending_prompt,
       pull_request_conflict_prompt, pull_request_failure_enabled, pull_request_pending_enabled,
       pull_request_conflict_enabled, source, sort_order, created_at, updated_at, worktree_mode, task_hooks, runner_enabled, git_remote, runner_labels)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    id,
    input.name,
    input.path,
    input.color ?? '#4EA8DE',
    input.priority ?? 2,
    input.targetKind ?? 'agent',
    input.targetId ?? null,
    input.maxConcurrent ?? 1,
    b2i(input.enabled ?? true),
    input.commitIdentityMode ?? 'inherit',
    input.commitIdentity?.appSlug ?? '',
    input.commitIdentity?.botUserId ?? '',
    input.commitIdentity?.appId ?? '',
    input.commitIdentity?.setupVersion ?? 0,
    input.editorApp ?? '',
    b2i(input.reportEnabled ?? true),
    input.pullRequestPromptMode ?? 'inherit',
    input.pullRequestFailurePrompt ?? '',
    input.pullRequestPendingPrompt ?? '',
    input.pullRequestConflictPrompt ?? '',
    b2i(input.pullRequestFailureEnabled ?? false),
    b2i(input.pullRequestPendingEnabled ?? false),
    b2i(input.pullRequestConflictEnabled ?? false),
    input.source ?? 'user',
    input.sortOrder ?? 0,
    ts,
    ts,
    input.worktreeMode ?? 'inherit',
    JSON.stringify(input.taskHooks ?? []),
    b2i(input.runnerEnabled ?? false),
    input.gitRemote ?? '',
    JSON.stringify(input.runnerLabels ?? [])
  )
  return getProject(db, id)!
}

export function updateProject(db: Db, id: string, patch: Partial<ProjectInput>): Project {
  const cur = getProject(db, id)
  if (!cur) throw new Error(`project not found: ${id}`)
  const next = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) }
  db.prepare(
    `UPDATE projects SET name=?, path=?, color=?, priority=?, target_kind=?, target_id=?,
       max_concurrent=?, enabled=?, commit_identity_mode=?, commit_app_slug=?,
       commit_bot_user_id=?, commit_app_id=?, commit_setup_version=?, editor_app=?,
       report_enabled=?, pull_request_prompt_mode=?, pull_request_failure_prompt=?,
       pull_request_pending_prompt=?, pull_request_conflict_prompt=?, pull_request_failure_enabled=?,
       pull_request_pending_enabled=?, pull_request_conflict_enabled=?, sort_order=?, updated_at=?, worktree_mode=?, task_hooks=?, runner_enabled=?, git_remote=?, runner_labels=?
     WHERE id=?`
  ).run(
    next.name,
    next.path,
    next.color,
    next.priority,
    next.targetKind,
    next.targetId ?? null,
    next.maxConcurrent,
    b2i(next.enabled),
    next.commitIdentityMode ?? 'inherit',
    next.commitIdentity?.appSlug ?? '',
    next.commitIdentity?.botUserId ?? '',
    next.commitIdentity?.appId ?? '',
    next.commitIdentity?.setupVersion ?? 0,
    next.editorApp ?? '',
    b2i(next.reportEnabled ?? true),
    next.pullRequestPromptMode ?? 'inherit',
    next.pullRequestFailurePrompt ?? '',
    next.pullRequestPendingPrompt ?? '',
    next.pullRequestConflictPrompt ?? '',
    b2i(next.pullRequestFailureEnabled ?? false),
    b2i(next.pullRequestPendingEnabled ?? false),
    b2i(next.pullRequestConflictEnabled ?? false),
    next.sortOrder,
    nowIso(),
    next.worktreeMode,
    JSON.stringify(next.taskHooks),
    b2i(next.runnerEnabled ?? false),
    next.gitRemote ?? '',
    JSON.stringify(next.runnerLabels ?? []),
    id
  )
  return getProject(db, id)!
}

/**
 * Delete a project. **Keep the row, throw away the contents (tasks and run history).**
 *
 * The row stays so import can tell "this one was deleted". A hard delete takes the already-imported
 * markers (`runs.external_key`) with it, so the same session logs get picked up as un-imported and
 * the deleted project came back on the very next sync.
 *
 * The deletion time is stamped into `import_since`. From then on only sessions started after it are
 * picked up, so starting work in that directory again brings the project back, not the deleted history.
 *
 * The run history includes the conversations those runs saved (`releaseSessionKeys`): nothing
 * could open them again, and nothing else would ever remove them.
 */
export function deleteProject(db: Db, id: string): void {
  // All or nothing: runs deleted without their conversations would leave pages nothing names.
  inTransaction(db, () => {
    const taskIds = (db.prepare('SELECT id FROM tasks WHERE project_id = ?').all(id) as Row[]).map(
      (r) => s(r.id)
    )
    const logs = taskIds.flatMap((tid) => runSessionLogs(db, 'task_id = ?', tid))
    const delRuns = db.prepare('DELETE FROM runs WHERE task_id = ?')
    const delReviewBase = db.prepare('DELETE FROM task_review_bases WHERE task_id = ?')
    taskIds.forEach((tid) => delRuns.run(tid))
    taskIds.forEach((tid) => delReviewBase.run(tid))
    const delDeps = db.prepare('DELETE FROM task_dependencies WHERE task_id = ? OR depends_on_id = ?')
    taskIds.forEach((tid) => delDeps.run(tid, tid))
    db.prepare('DELETE FROM tasks WHERE project_id = ?').run(id)
    db.prepare('DELETE FROM task_rules WHERE project_id = ?').run(id)
    releaseSessionLogs(db, logs)

    const ts = nowIso()
    db.prepare('UPDATE projects SET deleted_at = ?, import_since = ?, updated_at = ? WHERE id = ?')
      .run(ts, ts, ts, id)
  })
}

/**
 * Bring a deleted project back into view.
 *
 * `import_since` is left alone. Picking the project up again is accepted, but the deleted history
 * is not dug back up (sessions from before the deletion stay un-imported).
 */
export function reviveProject(db: Db, id: string): Project {
  db.prepare('UPDATE projects SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(nowIso(), id)
  return getProject(db, id)!
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

function listDependencies(db: Db, taskId: string): TaskDependency[] {
  return (
    db
      .prepare(
        'SELECT depends_on_id, mode FROM task_dependencies WHERE task_id = ? ORDER BY sort_order'
      )
      .all(taskId) as Row[]
  ).map((r) => ({ taskId: s(r.depends_on_id), mode: s(r.mode, 'done') as DependsMode }))
}

/** Read dependencies in one query, optionally restricted to the displayed page. */
function dependencyMap(db: Db, taskIds?: string[]): Map<string, TaskDependency[]> {
  const map = new Map<string, TaskDependency[]>()
  if (taskIds?.length === 0) return map
  const where = taskIds ? ` WHERE task_id IN (${taskIds.map(() => '?').join(',')})` : ''
  const rows = db
    .prepare(`SELECT task_id, depends_on_id, mode FROM task_dependencies${where} ORDER BY sort_order`)
    .all(...taskIds ?? []) as Row[]
  for (const r of rows) {
    const list = map.get(s(r.task_id)) ?? []
    list.push({ taskId: s(r.depends_on_id), mode: s(r.mode, 'done') as DependsMode })
    map.set(s(r.task_id), list)
  }
  return map
}

/** Replace the dependencies wholesale. Self-dependencies and duplicates are dropped here. */
function replaceDependencies(db: Db, taskId: string, deps: TaskDependency[]): void {
  db.prepare('DELETE FROM task_dependencies WHERE task_id = ?').run(taskId)
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO task_dependencies (task_id, depends_on_id, mode, sort_order)
     VALUES (?,?,?,?)`
  )
  const seen = new Set<string>()
  for (const dep of deps) {
    if (dep.taskId === taskId || seen.has(dep.taskId)) continue
    stmt.run(taskId, dep.taskId, dep.mode, seen.size)
    seen.add(dep.taskId)
  }
}

export function listTasks(db: Db, includeArchived = false, includeInternal = true): Task[] {
  const where = [includeArchived ? '1' : 'archived = 0']
  if (!includeInternal) where.push('id NOT IN (SELECT task_id FROM assistant_checks)')
  const sql = `SELECT * FROM tasks WHERE ${where.join(' AND ')} ORDER BY seq`
  const deps = dependencyMap(db)
  return (db.prepare(sql).all() as Row[]).map((r) => toTask(r, deps.get(s(r.id)) ?? []))
}

/** Work lists exclude the assistant's backing records; history and execution still read listTasks. */
export function listWorkTasks(db: Db, includeArchived = false): Task[] {
  return listTasks(db, includeArchived, false).filter(task => !isBuiltInProject(task.projectId))
}

export function listTaskPage(db: Db, query: { projectId?: string; status?: TaskStatus; archived?: 'include' | 'exclude' | 'only'; after?: number; limit?: number }) {
  const where = ['seq > ?', 'id NOT IN (SELECT task_id FROM assistant_checks)']
  const values: Array<string | number> = [query.after ?? 0]
  if (query.projectId) { where.push('project_id = ?'); values.push(query.projectId) }
  else { where.push('project_id <> ?'); values.push(QUUU_PROJECT_ID) }
  if (query.status) { where.push('status = ?'); values.push(query.status) }
  if (query.archived !== 'include') { where.push('archived = ?'); values.push(query.archived === 'only' ? 1 : 0) }
  const limit = Math.min(200, Math.max(1, query.limit ?? 100))
  const rows = db.prepare(`SELECT * FROM tasks WHERE ${where.join(' AND ')} ORDER BY seq LIMIT ?`).all(...values, limit + 1) as Row[]
  const page = rows.slice(0, limit)
  const deps = dependencyMap(db, page.map(row => s(row.id)))
  const tasks = page.map(row => toTask(row, deps.get(s(row.id)) ?? []))
  return { tasks, next: rows.length > limit ? tasks.at(-1)!.seq : null }
}

export function getTask(db: Db, id: string): Task | null {
  const r = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Row | undefined
  return r ? toTask(r, listDependencies(db, id)) : null
}

function nextSeq(db: Db): number {
  const r = db.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM tasks').get() as Row
  return n(r.m) + 1
}

export function insertTask(db: Db, input: TaskInput, id = newId('tsk')): Task {
  return inTransaction(db, () => {
    const ts = nowIso()
    db.prepare(
      `INSERT INTO tasks (id, project_id, title, prompt, status, priority, seq, scheduled_at,
         current_run_id, session_id, agent_override_id, pending_message, reserved_message,
         review_note, source, rule_id, external_key, archived, created_at, updated_at, done_at)
       VALUES (?,?,?,?,?,?,?,?,NULL,NULL,?,'','','',?,?,?,0,?,?,NULL)`
    ).run(
      id,
      input.projectId,
      input.title,
      input.prompt ?? '',
      input.status ?? 'draft',
      input.priority ?? 2,
      nextSeq(db),
      input.scheduledAt ?? null,
      input.agentOverrideId ?? null,
      input.source ?? 'user',
      input.ruleId ?? null,
      input.externalKey ?? null,
      ts,
      ts
    )
    // Wire dependencies inside the same call that creates the task. Adding them later with a patch
    // leaves a gap where the scheduler claims the `queued` task and runs the one meant to wait
    if (input.dependsOn && input.dependsOn.length > 0) {
      replaceDependencies(db, id, input.dependsOn)
    }
    const task = getTask(db, id)!
    if (task.source !== 'imported') {
      lifecycle(db, task, 'created')
      if (task.status === 'queued') lifecycle(db, task, 'queued')
    }
    return task
  })
}

export function patchTask(db: Db, id: string, patch: TaskPatch): Task {
  const cur = getTask(db, id)
  if (!cur) throw new Error(`task not found: ${id}`)
  const next = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) }
  db.prepare(
    `UPDATE tasks SET project_id=?, title=?, prompt=?, pending_message=?, priority=?,
       scheduled_at=?, review_note=?, agent_override_id=?, updated_at=? WHERE id=?`
  ).run(
    next.projectId,
    next.title,
    next.prompt,
    next.pendingMessage,
    next.priority,
    next.scheduledAt ?? null,
    next.reviewNote,
    next.agentOverrideId ?? null,
    nowIso(),
    id
  )
  if (patch.dependsOn !== undefined) replaceDependencies(db, id, patch.dependsOn)
  return getTask(db, id)!
}

export function setTaskStatus(
  db: Db,
  id: string,
  status: TaskStatus,
  extra: {
    currentRunId?: string | null
    sessionId?: string | null
    pendingMessage?: string
    doneAt?: string | null
  } = {}
): Task {
  return inTransaction(db, () => {
    const cur = getTask(db, id)
    if (!cur) throw new Error(`task not found: ${id}`)
    const currentRunId =
      extra.currentRunId === undefined ? cur.currentRunId : extra.currentRunId
    const sessionId = extra.sessionId === undefined ? cur.sessionId : extra.sessionId
    const pendingMessage =
      extra.pendingMessage === undefined ? cur.pendingMessage : extra.pendingMessage
    const doneAt =
      extra.doneAt === undefined ? (status === 'done' ? nowIso() : cur.doneAt) : extra.doneAt
    db.prepare(
      `UPDATE tasks SET status=?, current_run_id=?, session_id=?, pending_message=?,
         done_at=?, updated_at=? WHERE id=?`
    ).run(status, currentRunId, sessionId, pendingMessage, doneAt, nowIso(), id)
    const task = getTask(db, id)!
    if (cur.status !== status) {
      if (cur.status === 'done') lifecycle(db, task, 'reopened')
      const events: Partial<Record<TaskStatus, HookEvent>> = { queued: 'queued', held: 'held', review: 'review', failed: 'failed', done: 'completed' }
      const event = events[status]
      if (event) lifecycle(db, task, event)
    }
    return task
  })
}

/**
 * Swap the session ID used for a resumed run.
 * The way back to reality when the CLI wrote its log under an ID Quuu did not assign.
 */
/**
 * Let go of the session. The next run opens a fresh one.
 *
 * Holding on to a conversation that cannot be continued (the other side is gone, it was invalidated,
 * the CLI cannot resume) leaves the task **unable to move under any operation**. The pending message
 * is dropped with it because a message with nowhere to continue would make the next run look like a
 * resume (text worth keeping is folded into the prompt by the caller before it gets here).
 */
export function clearTaskSession(db: Db, id: string): Task {
  db.prepare(
    "UPDATE tasks SET session_id=NULL, pending_message='', updated_at=? WHERE id=?"
  ).run(nowIso(), id)
  return getTask(db, id)!
}

/**
 * Park the task until a given moment (or clear the parking with null).
 *
 * Separate from `patchTask` because this is execution writing back what it learned, not a human
 * editing the task: nothing else about the task changes, and the run it is waiting on keeps its
 * current run ID and pending message.
 */
export function setTaskSchedule(db: Db, id: string, scheduledAt: string | null): Task {
  db.prepare('UPDATE tasks SET scheduled_at=?, updated_at=? WHERE id=?').run(
    scheduledAt,
    nowIso(),
    id
  )
  return getTask(db, id)!
}

export function setTaskSessionId(db: Db, id: string, sessionId: string): Task {
  db.prepare('UPDATE tasks SET session_id=?, updated_at=? WHERE id=?').run(sessionId, nowIso(), id)
  return getTask(db, id)!
}

/** Send-back / follow-up from chat. Queues what the next run will send. */
export function setPendingMessage(db: Db, id: string, message: string): Task {
  db.prepare('UPDATE tasks SET pending_message=?, updated_at=? WHERE id=?').run(
    message,
    nowIso(),
    id
  )
  return getTask(db, id)!
}

/**
 * Reserved message. Holds text written during a run, to be sent once it finishes.
 *
 * `setTaskStatus` never touches this column, so clearing `pending_message` when a run ends does not
 * sweep away what was handed over for later.
 */
export function setReservedMessage(db: Db, id: string, message: string): Task {
  db.prepare('UPDATE tasks SET reserved_message=?, updated_at=? WHERE id=?').run(
    message,
    nowIso(),
    id
  )
  return getTask(db, id)!
}

export function setTaskArchived(db: Db, id: string, archived: boolean): Task {
  return inTransaction(db, () => {
    const before = getTask(db, id)

    db.prepare('UPDATE tasks SET archived=?, updated_at=? WHERE id=?').run(
      b2i(archived),
      nowIso(),
      id
    )
    const task = getTask(db, id)!
    if (before && before.archived !== archived) lifecycle(db, task, archived ? 'archived' : 'restored')
    return task
  })
}

export function deleteTask(db: Db, id: string, emitLifecycle = true): void {
  return inTransaction(db, () => {
    const task = getTask(db, id)
    if (task && emitLifecycle) lifecycle(db, task, 'deleted')
    const logs = runSessionLogs(db, 'task_id = ?', id)
    if (!emitLifecycle) {
      logs.push(...hookSessionLogs(db, 'task_id = ?', id))
      db.prepare('DELETE FROM hook_runs WHERE task_id = ?').run(id)
      removeHookReport(db, id)
    }

    db.prepare('DELETE FROM runs WHERE task_id = ?').run(id)
    db.prepare('DELETE FROM task_review_bases WHERE task_id = ?').run(id)
    // Drop dependency edges in both directions, so a task that was waiting never stalls forever.
    db.prepare('DELETE FROM task_dependencies WHERE task_id = ? OR depends_on_id = ?').run(id, id)
    db.prepare('DELETE FROM tasks WHERE id = ?').run(id)
    // The run history is the conversations too. Last, so what the deleted rows named no longer counts as wanted.
    releaseSessionLogs(db, logs)
  })
}

export function countTasksByStatus(db: Db, status: TaskStatus): number {
  const r = db
    .prepare('SELECT COUNT(*) AS c FROM tasks WHERE status = ? AND archived = 0 AND project_id <> ? AND id NOT IN (SELECT task_id FROM assistant_checks)')
    .get(status, QUUU_PROJECT_ID) as Row
  return n(r.c)
}

/**
 * Queue ordering. Used by queries that alias tasks as `t` and projects as `p`.
 *
 * The leading key is "is there a follow-up". A task sent back from review is a run a human is sitting
 * in front of waiting for an answer, so perceived latency dominates entry order and priority.
 * The condition matches `isFollowupPending()` (that is the definition, this is its SQL form).
 *
 * After that: project priority -> task priority -> entry order.
 */
export const QUEUE_ORDER_BY = `ORDER BY
       CASE WHEN t.session_id IS NOT NULL AND TRIM(t.pending_message) <> '' THEN 0 ELSE 1 END ASC,
       p.priority ASC, t.priority ASC, t.seq ASC`

/**
 * Position in the queue (1-based). Drives the "Queue #3" display.
 * The order matches the claim conditions (follow-up -> project priority -> task priority -> entry
 * order), adjusted so blockers land ahead of the tasks waiting on them (`orderTasks`).
 * Pulling follow-ups to the front is carried by both `QUEUE_ORDER_BY` and `orderTasks`.
 *
 * A task scheduled for later has no position. It is not in line for the next free slot, and
 * numbering it would both push everything behind it down and promise a turn that is not coming.
 */
export function queuePositions(db: Db, now = nowIso()): Map<string, number> {
  const priorities = new Map(listProjects(db).map((p) => [p.id, p.priority]))
  const queued = listTasks(db, false, false).filter(
    (t) => t.status === 'queued' && (t.scheduledAt === null || t.scheduledAt <= now)
  )
  const map = new Map<string, number>()
  orderTasks(queued, (projectId) => priorities.get(projectId) ?? 99).forEach((t, i) =>
    map.set(t.id, i + 1)
  )
  return map
}

/** A reserved run slot. */
export interface SlotReservation {
  taskId: string
  title: string
  projectId: string
  /** The agent to keep free. null when it cannot be decided (only the project slot is reserved). */
  agentId: string | null
  /**
   * Why the slot is kept. Absent for a P0 task; `pull-request` while a task that just finished
   * waits to hear whether its Pull Request sends it straight back (`Scheduler.holdSlot`).
   */
  reason?: 'pull-request'
}

/**
 * The run slots reserved right now: every unfinished P0 task (`holdsSlot`).
 *
 * Running tasks already hold a real slot, so they are not counted (no double reservation for one task).
 * Done ends the reservation by itself; lowering the priority is how a human lets go of one early.
 * The agent to keep free is decided as "per-task override -> most recent run": a resume inherits the
 * same session as the last run, so the last agent is the least likely to be wrong.
 */
export function listSlotReservations(db: Db): SlotReservation[] {
  const rows = db
    .prepare(
      `SELECT t.id AS id, t.title AS title, t.project_id AS project_id,
              COALESCE(t.agent_override_id,
                (SELECT r.agent_id FROM runs r WHERE r.task_id = t.id
                 ORDER BY r.started_at DESC LIMIT 1)) AS agent_id
       FROM tasks t
       WHERE t.priority = ? AND t.archived = 0
         AND t.project_id <> ?
         AND t.status NOT IN ('running', 'done')
       ORDER BY t.seq`
    )
    .all(HOLDING_PRIORITY, QUUU_PROJECT_ID) as Row[]
  return rows.map((r) => ({
    taskId: s(r.id),
    title: s(r.title),
    projectId: s(r.project_id),
    agentId: sn(r.agent_id)
  }))
}

// ---------------------------------------------------------------------------
// Automated tasks
// ---------------------------------------------------------------------------

function toTaskRule(r: Row): TaskRule {
  return {
    id: s(r.id),
    projectId: s(r.project_id),
    name: s(r.name),
    prompt: s(r.prompt),
    priority: n(r.priority, 2) as Priority,
    agentOverrideId: sn(r.agent_override_id),
    whenIdle: i2b(r.when_idle),
    cron: s(r.cron),
    frequency: s(r.frequency) as TaskRule['frequency'],
    blockStatuses: parseJson<TaskStatus[]>(r.block_statuses, []),
    enabled: i2b(r.enabled),
    dueAt: sn(r.due_at),
    lastEnqueuedAt: sn(r.last_enqueued_at),
    sortOrder: n(r.sort_order),
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at)
  }
}

/**
 * When the rule may next enqueue, and when it last did.
 * Scheduling math belongs to automation; the repo only keeps the result.
 */
export type TaskRulePatch = Partial<TaskRuleInput> & {
  dueAt?: string | null
  lastEnqueuedAt?: string | null
}

export function listTaskRules(db: Db): TaskRule[] {
  return (
    db.prepare('SELECT * FROM task_rules ORDER BY sort_order, created_at').all() as Row[]
  ).map(toTaskRule)
}

export function listTaskRulesByProject(db: Db, projectId: string): TaskRule[] {
  return (
    db
      .prepare('SELECT * FROM task_rules WHERE project_id = ? ORDER BY sort_order, created_at')
      .all(projectId) as Row[]
  ).map(toTaskRule)
}

export function getTaskRule(db: Db, id: string): TaskRule | null {
  const r = db.prepare('SELECT * FROM task_rules WHERE id = ?').get(id) as Row | undefined
  return r ? toTaskRule(r) : null
}

export function insertTaskRule(
  db: Db,
  input: TaskRuleInput & { dueAt?: string | null },
  id = newId('rul')
): TaskRule {
  const ts = nowIso()
  db.prepare(
    `INSERT INTO task_rules (id, project_id, name, prompt, priority, agent_override_id,
       when_idle, cron, frequency, block_statuses, enabled, due_at, last_enqueued_at, sort_order,
       created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NULL,?,?,?)`
  ).run(
    id,
    input.projectId,
    input.name,
    input.prompt ?? '',
    input.priority ?? 2,
    input.agentOverrideId ?? null,
    b2i(input.whenIdle ?? false),
    input.cron ?? '',
    input.frequency ?? 'none',
    JSON.stringify(input.blockStatuses ?? []),
    b2i(input.enabled ?? true),
    input.dueAt ?? null,
    input.sortOrder ?? 0,
    ts,
    ts
  )
  return getTaskRule(db, id)!
}

export function updateTaskRule(db: Db, id: string, patch: TaskRulePatch): TaskRule {
  const cur = getTaskRule(db, id)
  if (!cur) throw new Error(`task rule not found: ${id}`)
  const next = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) }
  db.prepare(
    `UPDATE task_rules SET project_id=?, name=?, prompt=?, priority=?, agent_override_id=?,
       when_idle=?, cron=?, frequency=?, block_statuses=?, enabled=?, due_at=?, last_enqueued_at=?,
       sort_order=?, updated_at=? WHERE id=?`
  ).run(
    next.projectId,
    next.name,
    next.prompt,
    next.priority,
    next.agentOverrideId ?? null,
    b2i(next.whenIdle),
    next.cron,
    next.frequency,
    JSON.stringify(next.blockStatuses),
    b2i(next.enabled),
    next.dueAt ?? null,
    next.lastEnqueuedAt ?? null,
    next.sortOrder,
    nowIso(),
    id
  )
  return getTaskRule(db, id)!
}

/**
 * Delete the rule. Keep the tasks it created; only clear the mark of where they came from.
 *
 * What it produced are ordinary tasks, with reviews and history of their own. Wiping them out
 * because the rule was deleted would throw away a human's work.
 */
export function deleteTaskRule(db: Db, id: string): void {
  db.prepare('UPDATE tasks SET rule_id = NULL WHERE rule_id = ?').run(id)
  db.prepare('DELETE FROM task_rules WHERE id = ?').run(id)
}

/**
 * How many of the tasks that rule created are still in the given statuses.
 * Used for the duplicate check. Archived ones are not counted (the way out of one stuck task).
 */
export function countRuleTasks(db: Db, ruleId: string, statuses: TaskStatus[]): number {
  if (statuses.length === 0) return 0
  const placeholders = statuses.map(() => '?').join(',')
  const r = db
    .prepare(
      `SELECT COUNT(*) AS c FROM tasks
        WHERE rule_id = ? AND archived = 0 AND status IN (${placeholders})`
    )
    .get(ruleId, ...statuses) as Row
  return n(r.c)
}

/** Completed work still determines spacing after it is archived. */
export function lastRuleCompletedAt(db: Db, ruleId: string): string | null {
  const row = db.prepare("SELECT MAX(done_at) AS at FROM tasks WHERE rule_id = ? AND status = 'done'")
    .get(ruleId) as Row
  return sn(row.at)
}

/** How many tasks in that project are in the given statuses. Answers "is the queue empty". */
export function countProjectTasks(db: Db, projectId: string, statuses: TaskStatus[]): number {
  if (statuses.length === 0) return 0
  const placeholders = statuses.map(() => '?').join(',')
  const r = db
    .prepare(
      `SELECT COUNT(*) AS c FROM tasks
        WHERE project_id = ? AND archived = 0 AND status IN (${placeholders})`
    )
    .get(projectId, ...statuses) as Row
  return n(r.c)
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

export function insertRun(
  db: Db,
  run: Omit<Run, 'startedAt' | 'endedAt' | 'source' | 'externalKey'> & {
    startedAt?: string
    endedAt?: string | null
    source?: Run['source']
    externalKey?: string | null
  }
): Run {
  const agent = getAgent(db, run.agentId)
  db.prepare(
    `INSERT INTO runs (id, task_id, agent_id, resolved_from_group_id, session_id, kind, status,
       attempt, fallback_from_run_id, pid, cwd, command, args, prompt_preview, exit_code,
       error_kind, error_message, session_log_path, stdout_log_path, source, external_key,
       started_at, ended_at, log_adapter, limit_patterns, runner_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    run.id,
    run.taskId,
    run.agentId,
    run.resolvedFromGroupId ?? null,
    run.sessionId,
    run.kind,
    run.status,
    run.attempt,
    run.fallbackFromRunId ?? null,
    run.pid ?? null,
    run.cwd,
    run.command,
    JSON.stringify(run.args),
    run.promptPreview,
    run.exitCode ?? null,
    run.errorKind ?? null,
    run.errorMessage,
    run.sessionLogPath ?? null,
    run.stdoutLogPath,
    run.source ?? 'user',
    run.externalKey ?? null,
    run.startedAt ?? nowIso(),
    run.endedAt ?? null,
    run.logAdapter ?? agent?.logAdapter ?? 'stdout',
    JSON.stringify(run.limitPatterns ?? agent?.limitPatterns ?? []),
    run.runnerId ?? null
  )
  return getRun(db, run.id)!
}

export function getRun(db: Db, id: string): Run | null {
  const r = db.prepare('SELECT * FROM runs WHERE id = ?').get(id) as Row | undefined
  return r ? toRun(r) : null
}

export function updateRun(
  db: Db,
  id: string,
  patch: Partial<
    Pick<
      Run,
      | 'status'
      | 'pid'
      | 'exitCode'
      | 'errorKind'
      | 'errorMessage'
      // Realign with reality when the CLI wrote its log under an ID it assigned itself
      | 'sessionId'
      | 'sessionLogPath'
      | 'endedAt'
    >
  >
): Run {
  return inTransaction(db, () => {
    const cur = getRun(db, id)
    if (!cur) throw new Error(`run not found: ${id}`)
    const next = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) }
    db.prepare(
      `UPDATE runs SET status=?, pid=?, exit_code=?, error_kind=?, error_message=?,
         session_id=?, session_log_path=?, ended_at=? WHERE id=?`
    ).run(
      next.status,
      next.pid ?? null,
      next.exitCode ?? null,
      next.errorKind ?? null,
      next.errorMessage,
      next.sessionId,
      next.sessionLogPath ?? null,
      next.endedAt ?? null,
      id
    )
    const run = getRun(db, id)!
    const task = getTask(db, run.taskId)
    if (task && cur.status !== run.status) {
      if (run.status === 'running' && run.source !== 'imported') lifecycle(db, task, 'started', run)
      if (ACTIVE_RUN_STATUSES.includes(cur.status) && !ACTIVE_RUN_STATUSES.includes(run.status)) lifecycle(db, task, 'stopped', run)
    }
    return run
  })
}

/**
 * Session IDs already claimed by a run.
 *
 * Imported runs (source='imported') are not counted. If an ID mismatch got our own session imported
 * as an external one, refusing to re-bind it to the real run for that very reason defeats the point,
 * so the import side yields.
 */
export function claimedSessionIds(db: Db, exceptRunId: string): Set<string> {
  const rows = db
    .prepare("SELECT DISTINCT session_id FROM runs WHERE source = 'user' AND id <> ?")
    .all(exceptRunId) as Row[]
  return new Set(rows.map((r) => s(r.session_id)))
}

export function listRunsByTask(db: Db, taskId: string): Run[] {
  return (
    db
      .prepare('SELECT * FROM runs WHERE task_id = ? ORDER BY started_at DESC, rowid DESC')
      .all(taskId) as Row[]
  ).map(toRun)
}

export function listRunsForProjection(db: Db): Pick<Run, 'id' | 'status' | 'sessionId' | 'sessionLogPath' | 'startedAt'>[] {
  // Polling history needs identity and change markers, not every run's prompt and launch config.
  return (
    db.prepare('SELECT id, status, session_id, session_log_path, started_at FROM runs ORDER BY started_at DESC, rowid DESC').all() as Row[]
  ).map(row => ({ id: s(row.id), status: s(row.status) as Run['status'], sessionId: s(row.session_id), sessionLogPath: sn(row.session_log_path), startedAt: s(row.started_at) }))
}

export function getTaskReviewBase(db: Db, taskId: string): TaskReviewBase | null {
  const row = db.prepare('SELECT * FROM task_review_bases WHERE task_id = ?').get(taskId) as
    | Row
    | undefined
  if (!row) return null
  return {
    taskId: s(row.task_id),
    cwd: s(row.cwd),
    startedAt: s(row.started_at),
    baseHead: sn(row.base_head),
    baseTree: sn(row.base_tree)
  }
}

/** Only the first run fixes the baseline. A fallback or follow-up never overwrites it. */
export function insertTaskReviewBase(db: Db, input: TaskReviewBase): TaskReviewBase {
  db.prepare(
    `INSERT OR IGNORE INTO task_review_bases
       (task_id, cwd, started_at, base_head, base_tree)
     VALUES (?, ?, ?, ?, ?)`
  ).run(
    input.taskId,
    input.cwd,
    input.startedAt,
    input.baseHead ?? '',
    input.baseTree ?? ''
  )
  return getTaskReviewBase(db, input.taskId)!
}

/**
 * Re-record the session ID the launched CLI chose for itself.
 *
 * When the ID Quuu minted before launch is not handed to the CLI, the record points at an ID that
 * does not exist. Leaving that lie in place breaks import, `--resume` and the conversation view all
 * at once, so it is overwritten the moment the real one is known.
 */
export function setRunSessionId(
  db: Db,
  id: string,
  sessionId: string,
  sessionLogPath: string | null
): Run {
  db.prepare('UPDATE runs SET session_id=?, session_log_path=? WHERE id=?').run(
    sessionId,
    sessionLogPath,
    id
  )
  return getRun(db, id)!
}

/** A shared store cannot identify a session by path. Use null for those runs. */
export function hasOwnRunCovering(db: Db, cwd: string, atIso: string, adapter: LogAdapter, uniquePath: string | null): boolean {
  // A provisional ID can change until the CLI binds its log. Once bound, another log
  // belongs to a different session even if both CLIs are working in the same project.
  const row = db
    .prepare(
      `SELECT 1 AS x FROM runs
       WHERE source = 'user' AND runner_id IS NULL AND cwd = ? AND started_at <= ?
         AND (ended_at IS NULL OR ended_at >= ?)
         AND (session_log_path = ? OR (session_log_path IS NULL AND log_adapter IN (?, 'stdout')))
       LIMIT 1`
    )
    .get(cwd, atIso, atIso, uniquePath, adapter) as Row | undefined
  return row !== undefined
}

/**
 * A report generator started working in `cwd`.
 *
 * `until` is the moment Quuu would take it down. The window is bounded from the start because a
 * generation is not guaranteed a settle - the app can be gone before it ends, the task can be
 * deleted underneath it - and an unbounded one would keep every session started in that directory
 * afterwards out of import forever.
 */
export function openReportSession(db: Db, cwd: string, startedAt: string, until: string): void {
  db.prepare(
    'INSERT OR REPLACE INTO report_sessions (cwd, started_at, ended_at) VALUES (?,?,?)'
  ).run(cwd, startedAt, until)
}

/** The generation ended. Narrows the window from the bound to what actually happened. */
export function closeReportSession(db: Db, cwd: string, startedAt: string, endedAt: string): void {
  db.prepare('UPDATE report_sessions SET ended_at = ? WHERE cwd = ? AND started_at = ?')
    .run(endedAt, cwd, startedAt)
}

/**
 * Was a report being written there at that moment?
 *
 * The generator is an agent and leaves a session log like any other, so without this import reads
 * it as work somebody did outside Quuu and a task appears out of nowhere. Matched by place and
 * window, the same way a run Quuu started is matched.
 *
 * **Asked of `report_sessions`, never of the task's report row.** The row holds the report a task
 * has now; this question is about every generator Quuu has ever launched, including the ones whose
 * page has since been written over.
 */
export function hasOwnReportCovering(db: Db, cwd: string, atIso: string): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS x FROM report_sessions
       WHERE cwd = ? AND started_at <= ? AND ended_at >= ?
       LIMIT 1`
    )
    .get(cwd, atIso, atIso) as Row | undefined
  return row !== undefined
}

export function listActiveRuns(db: Db): Run[] {
  return (
    db
      .prepare(`SELECT * FROM runs WHERE status IN (${activePlaceholders}) ORDER BY started_at`)
      .all(...ACTIVE_RUN_STATUSES) as Row[]
  ).map(toRun)
}

/** The latest run per task. Goes into the snapshot's `runs`. */
export function listLatestRunPerTask(db: Db, includeInternal = true): Run[] {
  const filter = includeInternal ? '' : 'WHERE NOT EXISTS (SELECT 1 FROM assistant_checks c WHERE c.task_id = r.task_id)'
  return (
    db
      .prepare(
        `SELECT r.* FROM runs r
         JOIN (SELECT task_id, MAX(started_at) AS m FROM runs GROUP BY task_id) x
           ON x.task_id = r.task_id AND x.m = r.started_at
         ${filter}`
      )
      .all() as Row[]
  ).map(toRun)
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export function getSetting(db: Db, key: string): string | null {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as Row | undefined
  return r ? s(r.value) : null
}

export function setSetting(db: Db, key: string, value: string): void {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = ?'
  ).run(key, value, value)
}

/** Where app settings live. One JSON blob rather than a row per field. */
const APP_SETTINGS_KEY = 'app'

/**
 * App settings. **Every read goes through here.**
 *
 * Runtime values (the commit identity) are readable straight from the DB because handing a copy held
 * by App down to Runner produces a hard-to-trace skew where only the run started right after a
 * settings change uses the stale value.
 */
export function getAppSettings(db: Db): AppSettings {
  const raw = getSetting(db, APP_SETTINGS_KEY)
  if (!raw) return DEFAULT_SETTINGS
  try {
    const saved = JSON.parse(raw) as Partial<AppSettings> & { reportAgentId?: string }
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      /*
       * Before a group could write reports, the writer was one agent ID under its own name.
       * Carried over rather than defaulted away: dropping it leaves the feature switched on with
       * nobody to write, which shows up as reports quietly no longer appearing.
       */
      ...(saved.reportTargetId === undefined && saved.reportAgentId
        ? { reportTargetKind: 'agent' as const, reportTargetId: saved.reportAgentId }
        : {}),
      /*
       * Before each Pull Request prompt had its own switch, a written prompt was a sent prompt.
       * Carried over as on, so updating does not quietly stop what was working.
       */
      ...(saved.pullRequestFailureEnabled === undefined ? { pullRequestFailureEnabled: Boolean(saved.pullRequestFailurePrompt?.trim()) } : {}),
      ...(saved.pullRequestPendingEnabled === undefined ? { pullRequestPendingEnabled: Boolean(saved.pullRequestPendingPrompt?.trim()) } : {}),
      ...(saved.pullRequestConflictEnabled === undefined ? { pullRequestConflictEnabled: Boolean(saved.pullRequestConflictPrompt?.trim()) } : {}),
      sstpScripts: { ...DEFAULT_SETTINGS.sstpScripts, ...saved.sstpScripts },
      // Merge the nested object with the defaults too, not just the top level. Old versions have no appId / setupVersion.
      commitIdentity: {
        ...DEFAULT_SETTINGS.commitIdentity,
        ...saved.commitIdentity
      }
    }
  } catch {
    return DEFAULT_SETTINGS
  }
}

export function saveAppSettings(db: Db, settings: AppSettings): void {
  setSetting(db, APP_SETTINGS_KEY, JSON.stringify(settings))
}

// ---------------------------------------------------------------------------
// Ordering between tasks
// ---------------------------------------------------------------------------

/**
 * Blockers not satisfied yet. Empty means it may proceed.
 *
 * The condition is per dependency (`dependencyCleared`).
 * A blocker that no longer exists counts as satisfied,
 * so a dangling reference never leaves a task that can never move.
 */
export function unsatisfiedBlockers(db: Db, task: Task): Task[] {
  const blockers: Task[] = []
  for (const dep of task.dependsOn) {
    if (dep.taskId === task.id) continue
    const blocker = getTask(db, dep.taskId)
    if (!blocker) continue
    if (!dependencyCleared(blocker, dep.mode)) blockers.push(blocker)
  }
  return blockers
}

/** Are **all** blocker conditions satisfied? */
export function dependencySatisfied(db: Db, task: Task): boolean {
  return unsatisfiedBlockers(db, task).length === 0
}

/** Walk the dependency chain to see whether it would form a cycle. Self-dependencies are rejected here too. */
export function wouldCycle(db: Db, taskId: string, dependsOnIds: string[]): boolean {
  if (dependsOnIds.length === 0) return false
  const edges = new Map(
    listTasks(db, true).map((t) => [t.id, t.dependsOn.map((d) => d.taskId)] as const)
  )
  return wouldCycleIn(edges, taskId, dependsOnIds)
}

/** The tasks waiting on that task. */
export function dependents(db: Db, taskId: string): Task[] {
  const ids = (
    db.prepare('SELECT task_id FROM task_dependencies WHERE depends_on_id = ?').all(taskId) as Row[]
  ).map((r) => s(r.task_id))
  return ids.map((id) => getTask(db, id)).filter((t): t is Task => t !== null)
}

// ---------------------------------------------------------------------------
// Sync with the iPhone
// ---------------------------------------------------------------------------

/**
 * Run count per task.
 *
 * Answers "did it run again after the answer that was read on the iPhone"
 * (`decide` in `tasks/delayedRequest.ts`). One query at a time would mean one query per task on
 * every export, so they are all fetched in one pass.
 */
export function runCountsByTask(db: Db): Map<string, number> {
  const rows = db.prepare('SELECT task_id, COUNT(*) AS n FROM runs GROUP BY task_id').all() as Row[]
  return new Map(rows.map((r) => [s(r.task_id), n(r.n)]))
}

/** IDs of intents already handled. **The key that keeps one from being applied twice.** */
export function appliedIntentIds(db: Db): Set<string> {
  const rows = db.prepare('SELECT id FROM sync_intents').all() as Row[]
  return new Set(rows.map((r) => s(r.id)))
}

/** Record that an intent was handled. Ones not applied because they crossed are kept too. */
export function markIntentApplied(
  db: Db,
  intent: { id: string; device: string; seq: number; createdAt: string; op: { kind: string; taskId: string } },
  outcome: SyncOutcome,
  reason: string
): void {
  db.prepare(
    `INSERT INTO sync_intents (id, device, seq, task_id, kind, outcome, reason, created_at, applied_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET outcome = excluded.outcome, reason = excluded.reason`
  ).run(
    intent.id,
    intent.device,
    intent.seq,
    intent.op.taskId,
    intent.op.kind,
    outcome,
    reason,
    intent.createdAt,
    nowIso()
  )
}

/** The recent stubs listed on the receipt. Oldest first (the file keeps the newest at the end). */
export function recentReceipts(db: Db, limit: number): SyncReceipt[] {
  if (limit <= 0) return []
  const rows = db
    .prepare('SELECT * FROM sync_intents ORDER BY applied_at DESC, seq DESC LIMIT ?')
    .all(limit) as Row[]
  return rows
    .map((r) => ({
      intentId: s(r.id),
      device: s(r.device),
      seq: n(r.seq),
      taskId: s(r.task_id),
      at: s(r.applied_at),
      outcome: s(r.outcome) as SyncOutcome,
      reason: s(r.reason)
    }))
    .reverse()
}

/** Per-device "seen up to here" seq. Used to count what has not arrived yet. */
export function appliedSeqByDevice(db: Db): Map<string, number> {
  const rows = db
    .prepare('SELECT device, MAX(seq) AS m FROM sync_intents GROUP BY device')
    .all() as Row[]
  return new Map(rows.map((r) => [s(r.device), n(r.m)]))
}

/** Stubs that crossed (shown in the UI as operations that were not applied). */
export function recentConflicts(db: Db, limit: number): SyncReceipt[] {
  const rows = db
    .prepare("SELECT * FROM sync_intents WHERE outcome = 'conflict' ORDER BY applied_at DESC LIMIT ?")
    .all(limit) as Row[]
  return rows.map((r) => ({
    intentId: s(r.id),
    device: s(r.device),
    seq: n(r.seq),
    taskId: s(r.task_id),
    at: s(r.applied_at),
    outcome: 'conflict' as const,
    reason: s(r.reason)
  }))
}

/** SQL that narrows the auto-claim candidates. Claimability itself is defined by canClaimTask in execution/conditions. */
export function readyTaskIds(db: Db, now: string): Array<{ task_id: string; project_id: string }> {
  return db
    .prepare(
      `SELECT t.id AS task_id, t.project_id AS project_id
           FROM tasks t
           JOIN projects p ON p.id = t.project_id
           WHERE t.status = 'queued'
             AND t.archived = 0
             AND p.enabled = 1
             AND p.deleted_at IS NULL
             AND (t.scheduled_at IS NULL OR t.scheduled_at <= ?)
           ${QUEUE_ORDER_BY}`
    )
    .all(now) as Array<{ task_id: string; project_id: string }>
}

/** Find the import target for an external log from its wire identifier. */
export function findImportedRun(db: Db, key: string): { runId: string; taskId: string } | null {
  const row = db.prepare('SELECT id, task_id FROM runs WHERE external_key = ?').get(key) as { id: string; task_id: string } | undefined
  return row ? { runId: row.id, taskId: row.task_id } : null
}

/** Imports have no separate stdout receipt. Both references must follow a recovered parent log. */
export function setImportedLogPath(db: Db, runId: string, path: string): void {
  db.prepare("UPDATE runs SET session_log_path = ?, stdout_log_path = ? WHERE id = ? AND source = 'imported'")
    .run(path, path, runId)
}

export function managedSessionIds(db: Db): Set<string> {
  const rows = db.prepare("SELECT session_id FROM runs WHERE source = 'user' UNION SELECT json_extract(data, '$.sessionId') AS session_id FROM hook_runs WHERE json_extract(data, '$.kind') = 'agent' UNION SELECT session_id FROM assistant_forgotten_sessions").all() as { session_id: string }[]
  return new Set(rows.map(row => row.session_id))
}


/** A task keeps ownership independently of runs and later project setting changes. */
export interface TaskWorktree {
  taskId: string
  repository: string
  path: string
  cwd: string
  branch: string
  defaultBranch: string
  state: 'creating' | 'active' | 'integrated' | 'removed'
  integratedHead: string | null
}

export function getTaskWorktree(db: Db, taskId: string): TaskWorktree | null {
  const row = db.prepare('SELECT * FROM task_worktrees WHERE task_id = ?').get(taskId) as Row | undefined
  return row ? { taskId, repository: s(row.repository), path: s(row.path), cwd: s(row.cwd),
    branch: s(row.branch), defaultBranch: s(row.default_branch), state: s(row.state) as TaskWorktree['state'],
    integratedHead: sn(row.integrated_head) } : null
}

export function saveTaskWorktree(db: Db, tree: TaskWorktree): void {
  db.prepare(`INSERT INTO task_worktrees (task_id, repository, path, cwd, branch, default_branch, state, integrated_head)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(task_id) DO UPDATE SET repository=excluded.repository,
    path=excluded.path, cwd=excluded.cwd, branch=excluded.branch, default_branch=excluded.default_branch,
    state=excluded.state, integrated_head=excluded.integrated_head`)
    .run(tree.taskId, tree.repository, tree.path, tree.cwd, tree.branch, tree.defaultBranch, tree.state, tree.integratedHead)
}

export function setRunWorkspace(db: Db, runId: string, cwd: string, args: string[]): void {
  db.prepare('UPDATE runs SET cwd=?, args=? WHERE id=?').run(cwd, JSON.stringify(args), runId)
}

export function clearTaskReviewBase(db: Db, taskId: string): void {
  db.prepare('DELETE FROM task_review_bases WHERE task_id=?').run(taskId)
}

/** The feature records configured work in the same transaction as its triggering fact. */
type LifecycleRecorder = (task: Task, event: HookEvent, run?: Run) => void
const lifecycleRecorders = new WeakMap<Db, LifecycleRecorder>()
export function setLifecycleRecorder(db: Db, recorder: LifecycleRecorder | null): void {
  if (recorder) lifecycleRecorders.set(db, recorder)
  else lifecycleRecorders.delete(db)
}
/** Watchers that only look. They hear a fact once it has committed, never inside its transaction. */
type LifecycleObserver = (task: Task, event: HookEvent, run?: Run) => void
const lifecycleObservers = new WeakMap<Db, Set<LifecycleObserver>>()
export function observeLifecycle(db: Db, observer: LifecycleObserver): () => void {
  let observers = lifecycleObservers.get(db)
  if (!observers) lifecycleObservers.set(db, observers = new Set())
  observers.add(observer)
  return () => { observers.delete(observer) }
}
function lifecycle(db: Db, task: Task, event: HookEvent, run?: Run): void {
  if (isAssistantCheck(db, task.id)) return
  // Publishing an idea is not approval to run a global task-created hook.
  if (event === 'created' && db.prepare('SELECT 1 FROM assistant_proposals WHERE task_id = ?').get(task.id)) return
  // Conversations still publish facts (proposal discussion uses them), but never launch work hooks.
  if (!isBuiltInProject(task.projectId)) lifecycleRecorders.get(db)?.(task, event, run)
  for (const observer of lifecycleObservers.get(db) ?? []) afterCommit(db, () => observer(task, event, run))
}

export function saveHookRun(db: Db, run: StoredHookRun): void {
  db.prepare(`INSERT INTO hook_runs (id, task_id, project_id, status, data) VALUES (?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET status=excluded.status, data=excluded.data`)
    .run(run.id, run.taskId, run.projectId, run.status, JSON.stringify(run))
}
export function getHookRun(db: Db, id: string): StoredHookRun | null {
  const row = db.prepare('SELECT data FROM hook_runs WHERE id = ?').get(id) as Row | undefined
  return row ? JSON.parse(s(row.data)) as StoredHookRun : null
}
export function listHookRuns(db: Db, query: { taskId?: string; projectId?: string; active?: boolean; before?: number; limit?: number } = {}): StoredHookRun[] {
  const where: string[] = []
  const params: Array<string | number> = []
  if (query.taskId) { where.push('task_id = ?'); params.push(query.taskId) }
  if (query.projectId) { where.push('project_id = ?'); params.push(query.projectId) }
  if (query.active) where.push("status IN ('queued', 'starting', 'running')")
  if (query.before) { where.push('seq < ?'); params.push(query.before) }
  return (db.prepare(`SELECT data FROM hook_runs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY seq ${query.active ? 'ASC' : 'DESC'} LIMIT ?`)
    .all(...params, query.limit ?? (query.active ? -1 : 100)) as Row[]).map(row => JSON.parse(s(row.data)) as StoredHookRun)
}
export function hasPendingHooks(db: Db, projectId: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM hook_runs WHERE project_id = ? AND status IN ('queued', 'starting', 'running') LIMIT 1").get(projectId))
}


/** Hook sessions are auxiliary work even for providers that choose their own session IDs. */
export function hasOwnHookCovering(db: Db, cwd: string, atIso: string): boolean {
  return Boolean(db.prepare(`SELECT 1 FROM hook_runs WHERE json_extract(data, '$.cwd') = ? AND json_extract(data, '$.startedAt') <= ?
    AND COALESCE(json_extract(data, '$.endedAt'), '9999') >= ? LIMIT 1`).get(cwd, atIso, atIso))
}


export function queueHookReport(db: Db, taskId: string): void {
  db.prepare('INSERT OR IGNORE INTO hook_pending_reports (task_id) VALUES (?)').run(taskId)
}
export function pendingHookReports(db: Db): string[] {
  return (db.prepare('SELECT task_id FROM hook_pending_reports').all() as Row[]).map(row => s(row.task_id))
}
export function removeHookReport(db: Db, taskId: string): void {
  db.prepare('DELETE FROM hook_pending_reports WHERE task_id = ?').run(taskId)
}


// Remote execution journals contain instructions and receipts, never issued GitHub tokens.
// Updating in place keeps the rowid, so heartbeats never move a Runner: the list stays in pairing order.
export function saveRemoteRunner(db: Db, runner: RemoteRunner): void {
  db.prepare('INSERT INTO remote_runners (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data').run(runner.id, JSON.stringify(runner))
}
export function listRemoteRunners(db: Db): RemoteRunner[] {
  return (db.prepare('SELECT data FROM remote_runners ORDER BY rowid').all() as Array<{ data: string }>).map(r => JSON.parse(r.data) as RemoteRunner)
}
export function saveRunnerWorkspace(db: Db, workspace: RunnerWorkspace): void {
  db.prepare('INSERT OR REPLACE INTO runner_workspaces (task_id, data) VALUES (?, ?)').run(workspace.taskId, JSON.stringify(workspace))
}
export function getRunnerWorkspace(db: Db, taskId: string): RunnerWorkspace | null {
  const row = db.prepare('SELECT data FROM runner_workspaces WHERE task_id = ?').get(taskId) as { data: string } | undefined
  return row ? JSON.parse(row.data) as RunnerWorkspace : null
}
export function saveRemoteJob(db: Db, job: RemoteJob): void {
  db.prepare('INSERT OR REPLACE INTO runner_jobs (id, runner_id, task_id, status, data) VALUES (?, ?, ?, ?, ?)')
    .run(job.id, job.runnerId, job.taskId, job.status, JSON.stringify(job))
}
export function getRemoteJob(db: Db, id: string): RemoteJob | null {
  const row = db.prepare('SELECT data FROM runner_jobs WHERE id = ?').get(id) as { data: string } | undefined
  return row ? JSON.parse(row.data) as RemoteJob : null
}
export function listRemoteJobs(db: Db, runnerId?: string): RemoteJob[] {
  const rows = runnerId ? db.prepare('SELECT data FROM runner_jobs WHERE runner_id = ? AND status <> ?').all(runnerId, 'finished')
    : db.prepare('SELECT data FROM runner_jobs WHERE status <> ?').all('finished')
  return (rows as Array<{ data: string }>).map(row => JSON.parse(row.data) as RemoteJob)
}

export function isAssistantCheck(db: Db, taskId: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM assistant_checks WHERE task_id = ?').get(taskId))
}
export function getAssistantTurn(db: Db, runId: string): AssistantTurn | null {
  const row = db.prepare('SELECT data FROM assistant_turns WHERE run_id = ?').get(runId) as Row | undefined
  return row ? JSON.parse(s(row.data)) as AssistantTurn : null
}
export function saveAssistantTurn(db: Db, turn: AssistantTurn): void {
  db.prepare('INSERT INTO assistant_turns (run_id, task_id, data) VALUES (?, ?, ?) ON CONFLICT(run_id) DO UPDATE SET data=excluded.data')
    .run(turn.runId, turn.taskId, JSON.stringify(turn))
}

/** A unique prompt marker separates repeated acknowledgements even in logs without timestamps. */
export function assistantTurnHasReply(db: Db, key: string, generation: string, marker: string): boolean {
  const anchor = db.prepare(`SELECT MAX(ordinal) AS ordinal FROM session_messages
    WHERE log_key = ? AND generation = ? AND json_extract(message, '$.role') = 'user'
      AND COALESCE(json_extract(message, '$.isSidechain'), 0) = 0
      AND EXISTS (SELECT 1 FROM json_each(message, '$.blocks') block
        WHERE json_extract(block.value, '$.kind') = 'text' AND INSTR(json_extract(block.value, '$.text'), ?) > 0)`)
    .get(key, generation, marker) as Row
  if (anchor.ordinal === null) return false
  return Boolean(db.prepare(`SELECT 1 FROM session_messages WHERE log_key = ? AND generation = ? AND ordinal > ?
    AND json_extract(message, '$.role') = 'assistant' AND COALESCE(json_extract(message, '$.isSidechain'), 0) = 0
    AND EXISTS (SELECT 1 FROM json_each(message, '$.blocks') block WHERE
      (json_extract(block.value, '$.kind') = 'text' AND LENGTH(${ASSISTANT_TEXT}) > 0)
      OR json_extract(block.value, '$.kind') = 'image') LIMIT 1`).get(key, generation, n(anchor.ordinal)))
}
/** Only a new user turn beyond the captured history can own a new reply. */
export function assistantReplyAfter(db: Db, key: string, generation: string,
  boundary: { verified: boolean; afterMessageId: string | null }, startedAt: string): boolean {
  const before = boundary.afterMessageId === null ? -1 : db.prepare(
    "SELECT ordinal FROM session_messages WHERE log_key = ? AND generation = ? AND json_extract(message, '$.id') = ?"
  ).get(key, generation, boundary.afterMessageId) as Row | undefined
  if (before === undefined) return false
  const ordinal = before === -1 ? -1 : n(before.ordinal)
  const anchor = db.prepare(`SELECT MAX(ordinal) AS ordinal FROM session_messages
    WHERE log_key = ? AND generation = ? AND ordinal > ? AND json_extract(message, '$.role') = 'user'
      AND COALESCE(json_extract(message, '$.isSidechain'), 0) = 0
      AND (? OR julianday(json_extract(message, '$.timestamp')) >= julianday(?))`)
    .get(key, generation, ordinal, boundary.verified ? 1 : 0, startedAt) as Row
  if (anchor.ordinal === null) return false
  return Boolean(db.prepare(`SELECT 1 FROM session_messages WHERE log_key = ? AND generation = ? AND ordinal > ?
    AND json_extract(message, '$.role') = 'assistant' AND COALESCE(json_extract(message, '$.isSidechain'), 0) = 0
    AND EXISTS (SELECT 1 FROM json_each(message, '$.blocks') block WHERE
      (json_extract(block.value, '$.kind') = 'text' AND LENGTH(${ASSISTANT_TEXT}) > 0)
      OR json_extract(block.value, '$.kind') = 'image') LIMIT 1`).get(key, generation, n(anchor.ordinal)))
}

export function listAssistantChecks(db: Db): AssistantCheck[] {
  return (db.prepare('SELECT data FROM assistant_checks ORDER BY rowid DESC').all() as Row[]).map(row => JSON.parse(s(row.data)) as AssistantCheck)
}
export function saveAssistantCheck(db: Db, check: AssistantCheck): void {
  db.prepare('INSERT INTO assistant_checks (task_id, data) VALUES (?, ?) ON CONFLICT(task_id) DO UPDATE SET data=excluded.data').run(check.taskId, JSON.stringify(check))
}
export function listAssistantProposals(db: Db): AssistantProposal[] {
  return (db.prepare('SELECT data FROM assistant_proposals ORDER BY rowid DESC').all() as Row[]).map(row => JSON.parse(s(row.data)) as AssistantProposal)
}
export function saveAssistantProposal(db: Db, proposal: AssistantProposal): void {
  db.prepare('INSERT INTO assistant_proposals (task_id, data) VALUES (?, ?) ON CONFLICT(task_id) DO UPDATE SET data=excluded.data').run(proposal.taskId, JSON.stringify(proposal))
}
export function assistantReads(db: Db): Map<string, string> {
  return new Map((db.prepare('SELECT task_id, revision FROM assistant_reads').all() as Row[]).map(row => [s(row.task_id), s(row.revision)]))
}
export function readAssistantThread(db: Db, taskId: string, revision: string): void {
  db.prepare('INSERT INTO assistant_reads (task_id, revision) VALUES (?, ?) ON CONFLICT(task_id) DO UPDATE SET revision=excluded.revision').run(taskId, revision)
}

export function clearAssistantHistory(db: Db): void {
  db.exec('DELETE FROM assistant_proposals; DELETE FROM assistant_reads; DELETE FROM assistant_checks;')
}

export function forgetAssistantSessions(db: Db, taskIds: string[]): void {
  const runs = db.prepare('INSERT OR IGNORE INTO assistant_forgotten_sessions SELECT session_id FROM runs WHERE task_id = ?')
  const hooks = db.prepare("INSERT OR IGNORE INTO assistant_forgotten_sessions SELECT json_extract(data, '$.sessionId') FROM hook_runs WHERE task_id = ? AND json_extract(data, '$.sessionId') IS NOT NULL")
  for (const id of taskIds) { runs.run(id); hooks.run(id) }
}

/** Preview only prose, without moving tool payloads or images into global app snapshots. */
export function assistantThreadSummary(db: Db, key: string, generation: string): { preview: string; replies: number; revision: string } {
  const filter = `log_key = ? AND generation = ? AND json_extract(message, '$.role') = 'assistant'
    AND COALESCE(json_extract(message, '$.isSidechain'), 0) = 0
    AND EXISTS (SELECT 1 FROM json_each(message, '$.blocks') block
      WHERE json_extract(block.value, '$.kind') = 'text' AND LENGTH(${ASSISTANT_TEXT}) > 0)`
  const count = db.prepare(`SELECT COUNT(*) AS total FROM session_messages WHERE ${filter}`).get(key, generation) as Row
  const latest = db.prepare(`SELECT json_extract(latest.message, '$.id') AS id, GROUP_CONCAT(json_extract(block.value, '$.text'), char(10)) AS preview
    FROM (SELECT message FROM session_messages WHERE ${filter} ORDER BY ordinal DESC LIMIT 1) latest,
      json_each(latest.message, '$.blocks') block WHERE json_extract(block.value, '$.kind') = 'text'`).get(key, generation) as Row
  const preview = sn(latest.preview) ?? ''
  const revision = n(count.total) ? createHash('sha256').update(JSON.stringify([key, count.total, latest.id, preview])).digest('hex') : ''
  return { preview: preview.slice(0, 1200), replies: n(count.total), revision }
}
