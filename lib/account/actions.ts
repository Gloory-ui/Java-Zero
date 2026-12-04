"use client";

import { authFetch, type ClientUser, setStoredSession } from "@/lib/auth/client";
import type { HandleCheck } from "@/lib/profile/actions";
import { HANDLE_RE, isEmailLogin, normalizeHandle, safeNext } from "./handle";
import { flushSync, startAccount } from "./session";

export type OAuthProvider = "github" | "google";

export type AuthMethods = Record<OAuthProvider | "email" | "yandex", boolean> & { enabled: boolean };

let methods: Promise<AuthMethods> | null = null;

/** Какие способы входа включены на сервере: кнопки выключенных провайдеров не показываем. */
export function fetchAuthMethods(): Promise<AuthMethods> {
  methods ??= (async () => {
    const res = await fetch("/api/auth/methods");
    if (!res.ok) throw new Error(`Сервер ответил ${res.status}`);
    const body = (await res.json()) as Partial<AuthMethods>;
    return {
      enabled: Boolean(body.enabled),
      email: Boolean(body.email),
      yandex: Boolean(body.yandex),
      github: Boolean(body.github),
      google: Boolean(body.google),
    };
  })().catch((error) => {
    methods = null;
    throw error;
  });
  return methods;
}

export { safeNext };

export async function signInWithProvider(provider: OAuthProvider, next: string) {
  window.location.assign(`/api/auth/${provider}?next=${encodeURIComponent(safeNext(next))}`);
}

/** Сессия появилась в этой вкладке: подключаем синхронизацию прогресса */
async function activate() {
  await startAccount({ force: true });
}

class AuthRequestError extends Error {
  status: number;
  code?: string;
  email?: string;

  constructor(message: string, status: number, code?: string, email?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.email = email;
  }
}

async function readJson<T>(res: Response): Promise<(T & { error?: string; code?: string; email?: string }) | null> {
  return (await res.json().catch(() => null)) as (T & { error?: string; code?: string; email?: string }) | null;
}

async function postAuth<T>(url: string, body: unknown, fallbackError: string, useAuth = false): Promise<T> {
  const init: RequestInit = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
  const res = useAuth ? await authFetch(url, init) : await fetch(url, init);
  const data = await readJson<T>(res);
  if (!res.ok) {
    throw new AuthRequestError(data?.error ?? fallbackError, res.status, data?.code, data?.email);
  }
  return (data ?? {}) as T;
}

export type HandleAvailability = "ok" | "taken" | "invalid" | "unknown";

/** Свободен ли ник для регистрации. «unknown» — сервер не смог проверить: регистрация всё равно идёт */
export async function checkSignupHandle(raw: string): Promise<HandleAvailability> {
  const handle = normalizeHandle(raw);
  if (!HANDLE_RE.test(handle)) return "invalid";
  try {
    const res = await fetch(`/api/auth/handle?handle=${encodeURIComponent(handle)}`);
    if (!res.ok) return "unknown";
    const body = (await res.json()) as { available?: boolean; reason?: string };
    if (body.reason === "invalid") return "invalid";
    return body.available ? "ok" : "taken";
  } catch {
    return "unknown";
  }
}

/**
 * Регистрация: письмо с кодом на почту. Ник уходит вместе с заявкой.
 * false — почта уже зарегистрирована (сервер вернул 409)
 */
export async function signUp(email: string, password: string, handle: string, _next?: string): Promise<boolean> {
  const res = await fetch("/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: email.trim(), password, handle: normalizeHandle(handle) }),
  });
  if (res.status === 409) return false;
  const data = await readJson<{ ok?: boolean }>(res);
  if (!res.ok) throw new AuthRequestError(data?.error ?? "Не удалось зарегистрироваться.", res.status, data?.code);
  return true;
}

export async function resendSignupCode(email: string, _next?: string) {
  await postAuth("/api/auth/signup", { email: email.trim(), resend: true }, "Не удалось отправить код.");
}

export type SignupResult = { saved: HandleCheck; handle: string | null };

/**
 * Код из письма после регистрации. Сервер создаёт сессию и возвращает итоговый ник
 * (при гонке другой пользователь мог успеть занять выбранный — тогда handleSaved = false).
 */
export async function confirmSignup(email: string, code: string, handle: string): Promise<SignupResult> {
  const nick = normalizeHandle(handle);
  const data = await postAuth<{
    access_token?: string;
    refresh_token?: string;
    user?: ClientUser;
    handle?: string | null;
    handleSaved?: HandleCheck | boolean;
  }>(
    "/api/auth/verify",
    { email: email.trim(), code: code.replace(/\s/g, ""), type: "signup", handle: nick },
    "Код неверный или устарел. Запроси новый.",
  );
  if (!data.access_token || !data.refresh_token) {
    throw new Error("Сервер не вернул данные сессии.");
  }
  setStoredSession({ access_token: data.access_token, refresh_token: data.refresh_token, user: data.user });
  await activate();
  const saved: HandleCheck =
    typeof data.handleSaved === "string"
      ? data.handleSaved === "ok" || data.handleSaved === "taken" || data.handleSaved === "invalid"
        ? data.handleSaved
        : "error"
      : data.handleSaved
        ? "ok"
        : "taken";
  return {
    saved,
    handle: data.handle ?? null,
  };
}

/** Вход паролем по почте или нику. При неподтверждённой почте сервер возвращает 403 с code = "email_not_confirmed" */
export async function signInWithPassword(login: string, password: string) {
  const payload = isEmailLogin(login) ? { login: login.trim(), password } : { handle: login, password };
  const data = await postAuth<{
    access_token?: string;
    refresh_token?: string;
    user?: ClientUser;
  }>("/api/auth/login", payload, "Не удалось войти.");
  if (!data.access_token || !data.refresh_token) {
    throw new Error("Сервер не вернул данные сессии.");
  }
  setStoredSession({ access_token: data.access_token, refresh_token: data.refresh_token, user: data.user });
  await activate();
}

/** «Забыл пароль»: код на почту */
export async function requestPasswordReset(email: string) {
  await postAuth("/api/auth/reset", { email: email.trim() }, "Не удалось отправить код.");
}

/** Код восстановления: после него студент получает сессию и задаёт новый пароль */
export async function confirmPasswordReset(email: string, code: string) {
  const data = await postAuth<{
    access_token?: string;
    refresh_token?: string;
    user?: ClientUser;
  }>(
    "/api/auth/reset",
    { email: email.trim(), code: code.replace(/\s/g, "") },
    "Код неверный или устарел. Запроси новый.",
  );
  if (!data.access_token || !data.refresh_token) {
    throw new Error("Сервер не вернул данные сессии.");
  }
  setStoredSession({ access_token: data.access_token, refresh_token: data.refresh_token, user: data.user });
}

export async function setNewPassword(password: string) {
  await postAuth("/api/auth/reset", { password }, "Не удалось сохранить пароль.", true);
  await activate();
}

/** Выход: сначала досылаем несохранённый прогресс. Локальный прогресс остаётся в браузере. */
export async function signOut() {
  await flushSync();
  setStoredSession(null);
}
