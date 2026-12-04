import { z } from "zod";
import { isAuthEnabled, userIdFromAuthorization } from "@/lib/auth/jwt";
import { getClientUser } from "@/lib/auth/users";
import { withUser } from "@/lib/db/pool";
import type { AchievementRow, DailyQuestRow, ProfileRow, StageProgressRow } from "@/lib/db/types";
import { BIO_MAX, SHOWCASE_MAX } from "@/lib/profile/cosmetics";
import { safeMediaUrl } from "@/lib/profile/safe-url";
import { MAX_ATTEMPTS_KEPT } from "@/lib/progress/types";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const questIdRe = /^[a-z0-9_-]{1,40}$/;
const stageIdRe = /^[a-z0-9_-]{1,60}$/;
const achievementIdRe = /^[a-z0-9_]{1,40}$/;
const cosmeticIdSchema = z
  .string()
  .regex(/^[a-z0-9_-]{1,24}$/)
  .nullable()
  .optional()
  .transform((v) => v ?? null);

const profilePatchSchema = z.object({
  id: z.string().optional(),
  persona: z.enum(["chill", "dushny", "bigtech"]),
  streak: z.number().int().min(0).max(100_000),
  stats: z
    .record(
      z.string().min(1).max(40),
      z
        .number()
        .finite()
        .min(0)
        .max(10_000_000)
        .transform((n) => Math.floor(n)),
    )
    .refine((obj) => Object.keys(obj).length <= 20 && JSON.stringify(obj).length <= 1500, {
      message: "Слишком большие счётчики статистики.",
    }),
  sound: z.boolean(),
  last_stage: z
    .string()
    .max(120)
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  xp_total: z.number().int().min(0).max(10_000_000),
  level: z.number().int().min(1).max(999),
  stages_passed: z.number().int().min(0).max(10_000),
  streak_days: z.number().int().min(0).max(10_000),
  best_streak: z.number().int().min(0).max(10_000),
});

const profileLookSchema = z.object({
  id: z.string().optional(),
  accent: cosmeticIdSchema,
  frame: cosmeticIdSchema,
  banner: cosmeticIdSchema,
  banner_url: z
    .string()
    .max(500)
    .nullable()
    .optional()
    .transform((v) => safeMediaUrl(v)),
  avatar_url: z
    .string()
    .max(500)
    .nullable()
    .optional()
    .transform((v) => safeMediaUrl(v)),
  title: z
    .string()
    .max(60)
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  showcase: z.array(z.string().regex(achievementIdRe)).max(SHOWCASE_MAX),
  display_name: z
    .string()
    .max(80)
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  bio: z.string().max(BIO_MAX),
  is_public: z.boolean(),
});

const stageRowSchema = z.object({
  user_id: z.string().optional(),
  quest_id: z.string().regex(questIdRe),
  stage_id: z.string().regex(stageIdRe),
  code: z
    .string()
    .max(20_000)
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  attempts: z.array(z.string().max(64)).max(MAX_ATTEMPTS_KEPT),
  fails: z.number().int().min(0).max(100_000),
  started_at: z.iso
    .datetime({ offset: true })
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  passed_at: z.iso
    .datetime({ offset: true })
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  hint_used: z.boolean(),
  cheat_used: z.boolean(),
  solution_viewed: z.boolean(),
  xp: z
    .number()
    .int()
    .min(0)
    .transform((n) => Math.min(110, n)),
});

const removedStageSchema = z.union([
  z.object({
    quest_id: z.string().regex(questIdRe),
    stage_id: z.string().regex(stageIdRe),
  }),
  z
    .string()
    .regex(/^[a-z0-9_-]{1,40}\/[a-z0-9_-]{1,60}$/)
    .transform((key) => {
      const [quest_id, stage_id] = key.split("/");
      return { quest_id, stage_id };
    }),
]);

const achievementRowSchema = z.object({
  user_id: z.string().optional(),
  achievement_id: z.string().regex(achievementIdRe),
  unlocked_at: z.iso.datetime({ offset: true }),
  xp: z
    .number()
    .int()
    .min(0)
    .transform((n) => Math.min(300, n)),
});

