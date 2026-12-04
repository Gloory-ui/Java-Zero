"use client";

import {
  authFetch,
  type ClientSession,
  type ClientUser,
  getStoredSession,
  getValidAccessToken,
  hasStoredSession,
  parseJwtPayload,
  subscribeAuthChange,
} from "@/lib/auth/client";
import type { AchievementRow, DailyQuestRow, ProfileRow, StageProgressRow } from "@/lib/db/types";
import { type ProfileLookPatch, profileFromRow, profileOnSignIn, profileToPatch } from "@/lib/profile/row";
import { EMPTY_PROFILE, type ProfileData, profileData, useProfile } from "@/lib/profile/store";
import {
  achievementToRow,
  dailyToRow,
  diffProgress,
  isSyncableDailyKey,
  isSyncableKey,
  type ProfilePatch,
  profilePatch,
  progressFromRows,
  progressOnSignIn,
  stageToRow,
} from "@/lib/progress/merge";
import { useProgress } from "@/lib/progress/store";
import type { ProgressData } from "@/lib/progress/types";
import { fetchAuthMethods } from "./actions";
import { describeSyncError, retryDelay } from "./errors";
import { type AccountUser, useAccount } from "./store";

const PUSH_DELAY_MS = 1500;

type SyncGetResponse = {
  user: ClientUser | null;
  profile: ProfileRow | null;
  stages: StageProgressRow[];
  achievements: AchievementRow[];
  dailyDone: DailyQuestRow[];
};

type SyncPayload = {
  profilePatch?: ProfilePatch;
  profileLook?: ProfileLookPatch;
  stages?: Omit<StageProgressRow, "updated_at">[];
  removedStages?: { quest_id: string; stage_id: string }[];
  achievements?: AchievementRow[];
  dailyQuests?: DailyQuestRow[];
};

function toUser(user: {
  id: string;
  email?: string | null;
  name?: string | null;
  avatar?: string | null;
  createdAt?: string | null;
}): AccountUser {
  return {
    id: user.id,
    email: user.email ?? null,
    name: user.name ?? user.email?.split("@")[0] ?? null,
    avatar: user.avatar?.startsWith("https://") ? user.avatar : null,
    createdAt: user.createdAt ?? null,
  };
}

function userFromSession(token: string, session: ClientSession | null): AccountUser | null {
  if (session?.user?.id) return toUser(session.user);
  const payload = parseJwtPayload(token) as {
    sub?: unknown;
    email?: unknown;
    name?: unknown;
    avatar?: unknown;
    createdAt?: unknown;
  } | null;
  if (typeof payload?.sub !== "string" || !payload.sub) return null;
  return toUser({
    id: payload.sub,
    email: typeof payload.email === "string" ? payload.email : null,
    name: typeof payload.name === "string" ? payload.name : null,
    avatar: typeof payload.avatar === "string" ? payload.avatar : null,
    createdAt: typeof payload.createdAt === "string" ? payload.createdAt : null,
  });
}

function snapshot(): ProgressData {
  const { stages, cleanRun, achievements, dailyDone, stats, daily, persona, sound, lastStage } = useProgress.getState();
  return {
    stages,
    cleanRun,
    achievements,
    dailyDone,
    stats,
    persona,
    sound,
    ...(daily ? { daily } : {}),
    ...(lastStage ? { lastStage } : {}),
  };
}

async function ensureHydrated() {
  const api = useProgress.persist;
  if (api && !api.hasHydrated()) await api.rehydrate();
  const profileApi = useProfile.persist;
  if (profileApi && !profileApi.hasHydrated()) await profileApi.rehydrate();
}

const sameProfile = (a: ProfileData, b: ProfileData) => JSON.stringify(a) === JSON.stringify(b);

async function parseError(res: Response): Promise<{ status: number; code?: string; message: string }> {
  const body = (await res.json().catch(() => null)) as { error?: string; message?: string; code?: string } | null;
  return {
    status: res.status,
    code: body?.code,
    message: body?.error ?? body?.message ?? `Сервер ответил ${res.status}`,
  };
}

