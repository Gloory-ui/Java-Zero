import { z } from "zod";
import { HANDLE_RE, normalizeHandle } from "@/lib/account/handle";
import { isAuthEnabled, userIdFromAuthorization } from "@/lib/auth/jwt";
import { withUser } from "@/lib/db/pool";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const bodySchema = z.object({
  handle: z.string().max(40),
});

/** Проверка доступности ника для вошедшего пользователя (свой ник считается свободным). */
export async function GET(request: Request) {
  if (!isAuthEnabled()) return json({ error: "Аккаунты на сайте не настроены." }, 503);
  const uid = await userIdFromAuthorization(request.headers.get("authorization"));
  if (!uid) return json({ error: "Нужен вход." }, 401);

  const handle = normalizeHandle(new URL(request.url).searchParams.get("handle") ?? "");
  if (!HANDLE_RE.test(handle)) {
    return json({ available: false, reason: "invalid", error: "От 3 до 20 символов: латиница, цифры и _." }, 400);
  }

  try {
    const { rows } = await withUser(uid, (c) =>
      c.query<{ available: boolean }>("select public.handle_available($1) as available", [handle]),
    );
    return json({ available: Boolean(rows[0]?.available) });
  } catch {
    return json({ error: "Не удалось проверить ник." }, 503);
  }
}

/** Смена ника в профиле вошедшего пользователя. */
export async function POST(request: Request) {
  if (!isAuthEnabled()) return json({ error: "Аккаунты на сайте не настроены." }, 503);
  const uid = await userIdFromAuthorization(request.headers.get("authorization"));
  if (!uid) return json({ error: "Нужен вход." }, 401);

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return json({ error: "Запрос должен быть в формате JSON." }, 400);
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return json({ error: "От 3 до 20 символов: латиница, цифры и _.", code: "invalid" }, 400);
  }

  const handle = normalizeHandle(parsed.data.handle);
  if (!HANDLE_RE.test(handle)) {
    return json({ error: "От 3 до 20 символов: латиница, цифры и _.", code: "invalid" }, 400);
  }

  try {
    const result = await withUser(uid, (c) =>
      c.query("update public.profiles set handle = $1 where id = $2 returning handle", [handle, uid]),
    );
    if (result.rowCount === 0) return json({ error: "Профиль не найден." }, 404);
    return json({ ok: true, handle });
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
    if (code === "23505") {
      return json({ error: "Этот ник уже занят.", code: "taken" }, 409);
    }
    return json({ error: "Не удалось сохранить ник." }, 503);
  }
}
