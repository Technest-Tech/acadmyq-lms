import {
  isJidBot,
  isJidBroadcast,
  isJidGroup,
  isJidMetaAI,
  isJidNewsletter,
  isJidStatusBroadcast,
  normalizeMessageContent,
  type WAMessage,
} from 'baileys'

/**
 * What a sales line passes to the app about one private message.
 *
 * A sales line is a number linked for READING only: the academy's sales rep keeps answering from her
 * own phone, and the app learns who wrote, who was answered and who is still waiting. The gateway
 * never sends from such a session, never marks anything read and never shows the number as online.
 *
 * Only private chats with people are passed on. Groups, status updates, broadcast lists, channels and
 * WhatsApp's own bots are dropped here and never leave the gateway. So is everything that is not a
 * message a person wrote: reactions, edits, deletions, key exchanges, call notices.
 *
 * Media is reported by kind only ("a voice note", "a picture" with its caption); the file itself is
 * never downloaded.
 */
export type InboxKind = 'text' | 'image' | 'video' | 'audio' | 'document' | 'sticker' | 'location' | 'contact' | 'other'

export interface InboxMessage {
  msgId: string
  /** Sent by the line's own number (from the rep's phone), not by the customer. */
  fromMe: boolean
  /** The chat's id as WhatsApp addressed it, and the other id of the same person when given. */
  jid: string
  altJid: string | null
  /** The customer's WhatsApp display name; never set on our own messages. */
  name: string | null
  kind: InboxKind
  text: string
  sentAt: number
}

/** Longer than this is cut: the app needs the conversation's sense, not a pasted document. */
export const INBOX_MAX_CHARS = 2000
/** After a reconnect WhatsApp replays what was missed; older than this is history, not work waiting. */
export const INBOX_MAX_AGE_MS = 3 * 86_400_000

/** Content keys that are plumbing around a message, not a message. */
const NOT_CONTENT = new Set([
  'messageContextInfo',
  'senderKeyDistributionMessage',
  'protocolMessage',
  'reactionMessage',
  'encReactionMessage',
  'pollUpdateMessage',
  'keepInChatMessage',
  'pinInChatMessage',
  'editedMessage',
  'call',
  'deviceSentMessage',
])

export function isPrivateChat(jid: string): boolean {
  if (!jid) return false
  return !(
    isJidGroup(jid) ||
    isJidBroadcast(jid) ||
    isJidStatusBroadcast(jid) ||
    isJidNewsletter(jid) ||
    isJidMetaAI(jid) ||
    isJidBot(jid)
  )
}

/** One message of a private chat, or null when it is nothing the app should hear about. */
export function readInboxMessage(m: WAMessage, now: number): InboxMessage | null {
  const jid = m.key.remoteJid ?? ''
  if (!m.key.id || !isPrivateChat(jid)) return null
  // A stub is WhatsApp's own notice (missed call, "messages are encrypted"), not something written.
  if (m.messageStubType != null) return null

  const sentAt = Number(m.messageTimestamp ?? 0) * 1000
  if (!sentAt || now - sentAt > INBOX_MAX_AGE_MS) return null

  const content = normalizeMessageContent(m.message)
  if (!content) return null

  let kind: InboxKind | null = null
  let text = ''
  if (content.conversation || content.extendedTextMessage?.text) {
    kind = 'text'
    text = content.conversation ?? content.extendedTextMessage?.text ?? ''
  } else if (content.imageMessage) {
    kind = 'image'
    text = content.imageMessage.caption ?? ''
  } else if (content.videoMessage || content.ptvMessage) {
    kind = 'video'
    text = content.videoMessage?.caption ?? ''
  } else if (content.audioMessage) {
    kind = 'audio'
  } else if (content.documentMessage) {
    kind = 'document'
    text = content.documentMessage.caption ?? content.documentMessage.fileName ?? ''
  } else if (content.stickerMessage) {
    kind = 'sticker'
  } else if (content.locationMessage || content.liveLocationMessage) {
    kind = 'location'
  } else if (content.contactMessage || content.contactsArrayMessage) {
    kind = 'contact'
    text = content.contactMessage?.displayName ?? ''
  } else if (content.buttonsResponseMessage?.selectedDisplayText) {
    kind = 'text'
    text = content.buttonsResponseMessage.selectedDisplayText
  } else if (content.listResponseMessage?.title) {
    kind = 'text'
    text = content.listResponseMessage.title
  } else if (content.templateButtonReplyMessage?.selectedDisplayText) {
    kind = 'text'
    text = content.templateButtonReplyMessage.selectedDisplayText
  } else if (Object.keys(content).some((key) => !NOT_CONTENT.has(key))) {
    kind = 'other'
  }
  if (kind === null) return null

  const fromMe = Boolean(m.key.fromMe)
  return {
    msgId: m.key.id,
    fromMe,
    jid,
    altJid: m.key.remoteJidAlt ?? null,
    name: fromMe ? null : (m.pushName?.trim() || null),
    kind,
    text: text.trim().slice(0, INBOX_MAX_CHARS),
    sentAt,
  }
}
