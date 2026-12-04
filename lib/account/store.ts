"use client";

import { create } from "zustand";

export type AccountUser = {
  id: string;
  email: string | null;
  name: string | null;
  avatar: string | null;
  /** Когда создан аккаунт: «С сентября 2026» в профиле */
  createdAt: string | null;
};

export type AccountState = {
  /** disabled — база данных на сервере не настроена, сайт работает только с локальным прогрессом */
  status: "disabled" | "loading" | "signed-out" | "signed-in";
  user: AccountUser | null;
  sync: "idle" | "syncing" | "synced" | "error";
  syncedAt?: number;
  error?: string;
};

export const useAccount = create<AccountState>(() => ({
  status: "loading",
  user: null,
  sync: "idle",
}));
