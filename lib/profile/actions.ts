"use client";

import { HANDLE_RE, normalizeHandle } from "@/lib/account/handle";
import { useAccount } from "@/lib/account/store";
import { authFetch } from "@/lib/auth/client";
import { CUSTOM_BANNER } from "./cosmetics";
import { type MediaKind, prepareImage, uploadImage } from "./media";
import { useProfile } from "./store";

export type HandleCheck = "ok" | "taken" | "invalid" | "error";

export { normalizeHandle };

export async function checkHandle(raw: string): Promise<HandleCheck> {
  const handle = normalizeHandle(raw);
  if (!HANDLE_RE.test(handle)) return "invalid";
  try {
    const res = await authFetch(`/api/profile/handle?handle=${encodeURIComponent(handle)}`);
    if (!res.ok) return "error";
    const body = (await res.json()) as { available?: boolean; reason?: string };
    if (body.reason === "invalid") return "invalid";
    return body.available ? "ok" : "taken";
  } catch {
    return "error";
  }
}

/**
 * Ник сохраняется отдельно от остального профиля: уникальность проверяет база, занятый ник вернёт «taken».
 * uid можно передать явно сразу после регистрации: состояние аккаунта в этот момент ещё может обновляться
 */
export async function saveHandle(raw: string, userId?: string): Promise<HandleCheck> {
  const handle = normalizeHandle(raw);
  if (!HANDLE_RE.test(handle)) return "invalid";
  const uid = userId ?? useAccount.getState().user?.id;
  if (!uid) return "error";
  try {
    const res = await authFetch("/api/profile/handle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handle }),
    });
    if (res.status === 409) return "taken";
    if (!res.ok) return "error";
    const body = (await res.json().catch(() => null)) as { ok?: boolean; handle?: string } | null;
    if (!body?.ok) return "error";
    useProfile.getState().set({ handle: body.handle ?? handle });
    return "ok";
  } catch {
    return "error";
  }
}

/** Своя картинка: сжатие, загрузка в хранилище, ссылка — в профиль. Ошибки с понятным текстом бросает MediaError */
export async function uploadProfileImage(kind: MediaKind, file: File): Promise<void> {
  const uid = useAccount.getState().user?.id;
  if (!uid) throw new Error("Войди в аккаунт, чтобы загрузить картинку.");
  const blob = await prepareImage(file, kind);
  const url = await uploadImage(uid, kind, blob);
  useProfile.getState().set(kind === "avatar" ? { avatarUrl: url } : { bannerUrl: url, banner: CUSTOM_BANNER });
}
