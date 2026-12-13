import { mkdirSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Where the app's data lives.
 *
 * Depending on Electron's app.getPath would make this unusable outside main
 * (tests), so it can be overridden via environment variables and is evaluated
 * on every call (not fixed at import time).
 *
 * The directory and the DB filename **stay under the old name (taskd)**.
 * Changing them during the rename to Quuu would strand existing tasks and run
 * history (the app would look at an empty new location, so everything appears
 * gone). The public name and the storage name are treated as separate things.
 */
export function userDataDir(): string {
  if (process.env.QUUU_USER_DATA) return process.env.QUUU_USER_DATA
  // Where each OS keeps an app's data; the CLI's client mirrors this (client/http.ts)
  if (process.platform === 'win32') return join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'taskd')
  return join(homedir(), 'Library', 'Application Support', 'taskd')
}

export function dbPath(): string {
  return join(userDataDir(), 'taskd.db')
}

export function runLogDir(): string {
  return join(userDataDir(), 'logs')
}



/** Root where Claude Code writes session logs. */
export function claudeProjectsDir(): string {
  return process.env.QUUU_CLAUDE_PROJECTS_DIR ?? join(homedir(), '.claude', 'projects')
}

/** Directory where Claude Code keeps pid files only for running sessions. */
export function claudeSessionsDir(): string {
  return process.env.QUUU_CLAUDE_SESSIONS_DIR ?? join(homedir(), '.claude', 'sessions')
}

/** Root where Codex writes rollout logs (session logs). */
export function codexSessionsDir(): string {
  return process.env.QUUU_CODEX_SESSIONS_DIR ?? join(homedir(), '.codex', 'sessions')
}

/** Directory where Codex keeps a lock file per open thread. A held lock is not, by itself, a live turn. */
export function codexLocksDir(): string {
  return process.env.QUUU_CODEX_LOCKS_DIR ?? join(homedir(), '.codex', 'thread-writer-locks')
}

/** Root where the Cursor CLI (cursor-agent) keeps chats. */
export function cursorChatsDir(): string {
  return process.env.QUUU_CURSOR_CHATS_DIR ?? join(homedir(), '.cursor', 'chats')
}

/**
 * Where cursor-agent opens a log per running process.
 *
 * `$TMPDIR/cursor-agent-logs-<uid>/session-<time>-<pid>-<n>.log` (observed).
 * The name contains the pid, so this is the only clue that lets us count
 * "sessions running right now", the same way Claude Code's
 * `~/.claude/sessions/<pid>.json` does.
 */
export function cursorAgentLogsDir(): string {
  const override = process.env.QUUU_CURSOR_AGENT_LOGS_DIR
  if (override) return override
  return join(tmpdir(), `cursor-agent-logs-${process.getuid?.() ?? 0}`)
}

/** Root where the Grok CLI keeps sessions. */
export function grokSessionsDir(): string {
  return process.env.QUUU_GROK_SESSIONS_DIR ?? join(homedir(), '.grok', 'sessions')
}

// An override redirects both layouts, so an isolated run never consults the real Grok home.
export function grokAgentHostSessionsDir(): string {
  return process.env.QUUU_GROK_SESSIONS_DIR ?? join(homedir(), '.grok', 'agent-host', 'sessions')
}

