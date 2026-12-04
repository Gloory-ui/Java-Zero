import type { Page, Route } from "@playwright/test";

export const TEST_USER = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "anna@example.com",
  name: "barsik",
  avatar: null,
  createdAt: "2026-09-01T00:00:00.000Z",
  handle: "barsik",
};

export function fakeJwt(sub: string, email = TEST_USER.email): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub, email, exp })}.sig`;
}

export function testSession(user = TEST_USER) {
  return {
    access_token: fakeJwt(user.id, user.email),
    refresh_token: "refresh-token",
    user,
  };
}

export async function installSession(page: Page, user = TEST_USER) {
  const value = JSON.stringify(testSession(user));
  await page.addInitScript((session) => localStorage.setItem("java-zero-auth", session), value);
}

export async function mockAuthMethods(page: Page) {
  await page.route("**/api/auth/methods", (route) =>
    route.fulfill({ json: { enabled: true, email: true, yandex: true, github: false, google: false } }),
  );
}

export async function mockSync(page: Page, user = TEST_USER) {
  await page.route("**/api/sync", (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({
        json: { user, profile: null, stages: [], achievements: [], dailyDone: [] },
      });
    }
    return route.fulfill({ json: { ok: true } });
  });
}

export async function mockSignedInAccount(page: Page, user = TEST_USER) {
  await installSession(page, user);
  await mockAuthMethods(page);
  await mockSync(page, user);
}

export async function fulfillAdminRpc(
  route: Route,
  handlers: Record<string, (args: Record<string, unknown>) => unknown | Promise<unknown>>,
) {
  const request = route.request().postDataJSON() as { fn?: string; args?: Record<string, unknown> };
  const handler = request.fn ? handlers[request.fn] : undefined;
  if (!handler) return route.fulfill({ status: 400, json: { error: "Неизвестная функция." } });
  const data = await handler(request.args ?? {});
  return route.fulfill({ json: { data } });
}
