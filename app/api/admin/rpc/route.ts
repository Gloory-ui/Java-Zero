import { z } from "zod";
import { isAdminUser, requireAdmin } from "@/lib/admin/server";
import { isAuthEnabled, userIdFromAuthorization } from "@/lib/auth/jwt";
import { isDatabaseEnabled, withUser } from "@/lib/db/pool";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const requestSchema = z.object({
  fn: z.string().min(1).max(64),
  args: z.record(z.string(), z.unknown()).optional(),
});

const adminLeaderboardArgs = z.object({
  p_search: z.string().max(100).nullable().optional().default(null),
  p_limit: z.number().int().min(1).max(500).optional().default(100),
});

const adminBanArgs = z.object({
  p_user: z.uuid(),
  p_banned: z.boolean(),
  p_reason: z.string().max(200).optional().default(""),
});

const adminOverviewArgs = z.object({
  p_days: z.number().int().min(1).max(366).optional().default(30),
});

const adminActivityArgs = z.object({
  p_days: z.number().int().min(1).max(366).optional().default(30),
  p_bucket: z.enum(["day", "week"]).optional().default("day"),
  p_tz: z.string().min(1).max(80).optional().default("UTC"),
});

const adminFunnelArgs = z.object({
  p_idle_days: z.number().int().min(1).max(365).optional().default(14),
});

const adminHardStagesArgs = z.object({
  p_limit: z.number().int().min(1).max(50).optional().default(10),
  p_min_students: z.number().int().min(1).max(1000).optional().default(3),
});

/** Белый список админских RPC-функций PostgreSQL. */
export async function POST(request: Request) {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return json({ error: "Запрос должен быть в формате JSON." }, 400);
  }
  const parsed = requestSchema.safeParse(raw);
  if (!parsed.success) return json({ error: "Неверный формат запроса." }, 400);

  const { fn, args = {} } = parsed.data;

  if (fn === "is_admin") {
    if (!isAuthEnabled() || !isDatabaseEnabled()) {
      return json({ error: "Аккаунты на сайте не настроены" }, 503);
    }
    const uid = await userIdFromAuthorization(request.headers.get("authorization"));
    if (!uid) return json({ error: "Нужен вход" }, 401);
    try {
      return json({ data: await isAdminUser(uid) });
    } catch {
      return json({ error: "База недоступна" }, 503);
    }
  }

  const admin = await requireAdmin(request);
  if (admin instanceof Response) return admin;

  try {
    switch (fn) {
      case "admin_leaderboard": {
        const a = adminLeaderboardArgs.safeParse(args);
        if (!a.success) return json({ error: "Некорректные параметры запроса." }, 400);
        const { rows } = await withUser(admin.userId, (c) =>
          c.query("select * from public.admin_leaderboard($1, $2)", [a.data.p_search, a.data.p_limit]),
        );
        return json({ data: rows });
      }
      case "admin_set_leaderboard_ban": {
        const a = adminBanArgs.safeParse(args);
        if (!a.success) return json({ error: "Некорректные параметры запроса." }, 400);
        await withUser(admin.userId, (c) =>
          c.query("select public.admin_set_leaderboard_ban($1, $2, $3)", [
            a.data.p_user,
            a.data.p_banned,
            a.data.p_reason,
          ]),
        );
        return json({ data: null });
      }
      case "admin_overview": {
        const a = adminOverviewArgs.safeParse(args);
        if (!a.success) return json({ error: "Некорректные параметры запроса." }, 400);
        const { rows } = await withUser(admin.userId, (c) =>
          c.query<{ data: unknown }>("select public.admin_overview($1) as data", [a.data.p_days]),
        );
        return json({ data: rows[0]?.data ?? null });
      }
      case "admin_activity": {
        const a = adminActivityArgs.safeParse(args);
        if (!a.success) return json({ error: "Некорректные параметры запроса." }, 400);
        const { rows } = await withUser(admin.userId, (c) =>
          c.query("select * from public.admin_activity($1, $2, $3)", [a.data.p_days, a.data.p_bucket, a.data.p_tz]),
        );
        return json({ data: rows });
      }
      case "admin_funnel": {
        const a = adminFunnelArgs.safeParse(args);
        if (!a.success) return json({ error: "Некорректные параметры запроса." }, 400);
        const { rows } = await withUser(admin.userId, (c) =>
          c.query("select * from public.admin_funnel($1)", [a.data.p_idle_days]),
        );
        return json({ data: rows });
      }
      case "admin_hard_stages": {
        const a = adminHardStagesArgs.safeParse(args);
        if (!a.success) return json({ error: "Некорректные параметры запроса." }, 400);
        const { rows } = await withUser(admin.userId, (c) =>
          c.query("select * from public.admin_hard_stages($1, $2)", [a.data.p_limit, a.data.p_min_students]),
        );
        return json({ data: rows });
      }
      default:
        return json({ error: "Неизвестная функция." }, 400);
    }
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
    if (code === "42501") return json({ error: "Нет прав администратора." }, 403);
    return json({ error: "Не удалось выполнить запрос.", ...(code ? { code } : {}) }, 503);
  }
}
