import { apiFetch, ApiError } from "@/lib/api";

export async function trialPost(
  action: "start" | "back" | "verify" | "progress",
  data: object,
  signal?: AbortSignal,
): Promise<Response> {
  try {
    const body = await apiFetch("/api/public/self-trial/" + action, {
      method: "POST",
      cache: "no-store",
      signal,
      body: JSON.stringify(data),
    });
    return Response.json(body);
  } catch (err) {
    if (err instanceof ApiError)
      return Response.json(err.body ?? {}, { status: err.status });
    throw err;
  }
}
