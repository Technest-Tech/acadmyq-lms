import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WAMessage } from 'baileys'
import { INBOX_MAX_AGE_MS, INBOX_MAX_CHARS, isPrivateChat, readGroupMessage, readInboxMessage } from './inbox-message.js'

// What a sales line passes to the app, and what never leaves the gateway.

const NOW = Date.UTC(2026, 11, 23, 12, 0, 0)
const seconds = (ms: number): number => Math.floor(ms / 1000)

const message = (over: Partial<WAMessage> & { key?: Partial<WAMessage['key']> } = {}): WAMessage =>
  ({
    messageTimestamp: seconds(NOW - 60_000),
    pushName: 'Mona Ali',
    message: { conversation: 'السلام عليكم، عايزة أسأل عن الأسعار' },
    ...over,
    key: { remoteJid: '201001234567@s.whatsapp.net', id: 'ABC1', fromMe: false, ...(over.key ?? {}) },
  }) as WAMessage

test('a customer text is passed with her name, and our own answer without one', () => {
  const incoming = readInboxMessage(message(), NOW)
  assert.deepEqual(incoming, {
    msgId: 'ABC1',
    fromMe: false,
    jid: '201001234567@s.whatsapp.net',
    altJid: null,
    name: 'Mona Ali',
    kind: 'text',
    text: 'السلام عليكم، عايزة أسأل عن الأسعار',
    sentAt: (seconds(NOW - 60_000)) * 1000,
  })

  const ours = readInboxMessage(
    message({ key: { fromMe: true, id: 'OUT1' }, pushName: 'Sales line', message: { extendedTextMessage: { text: 'وعليكم السلام' } } }),
    NOW,
  )
  assert.equal(ours?.fromMe, true)
  assert.equal(ours?.name, null)
  assert.equal(ours?.text, 'وعليكم السلام')
})

test('a chat addressed by LID keeps the phone id that came with it', () => {
  const msg = readInboxMessage(message({ key: { remoteJid: '9876543210@lid', remoteJidAlt: '201001234567@s.whatsapp.net' } }), NOW)
  assert.equal(msg?.jid, '9876543210@lid')
  assert.equal(msg?.altJid, '201001234567@s.whatsapp.net')
})

test('media is named by kind, with its caption when it has one', () => {
  const kindOf = (content: WAMessage['message']): [string | undefined, string | undefined] => {
    const msg = readInboxMessage(message({ message: content }), NOW)
    return [msg?.kind, msg?.text]
  }
  assert.deepEqual(kindOf({ audioMessage: { ptt: true } }), ['audio', ''])
  assert.deepEqual(kindOf({ imageMessage: { caption: 'إيصال التحويل' } }), ['image', 'إيصال التحويل'])
  assert.deepEqual(kindOf({ videoMessage: {} }), ['video', ''])
  assert.deepEqual(kindOf({ documentMessage: { fileName: 'schedule.pdf' } }), ['document', 'schedule.pdf'])
  assert.deepEqual(kindOf({ stickerMessage: {} }), ['sticker', ''])
  assert.deepEqual(kindOf({ locationMessage: {} }), ['location', ''])
  // Disappearing-message and view-once wrappers hold an ordinary message inside.
  assert.deepEqual(kindOf({ ephemeralMessage: { message: { conversation: 'تمام' } } }), ['text', 'تمام'])
  assert.deepEqual(kindOf({ viewOnceMessageV2: { message: { imageMessage: {} } } }), ['image', ''])
})

test('groups, status, broadcasts and channels are never read', () => {
  for (const jid of ['120363000000000000@g.us', 'status@broadcast', '12345@broadcast', '120363111@newsletter']) {
    assert.equal(isPrivateChat(jid), false, jid)
    assert.equal(readInboxMessage(message({ key: { remoteJid: jid } }), NOW), null, jid)
  }
  assert.equal(isPrivateChat('201001234567@s.whatsapp.net'), true)
  assert.equal(isPrivateChat('9876543210@lid'), true)
  assert.equal(isPrivateChat(''), false)
})

