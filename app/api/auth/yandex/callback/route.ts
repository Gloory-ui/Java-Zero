import { type NextRequest, NextResponse } from "next/server";
import { safeNext } from "@/lib/account/handle";
import {
  siteOrigin,
  YANDEX_INFO,
  YANDEX_STATE_COOKIE,
  YANDEX_TOKEN,
  type YandexInfo,
  yandexProfile,
} from "@/lib/account/yandex";
import { isAuthEnabled, signTokenPair } from "@/lib/auth/jwt";
import { upsertYandexUser } from "@/lib/auth/users";

// Возврат с Яндекса: обмен кода на токен и профиль Яндекса, создание/поиск аккаунта в PostgreSQL и выдача JWT.
// Токены передаются во фрагменте (#…), чтобы не попадали на сервер и в логи.
export async function GET(request: NextRequest) {
  const origin = siteOrigin(request);
  const finish = (fragment: URLSearchParams) => {
    const response = NextResponse.redirect(`${origin}/auth/yandex#${fragment}`);
    response.headers.set("Cache-Control", "no-store");
    response.cookies.set(YANDEX_STATE_COOKIE, "", { path: "/api/auth/yandex", maxAge: 0 });
    return response;
  };
  const fail = (message: string) => finish(new URLSearchParams({ error: message }));

  const params = request.nextUrl.searchParams;
  if (params.get("error")) {
    return fail(params.get("error") === "access_denied" ? "Вход через Яндекс отменён." : "Яндекс не разрешил вход.");
  }

  let saved: { state?: string; next?: string } = {};
  try {
    saved = JSON.parse(request.cookies.get(YANDEX_STATE_COOKIE)?.value ?? "{}");
  } catch {}
  const code = params.get("code");
  if (!code || !saved.state || params.get("state") !== saved.state) {
    return fail("Вход устарел или начат в другом браузере. Начни вход через Яндекс заново.");
  }

  const clientId = process.env.YANDEX_CLIENT_ID || process.env.NEXT_PUBLIC_YANDEX_CLIENT_ID;
  const secret = process.env.YANDEX_CLIENT_SECRET;
  if (!clientId || !secret || !isAuthEnabled()) {
    return fail("Вход через Яндекс пока не настроен.");
  }

  let token: { access_token?: string } = {};
  let tokenOk = false;
  try {
    const tokenResponse = await fetch(YANDEX_TOKEN, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: clientId, client_secret: secret }),
    });
    tokenOk = tokenResponse.ok;
    token = (await tokenResponse.json().catch(() => ({}))) as { access_token?: string };
  } catch {
    return fail("Яндекс не подтвердил вход. Попробуй ещё раз.");
  }
  if (!tokenOk || !token.access_token) return fail("Яндекс не подтвердил вход. Попробуй ещё раз.");

  let info: YandexInfo | null = null;
  try {
    const infoResponse = await fetch(YANDEX_INFO, { headers: { Authorization: `OAuth ${token.access_token}` } });
    if (infoResponse.ok) info = (await infoResponse.json()) as YandexInfo;
  } catch {
    return fail("Не удалось получить данные профиля Яндекса. Попробуй ещё раз.");
  }

  const profile = info ? yandexProfile(info) : null;
  if (!profile) return fail("В аккаунте Яндекса нет почты, а без неё войти нельзя.");

  try {
    const user = await upsertYandexUser(profile);
    const tokens = await signTokenPair({ id: user.id, email: user.email });
    return finish(
      new URLSearchParams({
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
        next: safeNext(saved.next),
      }),
    );
  } catch {
    return fail("Не удалось войти. Попробуй позже.");
  }
}
