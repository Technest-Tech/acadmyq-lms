import type { Pool } from 'pg'
import {
  initAuthCreds,
  BufferJSON,
  proto,
  type AuthenticationState,
  type SignalDataTypeMap,
} from 'baileys'

/**
 * A Postgres-backed implementation of Baileys' AuthenticationState — the linchpin of "survive a
 * restart without re-scanning the QR". Creds live on the session row; signal keys live in
 * wa_signal_keys. Buffers are round-tripped with Baileys' BufferJSON replacer/reviver (the #1
 * custom-auth-store bug if omitted). pg auto-serializes/parses the jsonb columns.
 *
 * Wrap `state.keys` with `makeCacheableSignalKeyStore` at the call site so hot keys are cached in
 * memory and DB writes are batched, not issued on every signal operation.
 */
export async function usePostgresAuthState(
  pool: Pool,
  sessionId: string,
): Promise<{ state: AuthenticationState; saveCreds: () => Promise<void> }> {
  const credsRes = await pool.query('select creds from wa_sessions where session_id = $1', [sessionId])
  const storedCreds = credsRes.rows[0]?.creds
  const creds = storedCreds
    ? JSON.parse(JSON.stringify(storedCreds), BufferJSON.reviver)
    : initAuthCreds()

  /** A stored row back as the value Baileys saved. */
  const revive = (type: keyof SignalDataTypeMap, data: unknown): unknown => {
    const value = JSON.parse(JSON.stringify(data), BufferJSON.reviver)
    return type === 'app-state-sync-key' && value ? proto.Message.AppStateSyncKeyData.fromObject(value) : value
  }

  const state: AuthenticationState = {
    creds,
    keys: {
      get: async (type, ids) => {
        const result: { [id: string]: SignalDataTypeMap[typeof type] } = {}
        if (!ids.length) return result
        const res = await pool.query(
          'select key_id, key_data from wa_signal_keys where session_id = $1 and key_type = $2 and key_id = any($3::text[])',
          [sessionId, type, ids],
        )
        for (const row of res.rows) {
          result[row.key_id as string] = revive(type, row.key_data) as SignalDataTypeMap[typeof type]
        }
        return result
      },
      set: async (data) => {
        const client = await pool.connect()
        try {
          await client.query('begin')
          for (const category of Object.keys(data) as Array<keyof SignalDataTypeMap>) {
            const entries = data[category]
            if (!entries) continue
            for (const id of Object.keys(entries)) {
              const value = entries[id]
              if (value !== null && value !== undefined) {
                // Sent as JSON TEXT and cast: Baileys 7 also stores bare strings (`lid-mapping`) and
                // arrays (`device-list`), and node-postgres would send a string as-is (not valid
                // JSON) and an array as a Postgres array literal — both rejected by a jsonb column.
                await client.query(
                  `insert into wa_signal_keys (session_id, key_type, key_id, key_data, updated_at)
                     values ($1, $2, $3, $4::jsonb, now())
                   on conflict (session_id, key_type, key_id)
                     do update set key_data = excluded.key_data, updated_at = now()`,
                  [sessionId, category, id, JSON.stringify(value, BufferJSON.replacer)],
                )
              } else {
                await client.query(
                  'delete from wa_signal_keys where session_id = $1 and key_type = $2 and key_id = $3',
                  [sessionId, category, id],
                )
              }
            }
          }
          await client.query('commit')
        } catch (e) {
          try {
            await client.query('rollback')
          } catch {
            /* ignore rollback error */
          }
          throw e
        } finally {
          client.release()
        }
      },
      clear: async () => {
        await pool.query('delete from wa_signal_keys where session_id = $1', [sessionId])
      },
      // Baileys walks a whole key type with these (e.g. dropping a cleared chat's message secrets).
      // Paged by key id so a large type is never held in memory at once.
      listIds: async function* (type) {
        let after = ''
        for (;;) {
          const res = await pool.query<{ key_id: string }>(
            'select key_id from wa_signal_keys where session_id = $1 and key_type = $2 and key_id > $3 order by key_id limit 500',
            [sessionId, type, after],
          )
          for (const row of res.rows) yield row.key_id
          if (res.rows.length < 500) return
          after = res.rows[res.rows.length - 1]!.key_id
        }
      },
      list: async function* (type) {
        let after = ''
        for (;;) {
          const res = await pool.query<{ key_id: string; key_data: unknown }>(
            'select key_id, key_data from wa_signal_keys where session_id = $1 and key_type = $2 and key_id > $3 order by key_id limit 200',
            [sessionId, type, after],
          )
          for (const row of res.rows) yield [row.key_id, revive(type, row.key_data) as SignalDataTypeMap[typeof type]] as const
          if (res.rows.length < 200) return
          after = res.rows[res.rows.length - 1]!.key_id
        }
      },
    },
  }

  const saveCreds = async (): Promise<void> => {
    await pool.query('update wa_sessions set creds = $2::jsonb, updated_at = now() where session_id = $1', [
      sessionId,
      JSON.stringify(state.creds, BufferJSON.replacer),
    ])
  }

  return { state, saveCreds }
}

/** Wipe a session's stored credentials + signal keys (e.g. on badSession → fresh QR). */
export async function clearAuthState(pool: Pool, sessionId: string): Promise<void> {
  const client = await pool.connect()
  try {
    await client.query('begin')
    await client.query('delete from wa_signal_keys where session_id = $1', [sessionId])
    await client.query('update wa_sessions set creds = null where session_id = $1', [sessionId])
    await client.query('commit')
  } catch (e) {
    try {
      await client.query('rollback')
    } catch {
      /* ignore rollback error */
    }
    throw e
  } finally {
    client.release()
  }
}
