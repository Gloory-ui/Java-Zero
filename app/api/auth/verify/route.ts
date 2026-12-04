import { z } from "zod";
import { HANDLE_RE, normalizeHandle } from "@/lib/account/handle";
import { isAuthEnabled, signTokenPair } from "@/lib/auth/jwt";
import { getClientUser, verifyUserOtp } from "@/lib/auth/users";
import { query } from "@/lib/db/pool";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const bodySchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  code: z.string().trim().min(1).max(20),
  type: z.enum(["signup", "reset"]).optional().default("signup"),
  handle: z.string().max(40).optional(),
});

/** Подтверждение 6-значного кода из письма (регистрация или сброс пароля). */
export async function POST(request: Request) {
  if (!isAuthEnabled()) return json({ error: "Аккаунты на сайте не настроены." }, 503);

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return json({ error: "Запрос должен быть в формате JSON." }, 400);
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return json({ error: "Код неверный или устарел. Запроси новый." }, 400);
  }

  const code = parsed.data.code.replace(/\s+/g, "");
  if (!code) return json({ error: "Код неверный или устарел. Запроси новый." }, 400);

  let result: Awaited<ReturnType<typeof verifyUserOtp>>;
  try {
    result = await verifyUserOtp(parsed.data.email, code, parsed.data.type);
  } catch {
    return json({ error: "Не удалось проверить код. Попробуй позже." }, 503);
  }

  if (!result.ok) {
    if (result.reason === "too_many") {
      return json({ error: "Слишком много неверных попыток. Запроси новый код." }, 429);
    }
    return json({ error: "Код неверный или устарел. Запроси новый." }, 400);
  }

  const { user } = result;
  try {
    const [clientUser, tokens] = await Promise.all([
      getClientUser(user.id),
      signTokenPair({ id: user.id, email: user.email }),
    ]);

    let current = clientUser?.handle ?? null;
    let handleSaved: "ok" | "taken" | "invalid" | "error" = "ok";
    if (parsed.data.handle !== undefined) {
      const wanted = normalizeHandle(parsed.data.handle);
      if (!HANDLE_RE.test(wanted)) {
        handleSaved = "invalid";
      } else if (current) {
        handleSaved = current === wanted ? "ok" : "taken";
      } else {
        try {
          await query("update public.profiles set handle = $1 where id = $2", [wanted, user.id]);
          current = wanted;
          handleSaved = "ok";
        } catch (error) {
          const errCode =
            error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
          handleSaved = errCode === "23505" ? "taken" : "error";
        }
      }
    }

    const responseUser = clientUser
      ? { ...clientUser, handle: current }
      : { id: user.id, email: user.email, name: null, avatar: null, createdAt: user.created_at, handle: current };

    return json({
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      user: responseUser,
      handle: current,
      handleSaved,
    });
  } catch {
    return json({ error: "Не удалось завершить вход. Попробуй позже." }, 503);
  }
}
