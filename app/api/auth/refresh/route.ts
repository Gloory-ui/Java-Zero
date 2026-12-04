import { z } from "zod";
import { isAuthEnabled, signTokenPair, verifyRefreshToken } from "@/lib/auth/jwt";
import { findUserById, getClientUser } from "@/lib/auth/users";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const bodySchema = z.object({
  refresh_token: z.string().min(1).max(4096),
});

/** Обновление пары access/refresh токенов по refresh_token. */
export async function POST(request: Request) {
  if (!isAuthEnabled()) return json({ error: "Аккаунты на сайте не настроены." }, 503);

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return json({ error: "Сессия устарела, войди снова." }, 401);
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return json({ error: "Сессия устарела, войди снова." }, 401);

  const verified = await verifyRefreshToken(parsed.data.refresh_token);
  if (!verified) return json({ error: "Сессия устарела, войди снова." }, 401);

  try {
    const user = await findUserById(verified.userId);
    if (!user) return json({ error: "Аккаунт не найден." }, 401);

    const [tokens, clientUser] = await Promise.all([
      signTokenPair({ id: user.id, email: user.email }),
      getClientUser(user.id),
    ]);
    if (!clientUser) return json({ error: "Аккаунт не найден." }, 401);

    return json({
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      user: clientUser,
    });
  } catch {
    return json({ error: "Не удалось обновить сессию." }, 503);
  }
}