const dailyQuestRowSchema = z.object({
  user_id: z.string().optional(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  quest_id: z.string().regex(achievementIdRe),
  xp: z
    .number()
    .int()
    .min(0)
    .transform((n) => Math.min(60, n)),
  completed_at: z.iso.datetime({ offset: true }),
});

const syncBodySchema = z.object({
  profilePatch: profilePatchSchema.optional(),
  profileLook: profileLookSchema.optional(),
  stages: z.array(stageRowSchema).max(500).optional(),
  removedStages: z.array(removedStageSchema).max(500).optional(),
  achievements: z.array(achievementRowSchema).max(300).optional(),
  dailyQuests: z.array(dailyQuestRowSchema).max(500).optional(),
});

/** Загрузка всего облачного прогресса и профиля текущего пользователя. */
export async function GET(request: Request) {
  if (!isAuthEnabled()) return json({ error: "Аккаунты на сайте не настроены." }, 503);
  const uid = await userIdFromAuthorization(request.headers.get("authorization"));
  if (!uid) return json({ error: "Сессия устарела, войди снова." }, 401);

  try {
    const user = await getClientUser(uid);
    if (!user) return json({ error: "Аккаунт не найден." }, 401);

    const data = await withUser(uid, async (c) => {
      const [profile, stages, achievements, dailyDone] = await Promise.all([
        c.query<ProfileRow>("select * from public.profiles where id = $1", [uid]),
        c.query<StageProgressRow>("select * from public.stage_progress where user_id = $1", [uid]),
        c.query<AchievementRow>("select * from public.achievements where user_id = $1", [uid]),
        c.query<DailyQuestRow>("select * from public.daily_quests where user_id = $1", [uid]),
      ]);
      return {
        user,
        profile: profile.rows[0] ?? null,
        stages: stages.rows,
        achievements: achievements.rows,
        dailyDone: dailyDone.rows,
      };
    });
    return json(data);
  } catch {
    return json({ error: "Не удалось загрузить прогресс." }, 503);
  }
}

/** Частичная или полная синхронизация прогресса и оформления профиля. */
export async function POST(request: Request) {
  if (!isAuthEnabled()) return json({ error: "Аккаунты на сайте не настроены." }, 503);
  const uid = await userIdFromAuthorization(request.headers.get("authorization"));
  if (!uid) return json({ error: "Сессия устарела, войди снова." }, 401);

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return json({ error: "Запрос должен быть в формате JSON." }, 400);
  }

  const parsed = syncBodySchema.safeParse(raw);
  if (!parsed.success) return json({ error: "Некорректные данные синхронизации." }, 400);

  const { profilePatch, profileLook, stages, removedStages, achievements, dailyQuests } = parsed.data;

  try {
    const user = await getClientUser(uid);
    if (!user) return json({ error: "Аккаунт не найден." }, 401);

    await withUser(uid, async (c) => {
      if (profilePatch) {
        await c.query(
          `insert into public.profiles (
             id, persona, streak, stats, sound, last_stage, xp_total, level, stages_passed, streak_days, best_streak
           ) values ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11)
           on conflict (id) do update set
             persona = excluded.persona,
             streak = excluded.streak,
             stats = excluded.stats,
             sound = excluded.sound,
             last_stage = excluded.last_stage,
             xp_total = excluded.xp_total,
             level = excluded.level,
             stages_passed = excluded.stages_passed,
             streak_days = excluded.streak_days,
             best_streak = excluded.best_streak`,
          [
            uid,
            profilePatch.persona,
            profilePatch.streak,
            JSON.stringify(profilePatch.stats),
            profilePatch.sound,
            profilePatch.last_stage,
            profilePatch.xp_total,
            profilePatch.level,
            profilePatch.stages_passed,
            profilePatch.streak_days,
            profilePatch.best_streak,
          ],
        );
      }

      if (profileLook) {
        await c.query(
          `insert into public.profiles (
             id, accent, frame, banner, banner_url, avatar_url, title, showcase, display_name, bio, is_public
           ) values ($1, $2, $3, $4, $5, $6, $7, $8::text[], $9, $10, $11)
           on conflict (id) do update set
             accent = excluded.accent,
             frame = excluded.frame,
             banner = excluded.banner,
             banner_url = excluded.banner_url,
             avatar_url = excluded.avatar_url,
             title = excluded.title,
             showcase = excluded.showcase,
             display_name = excluded.display_name,
             bio = excluded.bio,
             is_public = excluded.is_public`,
          [
            uid,
            profileLook.accent,
            profileLook.frame,
            profileLook.banner,
            profileLook.banner_url,
            profileLook.avatar_url,
            profileLook.title,
            profileLook.showcase,
            profileLook.display_name,
            profileLook.bio,
            profileLook.is_public,
          ],
        );
      }

      if (stages && stages.length > 0) {
        for (const row of stages) {
          await c.query(
            `insert into public.stage_progress (
               user_id, quest_id, stage_id, code, attempts, fails,
               started_at, passed_at, hint_used, cheat_used, solution_viewed, xp
             ) values ($1, $2, $3, $4, $5::text[], $6, $7, $8, $9, $10, $11, $12)
             on conflict (user_id, quest_id, stage_id) do update set
               code = excluded.code,
               attempts = excluded.attempts,
               fails = excluded.fails,
               started_at = excluded.started_at,
               passed_at = excluded.passed_at,
               hint_used = excluded.hint_used,
               cheat_used = excluded.cheat_used,
               solution_viewed = excluded.solution_viewed,
               xp = excluded.xp`,
            [
              uid,
              row.quest_id,
              row.stage_id,
              row.code,
              row.attempts,
              row.fails,
              row.started_at,
              row.passed_at,
              row.hint_used,
              row.cheat_used,
              row.solution_viewed,
              row.xp,
            ],
          );
        }
      }

      if (removedStages && removedStages.length > 0) {
        for (const item of removedStages) {
          await c.query("delete from public.stage_progress where user_id = $1 and quest_id = $2 and stage_id = $3", [
            uid,
            item.quest_id,
            item.stage_id,
          ]);
        }
      }

      if (achievements && achievements.length > 0) {
        for (const row of achievements) {
          await c.query(
            `insert into public.achievements (user_id, achievement_id, unlocked_at, xp)
             values ($1, $2, $3, $4)
             on conflict (user_id, achievement_id) do nothing`,
            [uid, row.achievement_id, row.unlocked_at, row.xp],
          );
        }
      }

      if (dailyQuests && dailyQuests.length > 0) {
        for (const row of dailyQuests) {
          await c.query(
            `insert into public.daily_quests (user_id, day, quest_id, xp, completed_at)
             values ($1, $2::date, $3, $4, $5)
             on conflict (user_id, day, quest_id) do nothing`,
            [uid, row.day, row.quest_id, row.xp, row.completed_at],
          );
        }
      }
    });

    return json({ ok: true, syncedAt: Date.now() });
  } catch {
    return json({ error: "Не удалось синхронизировать прогресс." }, 503);
  }
}
