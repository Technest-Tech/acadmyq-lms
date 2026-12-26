/**
 * Pictures a read line received, kept for a short while so the app can ask to see one.
 *
 * A read line passes a picture on by kind only ("a picture", with its caption). When the app thinks
 * that picture is a payment receipt it asks for the file; WhatsApp can only be asked for it with the
 * message it came in, so that message waits here. Nothing is downloaded until the app asks, nothing
 * is written to disk, and what nobody asked for is forgotten: after `ttlMs`, or once more than `max`
 * newer pictures came in. A restart forgets them all; the app then says it could not see the picture.
 */
export class MediaShelf<T> {
  private readonly items = new Map<string, { value: T; at: number }>()

  constructor(
    private readonly max = 300,
    private readonly ttlMs = 6 * 3_600_000,
  ) {}

  keep(id: string, value: T, now = Date.now()): void {
    this.items.delete(id)
    this.items.set(id, { value, at: now })
    for (const [key, item] of this.items) {
      if (this.items.size <= this.max && now - item.at <= this.ttlMs) break
      this.items.delete(key)
    }
  }

  get(id: string, now = Date.now()): T | null {
    const item = this.items.get(id)
    if (!item) return null
    if (now - item.at > this.ttlMs) {
      this.items.delete(id)
      return null
    }
    return item.value
  }

  get size(): number {
    return this.items.size
  }
}