/** Pi's session root; its own overrides also apply when inherited by Quuu. */
export function piSessionsDir(): string {
  return process.env.QUUU_PI_SESSIONS_DIR ?? process.env.PI_CODING_AGENT_SESSION_DIR ??
    join(process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent'), 'sessions')
}

/** DeepSeek Harness (`dsh`) session root; `DSH_HOME` applies when inherited by Quuu. */
export function dshSessionsDir(): string {
  if (process.env.QUUU_DSH_SESSIONS_DIR) return process.env.QUUU_DSH_SESSIONS_DIR
  const rawHome = process.env.DSH_HOME?.trim()
  const base = rawHome
    ? rawHome === '~'
      ? homedir()
      : rawHome.startsWith('~/') || rawHome.startsWith('~\\')
        ? join(homedir(), rawHome.slice(2))
        : rawHome
    : join(homedir(), '.dsh')
  return join(base, 'sessions')
}

/** Root where the GitHub Copilot CLI keeps sessions. */
export function copilotSessionsDir(): string {
  return process.env.QUUU_COPILOT_SESSIONS_DIR ?? join(homedir(), '.copilot', 'session-state')
}

/**
 * Where the Antigravity CLI (`agy`) keeps everything it wrote.
 *
 * It shares `~/.gemini` with the other Gemini tools, so the CLI's own root is one level in.
 */
export function agyDataDir(): string {
  return process.env.QUUU_AGY_DIR ?? join(homedir(), '.gemini', 'antigravity-cli')
}

/**
 * Root of the Antigravity CLI's conversations.
 * One directory per conversation; the transcript sits under `.system_generated/logs/`.
 */
export function agyBrainDir(): string {
  return join(agyDataDir(), 'brain')
}

/**
 * The newest conversation per directory, as `{ "<cwd>": "<conversationId>" }`.
 *
 * The only place the Antigravity CLI writes a working directory at all: neither the transcript
 * nor the conversation store names one (measured).
 */
export function agyConversationsCachePath(): string {
  return join(agyDataDir(), 'cache', 'last_conversations.json')
}

/** Titles the Antigravity CLI generates. One `<conversationId>.pbtxt` per conversation. */
export function agyAnnotationsDir(): string {
  return join(agyDataDir(), 'annotations')
}

/**
 * The one SQLite store the opencode CLI keeps **every** session in.
 *
 * Unlike every other CLI here there is no file per session, so a session is identified by its id
 * inside this store, never by a path (`session/opencodeStore.ts`).
 */
export function opencodeDbPath(): string {
  return (
    process.env.QUUU_OPENCODE_DB ??
    join(homedir(), '.local', 'share', 'opencode', 'opencode.db')
  )
}

/**
 * Where the launch scripts handed to the terminal live.
 *
 * Under the app's data, not `/tmp`. Nothing deletes them right after handoff,
 * and "Open logs and data folder" lets you read the actual file, so what was
 * launched can be traced afterwards.
 */
export function terminalScriptDir(): string {
  return join(userDataDir(), 'terminal')
}

export function terminalScriptPath(id: string): string {
  const dir = terminalScriptDir()
  mkdirSync(dir, { recursive: true })
  // The extension is `.command`. Terminal treats these as "open = execute". Windows runs a `.cmd`
  return join(dir, `${id}${process.platform === 'win32' ? '.cmd' : '.command'}`)
}

/**
 * Where to look for IDEs / editors.
 *
 * JetBrains Toolbox installs under `~/Applications/JetBrains Toolbox/`.
 * Direct installs go to `/Applications`. Checking only one misses the other's copy.
 */
export function applicationDirs(): string[] {
  const override = process.env.QUUU_APPLICATION_DIRS
  if (override) return override.split(':').filter((p) => p.length > 0)
  const home = homedir()
  return [
    '/Applications',
    join(home, 'Applications'),
    join(home, 'Applications', 'JetBrains Toolbox'),
    '/Applications/JetBrains Toolbox'
  ]
}

export function ensureAppDirs(): void {
  mkdirSync(userDataDir(), { recursive: true })
  mkdirSync(runLogDir(), { recursive: true })
}

/** Path of a run log. Creates the directory if missing. */
export function runLogPath(runId: string): string {
  const dir = runLogDir()
  mkdirSync(dir, { recursive: true })
  return join(dir, `${runId}.log`)
}

/**
 * Path where the exit code is written.
 *
 * Agents keep running across Quuu restarts, so the exit code can't rely on the
 * parent's `exit` event alone. The detached collector writes it here; the next launch picks it up.
 */
export function runExitPath(runId: string): string {
  const dir = runLogDir()
  mkdirSync(dir, { recursive: true })
  return join(dir, `${runId}.exit`)
}

/**
 * Root of generated task and project reports.
 *
 * The pages are written by an agent, so this doubles as the **only place the report view is
 * allowed to read from**. Keeping that boundary in one function means the view and the writer
 * cannot drift apart into "shows a file nobody generated".
 */
export function reportRoot(): string {
  return join(userDataDir(), 'reports')
}

/**
 * Where one task's or project's report lives. Creates the directory if missing.
 *
 * The durable report page and the generator's temporary output and exit receipt sit together.
 * Execution receipts are removed after settlement; later diagnosis belongs in OTel.
 */
export function reportDir(taskId: string): string {
  const dir = join(reportRoot(), safeSegment(taskId))
  mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * A task ID as a single path segment.
 *
 * IDs are minted by Quuu, but a report path is also built from values that crossed IPC, and a
 * traversal here would let a caller name a file outside the report root.
 */
function safeSegment(id: string): string {
  const cleaned = id.replace(/[^A-Za-z0-9_-]/g, '')
  if (cleaned.length === 0) throw new Error(`unusable id for a report path: ${id}`)
  return cleaned
}
