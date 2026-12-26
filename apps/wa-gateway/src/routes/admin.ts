import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { makeAdminGuard } from '../auth/guards.js'
import type { SessionManager } from '../session/session-manager.js'
import type { SettingsStore } from '../settings.js'
import type { AppConfig } from '../config.js'

// `lineId` makes it a line: a second number of the same academy. Read-only by default (a sales
// rep's number, see inbox-message.ts); with `send` it is a number that posts a desk's reminders.
const CreateBody = z.object({
  academyId: z.string().min(1),
  lineId: z.string().min(1).max(64).optional(),
  send: z.boolean().optional(),
})

const ms = z.coerce.number().int().min(0).max(600_000)
const cap = z.coerce.number().int().min(1).max(100_000)
const SettingsBody = z.object({
  minIntervalMs: ms.optional(),
  maxIntervalMs: ms.optional(),
  dailyCap: cap.optional(),
  warmupDays: z.coerce.number().int().min(0).max(60).optional(),
  warmupDailyCap: cap.optional(),
  warmupMinIntervalMs: ms.optional(),
  warmupMaxIntervalMs: ms.optional(),
})

/**
 * Super-Admin session lifecycle (authenticated by the gateway admin secret). These are the endpoints
 * the old Wasender dashboard used to provide; Laravel calls them to connect/inspect/logout sessions.
 */
export function registerAdminRoutes(
  app: FastifyInstance,
  manager: SessionManager,
  settings: SettingsStore,
  config: AppConfig,
): void {
  const guard = makeAdminGuard(config)

  // GET /settings -> current live send-pacing (anti-ban) knobs.
  app.get('/settings', { preHandler: guard }, async (_req, reply) => {
    return reply.send({ settings: settings.get() })
  })

  // PUT /settings -> update pacing; applies live to all sessions on the next send.
  app.put('/settings', { preHandler: guard }, async (req, reply) => {
    const parsed = SettingsBody.safeParse(req.body)
    if (!parsed.success) return reply.code(422).send({ error: 'invalid_body' })
    const updated = await settings.update(parsed.data)
    return reply.send({ settings: updated })
  })

  // POST /sessions {academyId} -> { sessionId, token }  (token returned once; Laravel encrypts it)
  app.post('/sessions', { preHandler: guard }, async (req, reply) => {
    const parsed = CreateBody.safeParse(req.body)
    if (!parsed.success) return reply.code(422).send({ error: 'invalid_body' })
    const lineId = parsed.data.lineId ?? null
    const canSend = lineId !== null && parsed.data.send === true
    const { sessionId, token } = await manager.create(parsed.data.academyId, lineId, canSend)
    // A read-only line never sends, so the app is given no token to send with.
    return reply.code(201).send({ sessionId, token: lineId && !canSend ? null : token })
  })

  // GET /sessions/:id/qr -> { state, qr? }
  app.get('/sessions/:id/qr', { preHandler: guard }, async (req, reply) => {
    const s = manager.getById((req.params as { id: string }).id)
    if (!s) return reply.code(404).send({ error: 'not_found' })
    if (s.state === 'connected') return reply.send({ state: 'connected' })
    // Only a QR that is on screen right now can be scanned; an older one makes the phone refuse.
    return reply.send({ state: s.state, qr: s.state === 'qr' ? s.qrDataUrl : null })
  })

  // GET /sessions/:id/status -> SessionStatusView
  app.get('/sessions/:id/status', { preHandler: guard }, async (req, reply) => {
    const s = manager.getById((req.params as { id: string }).id)
    if (!s) return reply.code(404).send({ error: 'not_found' })
    return reply.send(s.view())
  })

  // GET /sessions/:id/media/:msgId -> { mime, data }  (a picture a read line received, base64)
  app.get('/sessions/:id/media/:msgId', { preHandler: guard }, async (req, reply) => {
    const { id, msgId } = req.params as { id: string; msgId: string }
    const s = manager.getById(id)
    if (!s) return reply.code(404).send({ error: 'not_found' })
    try {
      const media = await s.downloadMedia(msgId)
      if (media === 'gone') return reply.code(404).send({ error: 'media_gone' })
      if (media === 'too_big') return reply.code(413).send({ error: 'media_too_big' })
      return reply.send({ mime: media.mime, data: media.data.toString('base64') })
    } catch (e) {
      req.log.warn({ sessionId: id, err: String(e) }, 'media download failed')
      return reply.code(502).send({ error: 'media_unavailable' })
    }
  })

  // DELETE /sessions/:id -> { ok }  (logout + remove)
  app.delete('/sessions/:id', { preHandler: guard }, async (req, reply) => {
    const s = manager.getById((req.params as { id: string }).id)
    if (!s) return reply.code(404).send({ error: 'not_found' })
    await manager.remove(s.sessionId)
    return reply.send({ ok: true })
  })

  // GET /sessions -> { sessions: [...] }
  app.get('/sessions', { preHandler: guard }, async (_req, reply) => {
    return reply.send({ sessions: manager.all().map((s) => s.view()) })
  })
}
