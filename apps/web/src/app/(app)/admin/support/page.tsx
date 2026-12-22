import { AdminSupportScreen } from "./screen";

/**
 * Super Admin → Client requests: every client's problems and change requests in one inbox — review,
 * accept or decline, reply, or log work done for a client. Gated client-side (platform.manage) and
 * server-side (every /api/admin/support route). `?r=<id>` opens on that request; the key makes a second
 * such link open its own request while the page is already on screen.
 */
export default async function AdminSupportPage({ searchParams }: { searchParams: Promise<{ r?: string | string[] }> }) {
  const { r } = await searchParams;

  return <AdminSupportScreen key={String(r ?? "")} />;
}
