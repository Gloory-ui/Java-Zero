"use client";

export const AUTH_STORAGE_KEY = "java-zero-auth";

export type ClientUser = {
  id: string;
  email: string | null;
  name: string | null;
  avatar: string | null;
  createdAt: string | null;
  handle?: string | null;
};

export type ClientSession = {
  access_token: string;
  refresh_token: string;
  user?: ClientUser;
};

const listeners = new Set<(session: ClientSession | null) => void>();
let refreshInFlight: Promise<ClientSession | null> | null = null;
let storageBound = false;

function notify(session: ClientSession | null) {
  for (const listener of listeners) listener(session);
}

function bindStorage() {
  if (storageBound || typeof window === "undefined") return;
  storageBound = true;
  window.addEventListener("storage", (event) => {
    if (event.key === AUTH_STORAGE_KEY) notify(getStoredSession());
  });
}

/** Прочитать сохранённую сессию из localStorage. */
export function getStoredSession(): ClientSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ClientSession> | null;
    if (!parsed || typeof parsed.access_token !== "string" || typeof parsed.refresh_token !== "string") return null;
    return {
      access_token: parsed.access_token,
      refresh_token: parsed.refresh_token,
      ...(parsed.user ? { user: parsed.user } : {}),
    };
  } catch {
    return null;
  }
}

/** Сохранить сессию в localStorage (или очистить, передав null) и уведомить подписчиков. */
export function setStoredSession(session: ClientSession | null): void {
  if (typeof window === "undefined") return;
  try {
    if (session) localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
    else localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {}
  notify(session);
}

/** Есть ли в браузере сохранённая сессия. */
export function hasStoredSession(): boolean {
  try {
    return typeof window !== "undefined" && localStorage.getItem(AUTH_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

/** Разобрать payload JWT без проверки подписи (только для чтения exp/sub/email в браузере). */
export function parseJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const json = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(json) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function isTokenFresh(token: string, marginSec = 60): boolean {
  const payload = parseJwtPayload(token);
  const exp = typeof payload?.exp === "number" ? payload.exp : 0;
  return exp * 1000 - Date.now() > marginSec * 1000;
}

/** Обновить пару токенов через /api/auth/refresh (параллельные вызовы объединяются в один запрос). */
export function refreshAccessToken(): Promise<ClientSession | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const current = getStoredSession();
    if (!current?.refresh_token) return null;
    try {
      const res = await fetch("/api/auth/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: current.refresh_token }),
      });
      if (res.status === 401 || res.status === 400) {
        setStoredSession(null);
        return null;
      }
      if (!res.ok) return null;
      const body = (await res.json().catch(() => null)) as Partial<ClientSession> | null;
      if (!body?.access_token || !body?.refresh_token) return null;
      const next: ClientSession = {
        access_token: body.access_token,
        refresh_token: body.refresh_token,
        user: body.user ?? current.user,
      };
      setStoredSession(next);
      return next;
    } catch {
      return null;
    }
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

/** Вернуть актуальный Access-токен; при истечении срока обновляет его через Refresh-токен. */
export async function getValidAccessToken(): Promise<string | null> {
  const session = getStoredSession();
  if (!session) return null;
  if (isTokenFresh(session.access_token)) return session.access_token;
  const refreshed = await refreshAccessToken();
  return refreshed?.access_token ?? null;
}

/** Заголовок Authorization для авторизованных запросов. */
export async function authHeaders(): Promise<Record<string, string>> {
  const token = await getValidAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** fetch с автоматическим Bearer-токеном и одной повторной попыткой при 401 после обновления токена. */
export async function authFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const token = await getValidAccessToken();
  const makeHeaders = (bearer: string | null) => {
    const headers = new Headers(init.headers);
    if (bearer) headers.set("Authorization", `Bearer ${bearer}`);
    return headers;
  };
  const first = await fetch(input, { ...init, headers: makeHeaders(token) });
  if (first.status !== 401 || !getStoredSession()?.refresh_token) return first;
  const refreshed = await refreshAccessToken();
  if (!refreshed?.access_token) return first;
  return fetch(input, { ...init, headers: makeHeaders(refreshed.access_token) });
}

/** Подписаться на изменения сессии (в текущей вкладке и через storage в других вкладках). */
export function subscribeAuthChange(cb: (session: ClientSession | null) => void): () => void {
  bindStorage();
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
