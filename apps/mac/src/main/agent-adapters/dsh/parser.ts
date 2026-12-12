import type { SessionBlock, SessionMessage } from '../../session/types.js'
import { firstDifference } from '../messageDifference.js'
import type { StoreReloadResult } from '../parserUtil.js'
import { collectText, firstLine } from '../parserUtil.js'
import { object, readDshRecords, timestamp } from './store.js'

const TARGET_KEYS = ['command', 'file_path', 'path', 'pattern', 'query', 'url']

/**
 * Converts a DSH persisted session (`session.v4.jsonl.zstd` / `.jsonl`) into `SessionMessage` rows.
 *
 * DSH stores compressed Zstandard frame streams rather than plain append-only text, so like Cursor
 * and opencode this parser reloads the full session on change and reports where the difference from
 * the previous snapshot begins.
 */
export class DshSessionParser {
  messages: SessionMessage[] = []
  title: string | null = null

  reload(logPath: string, _sessionId: string): StoreReloadResult {
    const records = readDshRecords(logPath)
    if (records === null) return { changedFromIndex: -1, readSucceeded: false }

    const next: SessionMessage[] = []
    const toolIndex = new Map<string, { m: number; b: number }>()
    let cwd: string | undefined
    let currentModel: string | null = null
    let explicitTitle: string | null = null
    let fallbackTitle: string | null = null
    let lastAssistantKey: string | null = null

    for (let i = 0; i < records.length; i++) {
      const entry = records[i]
      const type = entry.type
      const data = object(entry.data)
      const time = timestamp(entry.time)
      const seq = typeof entry.seq === 'number' ? entry.seq : i

      if (type === 'session') {
        if (typeof entry.cwd === 'string' && entry.cwd.length > 0) cwd = entry.cwd
        continue
      }

      if (type === 'model/selection') {
        if (typeof data.model === 'string' && data.model.length > 0) currentModel = data.model
        continue
      }

      if (type === 'session/title') {
        if (typeof data.title === 'string' && data.title.trim().length > 0) {
          explicitTitle = data.title.trim()
        }
        continue
      }

      if (type === 'user/message') {
        // DSH injects workspace instructions, skills, and time context as `user/message` rows too;
        // only rows with `source.kind === 'user'` are what the human typed.
        const source = object(data.source)
        if (source.kind !== 'user') continue
        const text = collectText(data.content)
        if (text.trim().length === 0) continue
        if (!fallbackTitle) fallbackTitle = firstLine(text)
        const id = typeof data.id === 'string' && data.id ? `dsh_${data.id}` : `dsh_u_${seq}`
        next.push({
          id,
          role: 'user',
          isSidechain: false,
          timestamp: time,
          model: null,
          blocks: [{ kind: 'text', text }],
          ...(cwd ? { cwd } : {})
        })
        lastAssistantKey = null
        continue
      }

      if (type === 'assistant/message') {
        const message = object(data.message)
        const blocks = parseAssistantContent(message.content)
        if (blocks.length === 0) continue
        const id =
          typeof message.id === 'string' && message.id
            ? `dsh_${message.id}`
            : `dsh_a_${seq}`
        next.push({
          id,
          role: 'assistant',
          isSidechain: false,
          timestamp: time,
          model: currentModel,
          blocks,
          ...(cwd ? { cwd } : {})
        })
        lastAssistantKey = stepKey(data)
        continue
      }

      if (type === 'tool/call') {
        const callId =
          typeof data.callId === 'string' && data.callId.length > 0
            ? data.callId
            : `dsh_tool_${seq}`
        const input = parseArguments(data.arguments)
        const block: SessionBlock = {
          kind: 'tool',
          tool: {
            id: callId,
            name: typeof data.name === 'string' && data.name ? data.name : 'tool',
            input,
            target: targetOf(input),
            result: null,
            isError: false,
            images: []
          }
        }
        const key = stepKey(data)
        const prev = next[next.length - 1]
        if (prev && prev.role === 'assistant' && key !== null && key === lastAssistantKey) {
          const b = prev.blocks.length
          prev.blocks.push(block)
          toolIndex.set(callId, { m: next.length - 1, b })
        } else {
          const m = next.length
          next.push({
            id: `dsh_tc_${seq}`,
            role: 'assistant',
            isSidechain: false,
            timestamp: time,
            model: currentModel,
            blocks: [block],
            ...(cwd ? { cwd } : {})
          })
          toolIndex.set(callId, { m, b: 0 })
          lastAssistantKey = key
        }
        continue
      }

      if (type === 'tool/result') {
        // Compaction rewrites older results in the surface; keep only appended results.
        if (typeof entry.surfaceOp === 'string' && entry.surfaceOp !== 'append') continue
        const message = object(data.message)
        const source = object(message.source)
        const callId =
          typeof message.toolCallId === 'string'
            ? message.toolCallId
            : typeof source.callId === 'string'
              ? source.callId
              : null
        if (!callId) continue
        const loc = toolIndex.get(callId)
        if (!loc) continue
        const block = next[loc.m]?.blocks[loc.b]
        if (block?.kind === 'tool') {
          const error = object(data.error)
          const text = collectText(message.content)
          block.tool.result =
            text.length > 0
              ? text
              : typeof error.message === 'string'
                ? error.message
                : ''
          block.tool.isError = message.isError === true
        }
        continue
      }
    }

    const changed = firstDifference(this.messages, next)
    this.messages = next
    this.title = explicitTitle ?? fallbackTitle
    return { changedFromIndex: changed, readSucceeded: true }
  }
}

function stepKey(data: Record<string, unknown>): string | null {
  if (typeof data.turn !== 'number' || typeof data.step !== 'number') return null
  return `${data.turn}:${data.step}`
}

function parseAssistantContent(content: unknown): SessionBlock[] {
  if (typeof content === 'string') return content.trim().length > 0 ? [{ kind: 'text', text: content }] : []
  if (!Array.isArray(content)) return []
  const blocks: SessionBlock[] = []
  for (const raw of content) {
    const part = object(raw)
    if (part.type === 'reasoning' && typeof part.text === 'string' && part.text.trim().length > 0) {
      blocks.push({ kind: 'thinking', text: part.text })
    } else if (part.type === 'text' && typeof part.text === 'string' && part.text.trim().length > 0) {
      blocks.push({ kind: 'text', text: part.text })
    }
  }
  return blocks
}

function parseArguments(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw ?? {}
  if (raw.trim().length === 0) return {}
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return raw
  }
}

function targetOf(input: unknown): string | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const values = input as Record<string, unknown>
  for (const key of TARGET_KEYS) {
    const value = values[key]
    if (typeof value === 'string' && value.length > 0) return value
  }
  return null
}
