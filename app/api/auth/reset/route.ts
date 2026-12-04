import { z } from "zod";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/account/handle";
import { clientIp, RateLimiter } from "@/lib/ai/rate-limit";
import { generateOtpCode, isSmtpEnabled, sendOtpEmail } from "@/lib/auth/email";
import { isAuthEnabled, signTokenPair, userIdFromAuthorization } from "@/lib/auth/jwt";
import { hashPassword } from "@/lib/auth/passwords";
import {
  findUserByEmail,
  findUserById,
  getClientUser,
  setOtpForUser,
  updateUserPassword,
  verifyUserOtp,
} from "@/lib/auth/users";

const WINDOW_MS = 15 * 60 * 1000;
const byIp = new RateLimiter(10, WINDOW_MS);
const byEmail = new RateLimiter(5, WINDOW_MS);

const json = (body: unknown, status = 200, headers?: HeadersInit) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

const emailField = z.string().trim().toLowerCase().pipe(z.email().max(254));

const requestOtpSchema = z.object({
  email: emailField,
});

const verifyOtpSchema = z.object({
  email: emailField,
  code: z.string().trim().min(1).max(20),
});

const setPasswordSchema = z.object({
  password: z.string().min(PASSWORD_MIN).max(PASSWORD_MAX),
});

/**
 * Сброс пароля в три шага:
 * A) { email } — отправить код на почту;
 * B) { email, code } — проверить код и выдать сессию;
 * C) { password } + Authorization Bearer — установить новый пароль.
 */
export async function POST(request: Request) {
  if (!isAuthEnabled()) return json({ error: "Аккаунты на сайте не настроены." }, 503);

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return json({ error: "Запрос должен быть в формате JSON." }, 400);
  }

  if (!raw || typeof raw !== "object") {
    return json({ error: "Неверный формат запроса." }, 400);
  }

  const body = raw as Record<string, unknown>;

  // Режим C: установка нового пароля авторизованным пользователем
  if (body.password !== undefined) {
    const uid = await userIdFromAuthorization(request.headers.get("authorization"));
    if (!uid) return json({ error: "Сессия восстановления устарела. Запроси код заново." }, 401);

    const parsed = setPasswordSchema.safeParse(raw);
    if (!parsed.success) {
      return json({ error: `Пароль — от ${PASSWORD_MIN} до ${PASSWORD_MAX} символов.` }, 400);
    }

    try {
      const user = await findUserById(uid);
      if (!user) return json({ error: "Аккаунт не найден." }, 401);

      const passwordHash = await hashPassword(parsed.data.password);
      await updateUserPassword(uid, passwordHash);
      return json({ ok: true });
    } catch {
      return json({ error: "Не удалось сохранить новый пароль." }, 503);
    }
  }

  // Режим B: проверка кода из письма
  if (body.code !== undefined) {
    const parsed = verifyOtpSchema.safeParse(raw);
    if (!parsed.success) return json({ error: "Код неверный или устарел. Запроси новый." }, 400);

    const code = parsed.data.code.replace(/\s+/g, "");
    if (!code) return json({ error: "Код неверный или устарел. Запроси новый." }, 400);

    try {
      const result = await verifyUserOtp(parsed.data.email, code, "reset");
      if (!result.ok) {
        if (result.reason === "too_many") {
          return json({ error: "Слишком много неверных попыток. Запроси новый код." }, 429);
        }
        return json({ error: "Код неверный или устарел. Запроси новый." }, 400);
      }

      const [tokens, clientUser] = await Promise.all([
        signTokenPair({ id: result.user.id, email: result.user.email }),
        getClientUser(result.user.id),
      ]);
      return json({
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
        user: clientUser,
      });
    } catch {
      return json({ error: "Не удалось проверить код. Попробуй позже." }, 503);
    }
  }

  // Режим A: запрос кода сброса на почту
  const parsed = requestOtpSchema.safeParse(raw);
  if (!parsed.success) return json({ error: "Проверь адрес почты: в нём ошибка." }, 400);

  const ip = clientIp(request.headers);
  for (const limit of [byIp.hit(ip), byEmail.hit(parsed.data.email)]) {
    if (!limit.ok) {
      const minutes = Math.ceil(limit.retryAfterMs / 60_000);
      return json({ error: `Слишком много попыток. Попробуй через ${minutes} мин.` }, 429, {
        "Retry-After": String(Math.ceil(limit.retryAfterMs / 1000)),
      });
    }
  }

  if (!isSmtpEnabled()) return json({ error: "Почтовый сервер не настроен." }, 503);

  try {
    const user = await findUserByEmail(parsed.data.email);
    if (user) {
      const code = generateOtpCode();
      await setOtpForUser(user.id, code, "reset");
      try {
        await sendOtpEmail({ to: parsed.data.email, code, purpose: "reset" });
      } catch {
        return json({ error: "Не удалось отправить письмо. Попробуй позже." }, 503);
      }
    }
    return json({ ok: true });
  } catch {
    return json({ error: "Не удалось отправить код. Попробуй позже." }, 503);
  }
}
