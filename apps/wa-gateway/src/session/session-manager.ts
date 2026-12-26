import type { Pool } from 'pg'
import { ManagedSession } from './managed-session.js'
import type { SendPayload } from '../queue/send-queue.js'
import type { SettingsStore } from '../settings.js'
import type { ProxyPool } from '../proxy/proxy-pool.js'
import type { WebhookClient } from '../webhook/webhook-client.js'
import { sha256Hex, randomToken } from '../util/crypto.js'
import type { AppConfig } from '../config.js'
import type { Logger } from '../logger.js'

/**
 * In-memory registry of all live sessions, plus the lifecycle operations the routes call. On boot it
 * rehydrates every non-logged-out session from Postgres and reconnects (staggered). A periodic
 * watchdog forces reconnects on stale/half-open sockets.
 */
export class SessionManager {
  private readonly byId = new Map<string, ManagedSession>()
  private readonly byTokenHash = new Map<string, ManagedSession>()
  private watchdog: NodeJS.Timeout | null = null

  constructor(
    private readonly pool: Pool,
    private readonly config: AppConfig,
    private readonly settings: SettingsStore,
    private readonly webhook: WebhookClient,
    private readonly logger: Logger,
    private readonly proxies: ProxyPool,
  ) {}

  /** Rehydrate non-logged-out sessions and reconnect each (staggered so N sockets don't dial at once). */
  async bootstrap(): Promise<void> {
    // A session nobody ever scanned (or whose login was wiped) has nothing to reconnect WITH; dialling
    // it only shows QR codes to an empty room. It waits, logged out, for the next Connect press.
    const idle = await this.pool.query(
      `update wa_sessions set state = 'logged_out', updated_at = now()
        where state <> 'logged_out'
          and (creds is null or jsonb_typeof(creds->'me') is distinct from 'object')`,
    )
    if (idle.rowCount) this.logger.info({ count: idle.rowCount }, 'unpaired sessions left idle')

    const res = await this.pool.query(
      `select session_id, academy_id, token_hash, line_id, can_send, extract(epoch from created_at) * 1000 as created_ms
         from wa_sessions where state <> 'logged_out'`,
    )
    this.logger.info({ count: res.rows.length }, 'rehydrating sessions')

    // What was waiting to be sent when the last process stopped. A message for a session that is no
    // longer coming back has nowhere to go.
    await this.pool.query(
      `delete from wa_send_queue q
        where not exists (select 1 from wa_sessions s where s.session_id = q.session_id and s.state <> 'logged_out')`,
    )
    const waiting = await this.pool.query(
      `select message_id, session_id, jid, payload, extract(epoch from enqueued_at) * 1000 as enqueued_ms
         from wa_send_queue order by enqueued_at asc, message_id asc`,
    )
    const bySession = new Map<string, Array<{ jid: string; messageId: string; payload: SendPayload; enqueuedAt: number }>>()
    for (const row of waiting.rows) {
      const list = bySession.get(row.session_id) ?? []
      list.push({ jid: row.jid, messageId: row.message_id, payload: row.payload as SendPayload, enqueuedAt: Number(row.enqueued_ms) })
      bySession.set(row.session_id, list)
    }
    if (waiting.rows.length) this.logger.info({ count: waiting.rows.length }, 'restored queued messages')

    let i = 0
    for (const row of res.rows) {
      const session = this.instantiate(row.session_id, row.academy_id, row.token_hash, Number(row.created_ms), row.line_id ?? null, row.can_send === true)
      session.restoreQueue(bySession.get(row.session_id) ?? [])
      const delay = 200 + i * 400 + Math.random() * 200
      setTimeout(() => void session.start(), delay)
      i += 1
    }
    this.startWatchdog()
  }

  /**
   * Create a brand-new session; returns the one-time plaintext token. With `lineId` it is one of the
   * academy's lines (any number of them): read-only unless `canSend`; without, the academy's own number.
   */
  async create(academyId: string, lineId: string | null = null, canSend = false): Promise<{ sessionId: string; token: string }> {
    // One session per academy number and one per sales line — drop the prior one of the same first.
    for (const s of this.all()) {
      if (s.academyId === academyId && s.lineId === lineId) {
        await this.remove(s.sessionId).catch((e: unknown) =>
          this.logger.warn({ sessionId: s.sessionId, err: String(e) }, 'failed to drop prior session'),
        )
      }
    }

    const token = randomToken(32)
    const tokenHash = sha256Hex(token)
    const res = await this.pool.query(
      `insert into wa_sessions (academy_id, token_hash, state, line_id, can_send) values ($1, $2, 'qr', $3, $4)
       returning session_id, extract(epoch from created_at) * 1000 as created_ms`,
      [academyId, tokenHash, lineId, lineId !== null && canSend],
    )
    const sessionId = res.rows[0].session_id as string
    const createdMs = Number(res.rows[0].created_ms)
    const session = this.instantiate(sessionId, academyId, tokenHash, createdMs, lineId, canSend)
    await session.start()
    return { sessionId, token }
  }

  getById(id: string): ManagedSession | undefined {
    return this.byId.get(id)
  }

  getByToken(token: string): ManagedSession | undefined {
    return this.byTokenHash.get(sha256Hex(token))
  }

  all(): ManagedSession[] {
    return [...this.byId.values()]
  }

  /** Logout + delete a session entirely (DELETE /sessions/:id). */
  async remove(id: string): Promise<void> {
    const s = this.byId.get(id)
    if (!s) return
    await s.logout()
    this.byId.delete(id)
    this.byTokenHash.delete(s.tokenHash)
    await this.pool.query('delete from wa_sessions where session_id = $1', [id])
  }

  stats(): Record<string, number> {
    const all = this.all()
    const by = (st: string): number => all.filter((s) => s.state === st).length
    return {
      total: all.length,
      connected: by('connected'),
      connecting: by('connecting'),
      qr: by('qr'),
      disconnected: by('disconnected'),
      logged_out: by('logged_out'),
    }
  }

  /** Graceful shutdown: stop all sockets WITHOUT logging out (creds survive for next boot). */
  async shutdown(): Promise<void> {
    if (this.watchdog) {
      clearInterval(this.watchdog)
      this.watchdog = null
    }
    for (const s of this.byId.values()) s.stop()
    // Let the last creds writes reach Postgres before the caller closes the pool.
    await Promise.allSettled([...this.byId.values()].map((s) => s.flush()))
  }

  private instantiate(
    sessionId: string,
    academyId: string,
    tokenHash: string,
    createdAt: number,
    lineId: string | null = null,
    canSend = false,
  ): ManagedSession {
    const session = new ManagedSession(
      { sessionId, academyId, tokenHash, createdAt, lineId, canSend },
      this.pool,
      this.config,
      this.settings,
      this.webhook,
      this.logger.child({ sessionId, academyId, ...(lineId ? { lineId } : {}) }),
      this.proxies,
    )
    this.byId.set(sessionId, session)
    this.byTokenHash.set(tokenHash, session)
    return session
  }

  private startWatchdog(): void {
    if (this.watchdog) return
    this.watchdog = setInterval(() => {
      for (const s of this.byId.values()) s.checkHealth(this.config.WATCHDOG_STALE_MS)
    }, this.config.WATCHDOG_INTERVAL_MS)
    this.watchdog.unref?.()
  }
}
