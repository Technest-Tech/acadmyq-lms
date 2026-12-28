import { jidDigits } from '../util/jid.js'

/**
 * Who a group message tags: this number itself, only other people, or nobody. The app uses it to
 * tell a word to the assistant from one colleague calling another. A member is tagged by LID or by
 * phone number, whichever WhatsApp sent, so both of this number's ids are compared.
 */
export function tagged(
  mentioned: ReadonlyArray<string | null | undefined> | null | undefined,
  me: ReadonlyArray<string | null | undefined>,
): 'me' | 'others' | null {
  const tags = (mentioned ?? []).map((j) => jidDigits(j ?? '')).filter(Boolean)
  if (tags.length === 0) return null
  const mine = new Set(me.map((j) => jidDigits(j ?? '')).filter(Boolean))
  return tags.some((t) => mine.has(t)) ? 'me' : 'others'
}
