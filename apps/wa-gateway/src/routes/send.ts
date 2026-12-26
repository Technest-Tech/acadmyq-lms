import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { generateMessageID } from 'baileys'
import { toUserJid } from '../util/jid.js'
import { isSafePublicImageUrl } from '../util/url-guard.js'
import { makeSessionTokenGuard } from '../auth/guards.js'
import type { SessionManager } from '../session/session-manager.js'

// Backward-compatible with the Wasender text contract ({to, text}); `imageUrl`+`caption` are the
// new media path. At least one of text / imageUrl must be present.
const SendBody = z
  .object({
    to: z.string().min(1),
    text: z.string().min(1).optional(),
    imageUrl: z.string().url().optional(),
    caption: z.string().optional(),
  })
  .refine((b) => Boolean(b.text) || Boolean(b.imageUrl), { message: 'text_or_image_required' })

const CreateGroupBody = z.object({
  subject: z.string().trim().min(1).max(100),
  participants: z.array(z.string().regex(/^\+?\d{8,15}$/)).min(1).max(20),
})

const WatchedBody = z.object({ jids: z.array(z.string().endsWith('@g.us')).max(20) })

/**
 * The Wasender-compatible send surface (per-session bearer token). Response shapes match exactly what
 * the Laravel WasenderClient expects so the app's send path is reused unchanged.
 */
export function registerSendRoutes(app: FastifyInstance, manager: SessionManager): void {
  const tokenGuard = makeSessionTokenGuard(manager)
  // A sales line is linked for reading only. Its token is never handed out, and even with it nothing
  // on this surface answers: no message, no group, no lookup leaves from a rep's number.
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    await tokenGuard(req, reply)
    if (!reply.sent && req.waSession?.readOnly) await reply.code(403).send({ error: 'read_only_line' })
  }

  // POST /api/send-message {to, text?} | {to, imageUrl, caption?} -> { data: { msgId } }
  app.post('/api/send-message', { preHandler: guard }, async (req, reply) => {
    const session = req.waSession
    if (!session) return reply.code(401).send({ error: 'invalid_token' })
    const parsed = SendBody.safeParse(req.body)
    if (!parsed.success) return reply.code(422).send({ error: 'invalid_body' })
    if (session.state !== 'connected') {
      return reply.code(409).send({ error: 'not_connected', status: session.statusUpper() })
    }
    const { to, text, imageUrl, caption } = parsed.data
    // SSRF guard: Baileys fetches imageUrl server-side, so reject non-public / non-https targets.
    if (imageUrl && !(await isSafePublicImageUrl(imageUrl))) {
      return reply.code(422).send({ error: 'unsafe_image_url' })
    }
    const jid = toUserJid(to)
    const messageId = generateMessageID()
    await session.enqueueSend(jid, messageId, { text, imageUrl, caption })
    return reply.code(200).send({ data: { msgId: messageId } })
  })

  // GET /api/on-whatsapp/:jid -> { exists }
  app.get('/api/on-whatsapp/:jid', { preHandler: guard }, async (req, reply) => {
    const session = req.waSession
    if (!session) return reply.code(401).send({ error: 'invalid_token' })
    const { jid } = req.params as { jid: string }
    const exists = await session.onWhatsApp(toUserJid(jid))
    return reply.send({ exists })
  })

  // GET /api/status -> { status, queueDepth, sentToday, dailyCap }
  app.get('/api/status', { preHandler: guard }, async (req, reply) => {
    const session = req.waSession
    if (!session) return reply.code(401).send({ error: 'invalid_token' })
    return reply.send({ status: session.statusUpper(), ...session.sendLoad() })
  })

  // GET /api/groups -> { groups: GroupView[] }  — the groups this number can be told to post into.
  app.get('/api/groups', { preHandler: guard }, async (req, reply) => {
    const session = req.waSession
    if (!session) return reply.code(401).send({ error: 'invalid_token' })
    if (session.state !== 'connected') {
      return reply.code(409).send({ error: 'not_connected', status: session.statusUpper() })
    }
    try {
      return reply.send({ groups: await session.listGroups() })
    } catch (e) {
      req.log.warn({ err: e instanceof Error ? e.message : String(e) }, 'group listing failed')
      return reply.code(502).send({ error: 'groups_unavailable' })
    }
  })

  // POST /api/groups {subject, participants: [phone]} -> { group: {id, subject, size, inviteLink} }
  // Makes a new group owned by the linked number. Not queued: it is one deliberate click, and the
  // caller needs the group's id back.
  app.post('/api/groups', { preHandler: guard }, async (req, reply) => {
    const session = req.waSession
    if (!session) return reply.code(401).send({ error: 'invalid_token' })
    const parsed = CreateGroupBody.safeParse(req.body)
    if (!parsed.success) return reply.code(422).send({ error: 'invalid_body' })
    if (session.state !== 'connected') {
      return reply.code(409).send({ error: 'not_connected', status: session.statusUpper() })
    }
    try {
      return reply.send({ group: await session.createGroup(parsed.data.subject, parsed.data.participants) })
    } catch (e) {
      req.log.warn({ err: e instanceof Error ? e.message : String(e) }, 'group creation failed')
      return reply.code(502).send({ error: 'group_not_created' })
    }
  })

  // PUT /api/watched-groups {jids} -> { jids } — the only groups whose typed messages reach the app.
  app.put('/api/watched-groups', { preHandler: guard }, async (req, reply) => {
    const session = req.waSession
    if (!session) return reply.code(401).send({ error: 'invalid_token' })
    const parsed = WatchedBody.safeParse(req.body)
    if (!parsed.success) return reply.code(422).send({ error: 'invalid_body' })
    try {
      return reply.send({ jids: await session.setWatched(parsed.data.jids) })
    } catch (e) {
      req.log.warn({ err: e instanceof Error ? e.message : String(e) }, 'watched groups not saved')
      return reply.code(500).send({ error: 'not_saved' })
    }
  })

  // GET /api/messages/:id -> { state: queued|sent|failed|unknown, error? }
  // Always 200 for a well-formed request, so a 404 unambiguously means "this gateway predates the
  // route" rather than "no such message" — the app must never resend on the former.
  app.get('/api/messages/:id', { preHandler: guard }, async (req, reply) => {
    const session = req.waSession
    if (!session) return reply.code(401).send({ error: 'invalid_token' })
    const { id } = req.params as { id: string }
    return reply.send(session.messageState(id))
  })
}
