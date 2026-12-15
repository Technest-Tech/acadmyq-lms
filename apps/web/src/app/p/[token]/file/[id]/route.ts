import { NextResponse } from "next/server";
import { apiBase } from "@/lib/api-base";

/**
 * A file the teacher attached to a homework or a material, on the family's own link:
 * `/p/{token}/file/{id}`. The API checks the file belongs to one of this family's children and
 * answers with a freshly signed address; this passes the redirect on, so the link on the page stays
 * good however long the page was left open. Anything else is a plain 404.
 */

const API_URL = process.env.API_URL ?? apiBase();

export async function GET(_request: Request, { params }: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await params;
  const res = await fetch(`${API_URL}/api/p/${encodeURIComponent(token)}/files/${encodeURIComponent(id)}`, {
    cache: "no-store",
    redirect: "manual",
    headers: { Accept: "application/json" },
  });

  const location = res.headers.get("location");
  if (res.status >= 300 && res.status < 400 && location) {
    return new NextResponse(null, {
      status: 302,
      headers: { Location: location, "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" },
    });
  }

  return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
}
