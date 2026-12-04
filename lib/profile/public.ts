"use client";

import type { LeaderRow, PublicProfile } from "@/lib/db/types";

export class PublicDataError extends Error {}

async function fetchPublicJson<T>(url: string, allowNotFound = false): Promise<T | null> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new PublicDataError("Нет связи с сервером. Проверь интернет и обнови страницу.");
  }
  if (res.status === 503) throw new PublicDataError("Аккаунты на этой версии сайта не подключены.");
  if (allowNotFound && res.status === 404) return null;
  if (!res.ok) throw new PublicDataError(`Сервер ответил ошибкой ${res.status}. Попробуй позже.`);
  return (await res.json()) as T;
}

/** null — профиля нет или он скрыт владельцем */
export function fetchPublicProfile(handle: string): Promise<PublicProfile | null> {
  return fetchPublicJson<PublicProfile | null>(`/api/profile/${encodeURIComponent(handle)}`, true);
}

export async function fetchLeaderboard(period: "week" | "all"): Promise<LeaderRow[]> {
  return (await fetchPublicJson<LeaderRow[]>(`/api/leaderboard?period=${encodeURIComponent(period)}`)) ?? [];
}

export function profileUrl(handle: string): string {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return `${origin}/u/${handle}`;
}
