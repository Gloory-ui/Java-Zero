import { z } from "zod";
import { HANDLE_RE, normalizeHandle, PASSWORD_MAX, PASSWORD_MIN } from "@/lib/account/handle";
import { clientIp, RateLimiter } from "@/lib/ai/rate-limit";
import { generateOtpCode, isSmtpEnabled, sendOtpEmail } from "@/lib/auth/email";
import { isAuthEnabled } from "@/lib/auth/jwt";
import { hashPassword } from "@/lib/auth/passwords";
import { createUserWithProfile, findUserByEmail, setOtpForUser, updateUserPassword } from "@/lib/auth/users";
import { query } from "@/lib/db/pool";

const WINDOW_MS = 15 * 60 * 1000;
const byIp = new RateLimiter(10, WINDOW_MS);
const byEmail = new RateLimiter(10, WINDOW_MS);

const json = (body: unknown, status = 200, headers?: HeadersInit) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

const emailField = z.string().trim().toLowerCase().pipe(z.email().max(254));

const resendSchema = z.object({
  email: emailField,
  resend: z.literal(true),
});

const signupSchema = z.object({
  email: emailField,
  password: z.string().min(PASSWORD_MIN).max(PASSWORD_MAX),
  handle: z.string().max(40),
});

function checkRateLimit(ip: string, email: string): Response | null {
  for (const limit of [byIp.hit(ip), byEmail.hit(email)]) {
    if (!limit.ok) {
      const minutes = Math.ceil(limit.retryAfterMs / 60_000);
      return json({ error: `Слишком много попыток. Попробуй через ${minutes} мин.` }, 429, {
        "Retry-After": String(Math.ceil(limit.retryAfterMs / 1000)),
      });
    }
  }
  return null;
}

/** Регистрация по почте с 6-значным кодом или повторная отправка кода неподтверждённому аккаунту. */
export async function POST(request: Request) {
  if (!isAuthEnabled()) return json({ error: "Регистрация на сайте не настроена." }, 503);

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return json({ error: "Запрос должен быть в формате JSON." }, 400);
  }

  const ip = clientIp(request.headers);

  if (raw && typeof raw === "object" && "resend" in raw && (raw as { resend?: unknown }).resend === true) {
    const parsed = resendSchema.safeParse(raw);
    if (!parsed.success) return json({ error: "Проверь адрес почты: в нём ошибка." }, 400);

    const limited = checkRateLimit(ip, parsed.data.email);
    if (limited) return limited;

    if (!isSmtpEnabled()) return json({ error: "Почтовый сервер не настроен." }, 503);

    try {
      const existing = await findUserByEmail(parsed.data.email);
      if (existing && !existing.email_verified) {
        const code = generateOtpCode();
        await setOtpForUser(existing.id, code, "signup");
        await sendOtpEmail({ to: parsed.data.email, code, purpose: "signup" });
      }
      return json({ ok: true });
    } catch {
      return json({ error: "Не удалось отправить письмо. Попробуй позже." }, 503);
    }
  }

  const parsed = signupSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    if (issue?.path[0] === "password") {
      return json({ error: `Пароль — от ${PASSWORD_MIN} до ${PASSWORD_MAX} символов.` }, 400);
    }
    if (issue?.path[0] === "email") {
      return json({ error: "Проверь адрес почты: в нём ошибка." }, 400);
    }
    return json({ error: "Некорректные данные для регистрации." }, 400);
  }

  const handle = normalizeHandle(parsed.data.handle);
  if (!HANDLE_RE.test(handle)) {
    return json({ error: "Ник — от 3 до 20 символов: латиница, цифры и _." }, 400);
  }

  const limited = checkRateLimit(ip, parsed.data.email);
  if (limited) return limited;

  if (!isSmtpEnabled()) return json({ error: "Почтовый сервер не настроен." }, 503);

  try {
    const existing = await findUserByEmail(parsed.data.email);
    if (existing?.email_verified) {
      return json({ error: "Эта почта уже зарегистрирована. Войди или восстанови пароль." }, 409);
    }

    const passwordHash = await hashPassword(parsed.data.password);
    const code = generateOtpCode();

    if (existing) {
      await updateUserPassword(existing.id, passwordHash);
      try {
        await query("update public.profiles set handle = $1 where id = $2", [handle, existing.id]);
      } catch (error) {
        const errCode =
          error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
        if (errCode !== "23505") throw error;
      }
      await setOtpForUser(existing.id, code, "signup");
    } else {
      const { user } = await createUserWithProfile({
        email: parsed.data.email,
        passwordHash,
        emailVerified: false,
        provider: "email",
        wantedHandle: handle,
        displayName: handle,
        userName: handle,
      });
      await setOtpForUser(user.id, code, "signup");
    }

    try {
      await sendOtpEmail({ to: parsed.data.email, code, purpose: "signup" });
    } catch {
      return json({ error: "Не удалось отправить письмо. Попробуй позже." }, 503);
    }

    return json({ ok: true });
  } catch {
    return json({ error: "Не удалось завершить регистрацию. Попробуй позже." }, 503);
  }
}
