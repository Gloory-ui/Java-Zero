"use client";

import { useEffect } from "react";
import { create } from "zustand";
import { useAccount } from "@/lib/account/store";
import { authFetch, authHeaders } from "@/lib/auth/client";

/** Ошибка админского запроса с текстом для человека */
export class AdminError extends Error {}

/** Вызов функции базы от имени вошедшего админа. Права проверяет сервер и сама функция (public.is_admin()) */
export async function adminRpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await authFetch("/api/admin/rpc", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fn, args }),
    });
  } catch {
    throw new AdminError("Нет связи с сервером.");
  }
  const body = (await res.json().catch(() => null)) as { data?: T; error?: string; code?: string } | null;
  if (!res.ok) {
    if (res.status === 403 || body?.code === "42501") throw new AdminError("Нет прав администратора.");
    const message = body?.error || `Запрос не выполнен (код ${res.status}).`;
    throw new AdminError(body?.code ? `${message} (${body.code})` : message);
  }
  return (body?.data ?? null) as T;
}

/** Заголовок Authorization для админских API-маршрутов (их проверяет requireAdmin) */
export function adminAuthHeader(): Promise<Record<string, string>> {
  return authHeaders();
}

type AdminState = {
  /** Для какого аккаунта проверено: при смене входа проверка повторяется */
  userId: string | null;
  status: "unknown" | "checking" | "admin" | "not-admin" | "error";
};

const useAdminStore = create<AdminState>(() => ({ userId: null, status: "unknown" }));

/**
 * Права админа текущего аккаунта. Это только подсказка интерфейсу: все данные админки отдают функции
 * базы и маршруты, которые проверяют права сами
 */
export function useAdminStatus(): AdminState["status"] | "signed-out" | "loading" | "disabled" {
  const account = useAccount((s) => s.status);
  const userId = useAccount((s) => s.user?.id ?? null);
  const { userId: checkedFor, status } = useAdminStore();

  useEffect(() => {
    if (account === "signed-out") {
      if (useAdminStore.getState().userId !== null) useAdminStore.setState({ userId: null, status: "unknown" });
      return;
    }
    if (account !== "signed-in" || !userId || useAdminStore.getState().userId === userId) return;
    useAdminStore.setState({ userId, status: "checking" });
    adminRpc<boolean>("is_admin")
      .then((isAdmin) => useAdminStore.setState({ userId, status: isAdmin ? "admin" : "not-admin" }))
      .catch(() => useAdminStore.setState({ userId, status: "error" }));
  }, [account, userId]);

  if (account === "disabled") return "disabled";
  if (account === "loading") return "loading";
  if (account === "signed-out" || !userId) return "signed-out";
  return checkedFor === userId ? status : "checking";
}
