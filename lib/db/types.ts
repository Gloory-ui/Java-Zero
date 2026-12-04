// Типы таблиц PostgreSQL (схема в db/schema.sql).

export type ProfileRow = {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
  persona: "chill" | "dushny" | "bigtech";
  /** Сданные подряд этапы без проваленных проверок */
  streak: number;
  /** Счётчики для достижений с уровнями */
  stats: Record<string, number>;
  sound: boolean;
  last_stage: string | null;
  handle: string | null;
  bio: string;
  accent: string | null;
  frame: string | null;
  banner: string | null;
  banner_url: string | null;
  title: string | null;
  showcase: string[];
  is_public: boolean;
  xp_total: number;
  level: number;
  stages_passed: number;
  streak_days: number;
  best_streak: number;
  created_at: string;
  updated_at: string;
};

/**
 * Публичный профиль из get_public_profile(): только поля для показа. Страница есть у каждого ника.
 * У скрытого профиля (is_public = false) база не отдаёт статистику, титул, витрину и достижения
 */
export type PublicProfile = Pick<
  ProfileRow,
  "handle" | "display_name" | "avatar_url" | "bio" | "accent" | "frame" | "banner" | "banner_url" | "title" | "showcase"
> & {
  is_public: boolean;
  xp_total: number;
  stages_passed: number | null;
  streak_days: number | null;
  best_streak: number | null;
  created_at: string;
  achievements: { id: string; at: string }[];
};

/**
 * Строка таблицы лидеров: в таблице все студенты с опытом. xp — за период, xp_total — весь опыт
 * (по нему считается уровень). Оба считает база. У скрытого профиля title всегда null
 */
export type LeaderRow = Pick<ProfileRow, "handle" | "display_name" | "avatar_url" | "accent" | "frame" | "title"> & {
  is_public: boolean;
  xp_total: number;
  xp: number;
};

export type StageProgressRow = {
  user_id: string;
  quest_id: string;
  stage_id: string;
  code: string | null;
  attempts: string[];
  fails: number;
  started_at: string | null;
  passed_at: string | null;
  hint_used: boolean;
  cheat_used: boolean;
  solution_viewed: boolean;
  xp: number;
  updated_at: string;
};

export type AchievementRow = { user_id: string; achievement_id: string; unlocked_at: string; xp: number };

export type DailyQuestRow = { user_id: string; day: string; quest_id: string; xp: number; completed_at: string };

export type RarityRow = { achievement_id: string; holders: number; total: number };
