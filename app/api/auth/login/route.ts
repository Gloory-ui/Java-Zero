import { z } from "zod";
import { HANDLE_RE, isEmailLogin, normalizeHandle, PASSWORD_MAX } from "@/lib/account/handle";
import { clientIp, RateLimiter } from "@/lib/ai/rate-limit";
import { isAuthEnabled, signTokenPair } from "@/lib/auth/jwt";
import { verifyPassword } from "@/lib/auth/passwords";
import { findUserByEmail, findUserByHandle, getClientUser, type UserRecord } from "@/lib/auth/users";

const WINDOW_MS = 15 * 60 * 1000;
const byIp = new RateLimiter(10, WINDOW_MS);
const byLogin = new RateLimiter(10, WINDOW_MS);

const bodySchema = z
  .object({
    login: z.string().max(254).optional(),
    handle: z.string().max(254).optional(),
    password: z
      .string()
      .min(1)
      .max(PASSWORD_MAX * 4),
  })
  .refine((d) => Boolean((d.login ?? d.handle)?.trim()));

const WRONG = "Неверный ник, почта или пароль.";

const json = (body: unknown, status = 200, headers?: HeadersInit) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

/** Вход паролем по нику или почте. */
export async function POST(request: Request) {
  if (!isAuthEnabled()) return json({ error: "Вход на сайте не настроен." }, 503);

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return json({ error: "Запрос должен быть в формате JSON." }, 400);
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return json({ error: WRONG }, 400);

  const loginRaw = (parsed.data.login ?? parsed.data.handle ?? "").trim();
  const emailLogin = isEmailLogin(loginRaw);
  const key = emailLogin ? loginRaw.toLowerCase() : normalizeHandle(loginRaw);

  for (const limit of [byIp.hit(clientIp(request.headers)), byLogin.hit(key)]) {
    if (!limit.ok) {
      const minutes = Math.ceil(limit.retryAfterMs / 60_000);
      return json({ error: `Слишком много попыток входа. Попробуй через ${minutes} мин.` }, 429, {
        "Retry-After": String(Math.ceil(limit.retryAfterMs / 1000)),
      });
    }
  }

  if (!emailLogin && !HANDLE_RE.test(key)) return json({ error: WRONG }, 400);

  try {
    let user: UserRecord | null = null;
    if (emailLogin) {
      user = await findUserByEmail(key);
    } else {
      const found = await findUserByHandle(key);
      user = found?.user ?? null;
    }

    if (!user || !user.password_hash) return json({ error: WRONG }, 400);

    const passwordOk = await verifyPassword(parsed.data.password, user.password_hash);
    if (!passwordOk) return json({ error: WRONG }, 400);

    if (!user.email_verified) {
      return json(
        {
          error: "Почта не подтверждена. Введи код из письма.",
          code: "email_not_confirmed",
          email: user.email,
        },
        403,
      );
    }

    const [tokens, clientUser] = await Promise.all([
      signTokenPair({ id: user.id, email: user.email }),
      getClientUser(user.id),
    ]);

    return json({
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      user: clientUser,
    });
  } catch {
    return json({ error: "Не удалось войти, попробуй ещё раз." }, 503);
  }
}