async function pushSync(payload: SyncPayload) {
  const res = await authFetch("/api/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await parseError(res);
}

// ——— Синхронизация ———

let userId: string | null = null;
let lastSynced: ProgressData | null = null;
let lastProfile: ProfileData | null = null;
let unsubscribe: (() => void) | null = null;
let unsubscribeProfile: (() => void) | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryAttempt = 0;

function failed(error: unknown) {
  useAccount.setState({ sync: "error", error: describeSyncError(error) });
}

function buildSyncPayload(
  uid: string,
  prev: ProgressData | null,
  next: ProgressData,
  byValue = false,
  profile?: ProfileData,
): SyncPayload {
  const diff = diffProgress(prev, next);
  let stageKeys = diff.stageKeys.filter(isSyncableKey);
  if (byValue && prev) {
    // При первом слиянии prev собран из строк БД: сравниваем по содержимому, а не по ссылкам
    stageKeys = stageKeys.filter((key) => {
      const before = prev.stages[key];
      return (
        !before ||
        JSON.stringify(stageToRow(uid, key, before)) !== JSON.stringify(stageToRow(uid, key, next.stages[key]))
      );
    });
  }

  const payload: SyncPayload = {};
  if (diff.profileChanged) payload.profilePatch = profilePatch(uid, next);
  if (stageKeys.length > 0) payload.stages = stageKeys.map((key) => stageToRow(uid, key, next.stages[key]));
  if (diff.achievementIds.length > 0) {
    payload.achievements = diff.achievementIds.map((id) => achievementToRow(uid, id, next.achievements[id]));
  }
  const dailyKeys = diff.dailyKeys.filter(isSyncableDailyKey);
  if (dailyKeys.length > 0) {
    payload.dailyQuests = dailyKeys.map((key) => dailyToRow(uid, key, next.dailyDone[key]));
  }
  const removedKeys = diff.removedStageKeys.filter(isSyncableKey);
  if (removedKeys.length > 0) {
    payload.removedStages = removedKeys.map((key) => {
      const [quest_id, stage_id] = key.split("/");
      return { quest_id, stage_id };
    });
  }
  if (profile) payload.profileLook = profileToPatch(uid, profile);
  return payload;
}

async function flush() {
  clearTimeout(timer);
  const uid = userId;
  if (!uid) return;
  const next = snapshot();
  const diff = diffProgress(lastSynced, next);
  const progressSame =
    !diff.profileChanged &&
    diff.stageKeys.length === 0 &&
    diff.achievementIds.length === 0 &&
    diff.dailyKeys.length === 0 &&
    diff.removedStageKeys.length === 0;
  const profileNow = profileData(useProfile.getState());
  const profileSame = lastProfile === null || sameProfile(lastProfile, profileNow);
  if (progressSame && profileSame) return;

  useAccount.setState({ sync: "syncing" });
  try {
    const payload = buildSyncPayload(uid, lastSynced, next, false, profileSame ? undefined : profileNow);
    if (Object.keys(payload).length > 0) await pushSync(payload);
    if (userId !== uid) return;
    lastSynced = next;
    lastProfile = profileNow;
    useAccount.setState({ sync: "synced", syncedAt: Date.now(), error: undefined });
  } catch (error) {
    if (userId !== uid) return;
    // lastSynced не двигаем: следующая попытка отправит всё, что не дошло
    failed(error);
    timer = setTimeout(() => void flush(), retryDelay(1));
  }
}

const onHide = () => {
  if (document.visibilityState === "hidden") void flush();
};

const onOnline = () => {
  if (!userId) return;
  if (lastSynced) void flush();
  else void startSync(userId);
};

function stopSync() {
  clearTimeout(timer);
  clearTimeout(retryTimer);
  unsubscribe?.();
  unsubscribe = null;
  unsubscribeProfile?.();
  unsubscribeProfile = null;
  lastProfile = null;
  userId = null;
  lastSynced = null;
  if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onHide);
  if (typeof window !== "undefined") window.removeEventListener("online", onOnline);
}

/**
 * Вход: облачный прогресс сливается с локальным, результат уходит обратно, дальше изменения отправляются сами.
 * Если первая попытка сорвалась (нет сети, база ещё не готова), повторяем с растущей паузой и при появлении сети.
 */
