"use client";

import { ButtonLink } from "@/components/ui/button";

/** Заглушка прежнего маршрута PKCE-коллбэка: вход и подтверждение теперь идут через форму /login и /auth/yandex. */
export function AuthCallback() {
  return (
    <>
      <h1 className="font-display text-2xl font-semibold">Ссылка устарела</h1>
      <p className="text-muted">Ссылка устарела или вход выполняется через новую форму входа.</p>
      <div>
        <ButtonLink href="/login">Перейти ко входу</ButtonLink>
      </div>
    </>
  );
}