test('reactions, deletions, key exchanges and WhatsApp notices are not messages', () => {
  const dropped: Array<WAMessage['message']> = [
    { reactionMessage: { text: '👍' } },
    { protocolMessage: { type: 0 } },
    { senderKeyDistributionMessage: {} },
    { messageContextInfo: {} },
    undefined,
    null,
  ]
  for (const content of dropped) assert.equal(readInboxMessage(message({ message: content }), NOW), null)
  // A missed-call or "messages are end-to-end encrypted" stub.
  assert.equal(readInboxMessage(message({ messageStubType: 1 }), NOW), null)
  assert.equal(readInboxMessage(message({ key: { id: '' } }), NOW), null)
})

test('history older than the catch-up window is left alone; what was missed while offline is taken', () => {
  const at = (ms: number) => readInboxMessage(message({ messageTimestamp: seconds(ms) }), NOW)
  assert.ok(at(NOW - 6 * 3_600_000))
  assert.ok(at(NOW - INBOX_MAX_AGE_MS + 60_000))
  assert.equal(at(NOW - INBOX_MAX_AGE_MS - 60_000), null)
  assert.equal(readInboxMessage(message({ messageTimestamp: 0 }), NOW), null)
})

test('a pasted wall of text is cut', () => {
  const msg = readInboxMessage(message({ message: { conversation: 'ا'.repeat(INBOX_MAX_CHARS + 500) } }), NOW)
  assert.equal(msg?.text.length, INBOX_MAX_CHARS)
})

// A read-only number's groups: read for the owner's review, never written to.

const inGroup = (over: Partial<WAMessage> & { key?: Partial<WAMessage['key']> } = {}): WAMessage =>
  message({ ...over, key: { remoteJid: '120363000000000001@g.us', participant: '201001234567@s.whatsapp.net', ...(over.key ?? {}) } })

test('a message in a group is passed with who wrote it and what it answers', () => {
  const msg = readGroupMessage(
    inGroup({ message: { extendedTextMessage: { text: 'الحصة اتأجلت لبكرة', contextInfo: { stanzaId: 'Q1' } } } }),
    NOW,
  )
  assert.deepEqual(msg, {
    msgId: 'ABC1',
    group: '120363000000000001@g.us',
    fromMe: false,
    participant: '201001234567@s.whatsapp.net',
    participantAlt: null,
    name: 'Mona Ali',
    kind: 'text',
    text: 'الحصة اتأجلت لبكرة',
    quoted: 'Q1',
    sentAt: seconds(NOW - 60_000) * 1000,
  })
})

test('a member addressed by LID keeps the phone id that came with it, and our own message names nobody', () => {
  const byLid = readGroupMessage(inGroup({ key: { participant: '9876543210@lid', participantAlt: '201001234567@s.whatsapp.net' } }), NOW)
  assert.equal(byLid?.participant, '9876543210@lid')
  assert.equal(byLid?.participantAlt, '201001234567@s.whatsapp.net')

  const ours = readGroupMessage(inGroup({ key: { fromMe: true, participant: '201119998877@s.whatsapp.net' }, pushName: 'Supervision' }), NOW)
  assert.equal(ours?.fromMe, true)
  assert.equal(ours?.participant, null)
  assert.equal(ours?.name, null)
})

test('a group reader takes groups only, and neither notices nor old history', () => {
  assert.equal(readGroupMessage(message(), NOW), null) // a private chat is the other reader's
  assert.equal(readInboxMessage(inGroup(), NOW), null) // and a group is not a private chat
  assert.equal(readGroupMessage(inGroup({ messageStubType: 27 }), NOW), null) // "X joined"
  assert.equal(readGroupMessage(inGroup({ message: { reactionMessage: { text: '👍' } } }), NOW), null)
  assert.equal(readGroupMessage(inGroup({ messageTimestamp: seconds(NOW - INBOX_MAX_AGE_MS - 60_000) }), NOW), null)
  assert.equal(readGroupMessage(inGroup({ message: { audioMessage: { ptt: true } } }), NOW)?.kind, 'audio')
})
