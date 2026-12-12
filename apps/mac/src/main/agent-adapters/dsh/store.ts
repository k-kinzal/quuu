import { readFileSync } from 'node:fs'
import { zstdDecompressSync } from 'node:zlib'

const ZSTD_MAGIC = 0xfd2fb528

interface FrameRange {
  start: number
  end: number
}

/**
 * Locate complete Zstandard frames in a concatenated-frame stream.
 *
 * DSH appends each durable batch as an independent Zstandard frame, so a reader observing a live
 * write may meet an incomplete trailing frame. Returning only complete frames keeps the session
 * readable mid-turn instead of failing the whole reload.
 */
function scanCompleteFrames(buffer: Buffer, maxFrames = Number.POSITIVE_INFINITY): FrameRange[] {
  const frames: FrameRange[] = []
  let offset = 0

  while (offset < buffer.length) {
    const start = offset
    if (buffer.length - offset < 4) break
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) return frames
    offset += 4

    if (offset >= buffer.length) break
    const descriptor = buffer.readUInt8(offset)
    offset += 1
    if ((descriptor & 0x18) !== 0) return frames

    const contentSizeFlag = descriptor >>> 6
    const singleSegment = (descriptor & 0x20) !== 0
    const checksum = (descriptor & 0x04) !== 0
    const dictionaryFlag = descriptor & 0x03
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag
    const remainingHeaderBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes
    if (buffer.length - offset < remainingHeaderBytes) break
    offset += remainingHeaderBytes

    let complete = false
    while (offset + 3 <= buffer.length) {
      const blockHeader = buffer.readUIntLE(offset, 3)
      offset += 3
      const lastBlock = (blockHeader & 1) !== 0
      const blockType = (blockHeader >>> 1) & 0x03
      const blockSize = blockHeader >>> 3
      if (blockType === 0x03) return frames
      const payloadBytes = blockType === 0x01 ? 1 : blockSize
      if (buffer.length - offset < payloadBytes) break
      offset += payloadBytes
      if (lastBlock) {
        complete = true
        break
      }
    }
    if (!complete) break

    if (checksum) {
      if (buffer.length - offset < 4) break
      offset += 4
    }
    frames.push({ start, end: offset })
    if (frames.length >= maxFrames) break
  }

  return frames
}

export function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

export function record(line: string): Record<string, unknown> {
  try {
    return object(JSON.parse(line))
  } catch {
    return {}
  }
}

export function timestamp(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : null
}

/** Decode a DSH session file (`.jsonl.zstd` or plain `.jsonl`) into raw JSONL text. */
function decodeDshText(logPath: string, maxFrames?: number): string | null {
  let raw: Buffer
  try {
    raw = readFileSync(logPath)
  } catch {
    return null
  }
  if (raw.length === 0) return ''

  if (logPath.endsWith('.zstd') || (raw.length >= 4 && raw.readUInt32LE(0) === ZSTD_MAGIC)) {
    const frames = scanCompleteFrames(raw, maxFrames)
    if (frames.length === 0) return null
    const chunks: string[] = []
    for (const frame of frames) {
      try {
        chunks.push(zstdDecompressSync(raw.subarray(frame.start, frame.end)).toString('utf8'))
      } catch {
        // Stop at a corrupted frame while keeping the valid prefix already decoded
        break
      }
    }
    return chunks.length > 0 ? chunks.join('') : null
  }

  return raw.toString('utf8')
}

/** Read the opening `session` header record without decompressing the entire log. */
export function readDshHeader(logPath: string): Record<string, unknown> {
  const text = decodeDshText(logPath, 1)
  if (!text) return {}
  const first = text.split('\n', 1)[0] ?? ''
  const parsed = record(first)
  return parsed.type === 'session' ? parsed : {}
}

/** Read all valid JSONL records from a DSH session artifact. null when unreadable. */
export function readDshRecords(logPath: string, maxFrames?: number): Record<string, unknown>[] | null {
  const text = decodeDshText(logPath, maxFrames)
  if (text === null) return null
  const out: Record<string, unknown>[] = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const parsed = record(trimmed)
    if (typeof parsed.type === 'string') out.push(parsed)
  }
  return out
}
