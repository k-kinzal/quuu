import { grokCli } from '../../agent-clis/grok.js'
import { invocationFor } from '../../agent-clis/invocation.js'
import { BlobChatParser } from '../blobChatParser.js'
import { jsonLogMentions } from '../discovery.js'
import { collectText, extractUserQuery } from '../parserUtil.js'
import { classifyDetachedResult, classifyRunResult } from '../result.js'
import { START_GRACE_MS, closestTo } from '../sessionLookup.js'
import { modelArgument, readLimitScope } from '../limitScope.js'
import type { AgentAdapter } from '../types.js'
import { external } from './external.js'
import { layout, sessionCandidates } from './layout.js'
import { GrokSessionParser } from './parser.js'
import { isGrokStore, readGrokChat } from './store.js'

export const grokAdapter: AgentAdapter = {
  id: 'grok',
  cli: grokCli,
  invoke: invocationFor(grokCli),
  layout,
  sessionCandidates,
  logMentions: (candidate, head) => {
    if (!isGrokStore(candidate.logPath)) return jsonLogMentions(candidate, head)
    return readGrokChat(candidate.logPath, candidate.sessionId, 8)?.messages.some(message => {
      if (message.role !== 'user') return false
      const raw = collectText(message.content)
      const query = extractUserQuery(raw)
      return query !== raw && query.includes(head)
    }) ?? false
  },
  external,
  recoverSessionId: lookup => closestTo(sessionCandidates(lookup.cwd)
    .filter(candidate => candidate.bornMs >= lookup.startedAtMs - START_GRACE_MS && !lookup.claimed.has(candidate.sessionId))
    .map(candidate => ({ sessionId: candidate.sessionId, startedAtMs: candidate.bornMs })), lookup.startedAtMs),

  idleWindowMs: 3 * 60 * 1000,
  parserVersion: 'v3',
  createParser: (_namespace, buffer, path) => path && isGrokStore(path)
    ? new BlobChatParser('grok', readGrokChat)
    : new GrokSessionParser(buffer),
  classify: classifyRunResult,
  classifyDetached: classifyDetachedResult,
  limitScope: readLimitScope,
  modelOf: definition => modelArgument(definition.argsTemplate),
  retryAt: () => null
}
