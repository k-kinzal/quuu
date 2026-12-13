import { BlobChatParser } from '../blobChatParser.js'
import { readCursorChat } from './store.js'

export class CursorSessionParser extends BlobChatParser {
  constructor() { super('cursor', (path, id) => readCursorChat(path, id)) }
}
