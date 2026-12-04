import { HANDLE_RE, normalizeHandle } from "@/lib/account/handle";
import { clientIp, RateLimiter } from "@/lib/ai/rate-limit";
import { isDatabaseEnabled, query } from "@/lib/db/pool";

const limiter = new RateLimiter(60, 15 * 60 * 1000);

const json = (body: unknown, status = 200, headers?: HeadersInit) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

/** Проверка «ник свободен» на форме регистрации. Ответ — только «свободен или нет». */
export async function GET(request: Request) {
  const limit = limiter.hit(clientIp(request.headers));
  if (!limit.ok) {
    return json({ error: "Слишком много проверок, подожди." }, 429, {
      "Retry-After": String(Math.ceil(limit.retryAfterMs / 1000)),
    });
  }
  const handle = normalizeHandle(new URL(request.url).searchParams.get("handle") ?? "");
  if (!HANDLE_RE.test(handle)) return json({ available: false, reason: "invalid" });
  if (!isDatabaseEnabled()) return json({ error: "Проверка ника не настроена." }, 503);

  try {
    const { rows } = await query<{ id: string }>("select id from public.profiles where handle = $1 limit 1", [handle]);
    return json({ available: rows.length === 0 });
  } catch {
    return json({ error: "Не удалось проверить ник." }, 502);
  }
}
