import { NextRequest } from "next/server";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/serverConfig";

/**
 * Whether a photo-reader request comes from a PassTech Pro account on a Pro plan (Pro user,
 * Fabricator Pro, Club Pro, or a system admin): the page sends its sign-in token
 * (Authorization: Bearer ..., see fetchWithTimeout), checked with the database's
 * my_sync_status() (proReader: a Pro plan, or a scrutineer of a club on Club Pro). Remembered for a few minutes per
 * token, per server instance. No token, or any failure: not Pro (the free model, as before).
 */
const cache = new Map<string, { pro: boolean; at: number }>();
const TTL_MS = 5 * 60_000;

export async function isProRequest(req: NextRequest): Promise<boolean> {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "");
  if (!m) return false;
  const token = m[1].trim();
  const hit = cache.get(token);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.pro;
  let pro = false;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/my_sync_status`, {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: "{}",
    });
    if (res.ok) {
      const d = (await res.json()) as { canSync?: boolean; proReader?: boolean };
      pro = !!(d.proReader ?? d.canSync);
    }
  } catch {
    pro = false;
  }
  if (cache.size > 2000) cache.clear();
  cache.set(token, { pro, at: Date.now() });
  return pro;
}

/** The model a Pro account's reads use: the stronger one, on the paid key (GEMINI_PRO_MODEL to change it). */
export const PRO_MODEL = process.env.GEMINI_PRO_MODEL || "gemini-3.6-flash";
/** Pro accounts get more reads per minute than the anonymous per-IP limit. */
export const PRO_RATE_LIMIT = 30;
