"use client";

import { useEffect } from "react";
import { startAccount } from "@/lib/account/session";

/** Поднимает сессию аккаунта и синхронизацию прогресса. Если аккаунты на сервере не настроены, ничего не делает. */
export function AccountProvider() {
  useEffect(() => {
    void startAccount();
  }, []);
  return null;
}
