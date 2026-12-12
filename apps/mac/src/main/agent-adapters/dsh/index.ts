import { dshCli } from '../../agent-clis/dsh.js'
import { invocationFor } from '../../agent-clis/invocation.js'
import { modelArgument } from '../limitScope.js'
import { START_GRACE_MS, closestTo } from '../sessionLookup.js'
import type { AgentAdapter } from '../types.js'
import { external } from './external.js'
import { layout, sessionCandidates } from './layout.js'
import { DshSessionParser } from './parser.js'
import { classifyDetachedDshResult, classifyDshResult } from './result.js'
import { dshSessionIdInStdout } from './stdout.js'

export const dshAdapter: AgentAdapter = {
  id: 'dsh',
  cli: dshCli,
  invoke: invocationFor(dshCli),
  layout,
  external,
  sessionCandidates,
  sessionIdInStdout: dshSessionIdInStdout,
  recoverSessionId: (lookup) =>
    closestTo(
      sessionCandidates(lookup.cwd)
        .filter(
          (c) => c.bornMs >= lookup.startedAtMs - START_GRACE_MS && !lookup.claimed.has(c.sessionId)
        )
        .map((c) => ({ sessionId: c.sessionId, startedAtMs: c.bornMs })),
      lookup.startedAtMs
    ),
  idleWindowMs: 3 * 60 * 1000,
  parserVersion: 'v1',
  createParser: () => new DshSessionParser(),
  classify: classifyDshResult,
  classifyDetached: classifyDetachedDshResult,
  // DSH profiles can route to different local or remote providers, so one CLI is not one account.
  limitScope: () => ({ kind: 'unstated' }),
  modelOf: (definition) => modelArgument(definition.argsTemplate),
  retryAt: () => null
}
