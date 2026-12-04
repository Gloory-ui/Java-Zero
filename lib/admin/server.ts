import { isAuthEnabled, userIdFromAuthorization } from "@/lib/auth/jwt";
import { isDatabaseEnabled, query } from "@/lib/db/pool";

function deny(status: 401 | 403 | 503, error: string): Response {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

/** id пользователя по токену из заголовка Authorization: Bearer; null — нет токена, он неверный или устарел. */
export function userIdFromRequest(request: Request): Promise<string | null> {
  return userIdFromAuthorization(request.headers.get("authorization"));
}

/** Есть ли пользователь в public.admins. Ошибка базы — исключение: молча отказать админу хуже. */
export async function isAdminUser(userId: string): Promise<boolean> {
  if (!isDatabaseEnabled()) return false;
  const { rows } = await query<{ ok: number }>("select 1 as ok from public.admins where user_id = $1 limit 1", [
    userId,
  ]);
  return rows.length > 0;
}

/**
 * Проверка админа для API-маршрутов: токен из заголовка Authorization (adminAuthHeader на клиенте) и строка
 * в public.admins. Возвращает id админа или готовый ответ с отказом:
 *   const admin = await requireAdmin(request); if (admin instanceof Response) return admin;
 */
export async function requireAdmin(request: Request): Promise<{ userId: string } | Response> {
  if (!isAuthEnabled() || !isDatabaseEnabled()) return deny(503, "Аккаунты на сайте не настроены");
  const userId = await userIdFromRequest(request);
  if (!userId) return deny(401, "Нужен вход");
  try {
    if (!(await isAdminUser(userId))) return deny(403, "Нет прав администратора");
  } catch {
    return deny(503, "База недоступна");
  }
  return { userId };
}