async function startSync(uid: string) {
  stopSync();
  userId = uid;
  if (typeof window !== "undefined") window.addEventListener("online", onOnline);
  useAccount.setState({ sync: "syncing" });
  try {
    const res = await authFetch("/api/sync");
    if (!res.ok) throw await parseError(res);
    const data = (await res.json()) as SyncGetResponse;
    if (userId !== uid) return;
    if (data.user?.id) useAccount.setState({ user: toUser(data.user) });

    await ensureHydrated();
    if (userId !== uid) return;

    const remote = progressFromRows(data.profile, data.stages ?? [], data.achievements ?? [], data.dailyDone ?? []);
    const store = useProgress.getState();
    const merged = progressOnSignIn(snapshot(), store.owner, remote, uid);
    store.replace(merged);
    store.setOwner(uid);

    // Профиль: настроенный в аккаунте главнее, оформление гостя переезжает в новый аккаунт
    const profileStore = useProfile.getState();
    const mergedProfile = profileOnSignIn(profileData(profileStore), profileStore.owner, data.profile, uid);
    profileStore.replace(mergedProfile, uid);
    const cloudProfile = data.profile ? profileFromRow(data.profile) : null;
    const profileNeedsPush = data.profile
      ? !cloudProfile || !sameProfile(cloudProfile, mergedProfile)
      : !sameProfile(EMPTY_PROFILE, mergedProfile);

    const payload = buildSyncPayload(uid, remote, merged, true, profileNeedsPush ? mergedProfile : undefined);
    if (Object.keys(payload).length > 0) await pushSync(payload);
    if (userId !== uid) return;

    lastSynced = merged;
    lastProfile = mergedProfile;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), PUSH_DELAY_MS);
    };
    unsubscribe = useProgress.subscribe(schedule);
    unsubscribeProfile = useProfile.subscribe(schedule);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onHide);
    retryAttempt = 0;
    useAccount.setState({ sync: "synced", syncedAt: Date.now(), error: undefined });
  } catch (error) {
    if (userId !== uid) return;
    failed(error);
    retryTimer = setTimeout(() => {
      if (userId === uid) void startSync(uid);
    }, retryDelay(retryAttempt++));
  }
}

/**
 * Сессии нет: если в браузере лежит прогресс аккаунта, убираем его — он сохранён в облаке, а следующий человек
 * (или другой аккаунт) должен начать с чистого листа. Гостевой прогресс не трогаем.
 */
async function dropAccountProgress() {
  await ensureHydrated();
  if (useProgress.getState().owner) useProgress.getState().clearAfterSignOut();
  if (useProfile.getState().owner) useProfile.getState().clearAfterSignOut();
}

function applySession(user: AccountUser | null) {
  if (!user) {
    stopSync();
    useAccount.setState({ status: "signed-out", user: null, sync: "idle", error: undefined });
    void dropAccountProgress();
    return;
  }
  const previous = useAccount.getState().user;
  useAccount.setState({ status: "signed-in", user });
  if (previous?.id !== user.id || userId !== user.id) {
    retryAttempt = 0;
    void startSync(user.id);
  }
}

let initialized = false;
let subscribed = false;
let authSeq = 0;

async function syncAuthFromStorage() {
  const seq = ++authSeq;
  const token = await getValidAccessToken();
  if (seq !== authSeq) return;
  if (!token) {
    applySession(null);
    return;
  }
  const user = userFromSession(token, getStoredSession());
  if (!user) {
    applySession(null);
    return;
  }
  applySession(user);
}

function ensureAuthSubscription() {
  if (subscribed) return;
  subscribed = true;
  subscribeAuthChange(() => {
    if (!getStoredSession()) {
      authSeq++;
      applySession(null);
      return;
    }
    void syncAuthFromStorage();
  });
}

/**
 * Запускается один раз на вкладку из AccountProvider. Без сохранённой сессии проверяет только /api/auth/methods
 * и сразу переводит статус в «не вошёл» (или «отключено» без БД). При входе вызывается с force: true.
 */
export async function startAccount({ force = false }: { force?: boolean } = {}) {
  if (!force && initialized) return;
  initialized = true;

  if (!force && !hasStoredSession()) {
    try {
      const methods = await fetchAuthMethods();
      if (hasStoredSession()) return;
      if (!methods.enabled) {
        useAccount.setState({ status: "disabled", user: null, sync: "idle", error: undefined });
        return;
      }
    } catch {
      if (hasStoredSession()) return;
    }
    ensureAuthSubscription();
    applySession(null);
    return;
  }

  ensureAuthSubscription();
  try {
    await syncAuthFromStorage();
  } catch (error) {
    useAccount.setState({ status: "signed-out", user: null, sync: "idle", error: describeSyncError(error) });
  }
}

/** Отправить несохранённое прямо сейчас (например, перед выходом). */
export function flushSync() {
  return flush();
}
