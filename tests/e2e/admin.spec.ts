import { expect, type Page, test } from "@playwright/test";
import { fulfillAdminRpc, mockSignedInAccount, TEST_USER } from "./helpers/auth";

// Админские API подменяются на уровне HTTP: тест не требует настоящей БД и не меняет облачные данные.
const ADMIN = { ...TEST_USER, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", email: "boss@example.com", name: "boss" };

async function signIn(page: Page, { admin }: { admin: boolean }) {
  await mockSignedInAccount(page, ADMIN);
  await page.route("**/api/admin/rpc", (route) => fulfillAdminRpc(route, { is_admin: () => admin }));
}

async function waitForAdmin(page: Page) {
  const disabled = page.getByText("Аккаунты на сайте не настроены");
  const ready = page.getByRole("navigation", { name: "Разделы админки" }).or(page.getByText("Нет доступа"));
  await expect(disabled.or(ready).first()).toBeVisible({ timeout: 15_000 });
  expect(await disabled.isVisible()).toBe(false);
}

const ROWS = [
  {
    user_id: "11111111-1111-4111-8111-111111111111",
    handle: "honest",
    display_name: "Честный",
    created_at: "2026-09-20T10:00:00Z",
    xp: 1250,
    raw_xp: 1250,
    stages_passed: 18,
    unknown_rows: 0,
    burst: 4,
    last_active: "2026-10-01T09:00:00Z",
    banned: false,
    ban_reason: "",
  },
  {
    user_id: "22222222-2222-4222-8222-222222222222",
    handle: "cheater",
    display_name: null,
    created_at: "2026-09-30T10:00:00Z",
    xp: 70,
    raw_xp: 4650,
    stages_passed: 3,
    unknown_rows: 3,
    burst: 40,
    last_active: "2026-10-01T09:30:00Z",
    banned: false,
    ban_reason: "",
  },
];

test("/admin ведёт в первый раздел", async ({ page }) => {
  await page.goto("/admin");
  await expect.poll(() => new URL(page.url()).pathname).toBe("/admin/overview");
});

test("админка без входа просит войти", async ({ page }) => {
  await page.goto("/admin/leaderboard");
  await expect(
    page.getByText("Админка — только после входа").or(page.getByText("Аккаунты на сайте не настроены")),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("navigation", { name: "Разделы админки" })).toHaveCount(0);
});

test("не админ видит «Нет доступа» и не получает вкладок", async ({ page }) => {
  await signIn(page, { admin: false });
  await page.goto("/admin/leaderboard");
  await waitForAdmin(page);
  await expect(page.getByRole("heading", { name: "Нет доступа" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Разделы админки" })).toHaveCount(0);
});

test("лидерборд: признаки накрутки и снятие с рейтинга с причиной", async ({ page }) => {
  await signIn(page, { admin: true });
  let rows = ROWS;
  let banBody: Record<string, unknown> = {};
  await page.route("**/api/admin/rpc", (route) =>
    fulfillAdminRpc(route, {
      is_admin: () => true,
      admin_leaderboard: () => rows,
      admin_set_leaderboard_ban: (args) => {
        banBody = args;
        rows = ROWS.map((r) => (r.handle === "cheater" ? { ...r, banned: true, ban_reason: "накрутка" } : r));
        return null;
      },
    }),
  );

  await page.goto("/admin/leaderboard");
  await waitForAdmin(page);
  const cheater = page.getByRole("listitem").filter({ hasText: "@cheater" });
  await expect(cheater.getByText("+4580 XP не засчитано")).toBeVisible();
  await expect(cheater.getByText("3 чужих строк")).toBeVisible();
  await expect(cheater.getByText("40 этапов за час")).toBeVisible();
  await expect(
    page
      .getByRole("listitem")
      .filter({ hasText: "@honest" })
      .getByText(/не засчитано/),
  ).toHaveCount(0);

  await cheater.getByRole("button", { name: "Снять с рейтинга" }).click();
  await cheater.getByLabel("Причина (видна только админам)").fill("накрутка");
  await cheater.getByRole("button", { name: "Снять", exact: true }).click();
  await expect(cheater.getByText("Снят: накрутка")).toBeVisible();
  expect(banBody).toEqual({ p_user: ROWS[1].user_id, p_banned: true, p_reason: "накрутка" });
  await expect(cheater.getByRole("button", { name: "Вернуть в рейтинг" })).toBeVisible();
});

test("квесты: правка названия этапа уходит на сервер, отметка «изменено» появляется", async ({ page }) => {
  await signIn(page, { admin: true });
  const content = {
    quests: [
      {
        id: "basics",
        num: "01",
        track: "course",
        title: "Фундамент",
        subtitle: "Первая программа",
        stages: [
          {
            id: "memory-boxes",
            badge: "ЭТАП 02 / 08",
            title: "Коробки памяти",
            theory: "## Переменные\nТекст теории.",
            pitfalls: "Ошибки.",
            hints: "Первая\nВторая",
            "quiz.question": "Что такое int?",
            "quiz.hint": "Целое",
          },
        ],
      },
    ],
    overrides: [],
  };
  let saved: Record<string, unknown> = {};
  await page.route("**/api/admin/content", async (route) => {
    if (route.request().method() === "POST") {
      saved = route.request().postDataJSON();
      await route.fulfill({ json: { ok: true } });
    } else {
      await route.fulfill({ json: content });
    }
  });

  await page.goto("/admin/quests");
  await waitForAdmin(page);
  await page.getByRole("button", { name: "Коробки памяти" }).click();
  const title = page.getByLabel("Название этапа");
  await expect(title).toHaveValue("Коробки памяти");
  await title.fill("Коробки памяти: int и double");
  await page.getByRole("button", { name: "Сохранить" }).first().click();
  await expect(page.getByText("Сохранено, на сайте — при следующем открытии")).toBeVisible();
  expect(saved).toEqual({
    quest_id: "basics",
    stage_id: "memory-boxes",
    field: "title",
    value: "Коробки памяти: int и double",
  });
  await expect(page.getByText("изменено")).toBeVisible();
});
