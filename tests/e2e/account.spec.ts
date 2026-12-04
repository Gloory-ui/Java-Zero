import { expect, test } from "@playwright/test";

test("вход: страница открывается и с подключённой БД, и без неё", async ({ page }) => {
  await page.goto("/login?next=/learn/basics/remainder");
  await expect(page.getByRole("heading", { name: "Вход" })).toBeVisible();
  // Без переменных PostgreSQL — объяснение, с ними — хотя бы один способ входа.
  await expect(
    page.getByText("Аккаунты на этой версии сайта ещё не подключены").or(page.getByLabel("Почта")),
    // Способы входа приходят из собственного API.
  ).toBeVisible({ timeout: 15_000 });
});

test("ссылка входа без кода объясняет, что делать", async ({ page }) => {
  await page.goto("/auth/callback?error=access_denied&error_code=otp_expired");
  await expect(page.getByRole("heading", { name: "Ссылка устарела" })).toBeVisible();
  await expect(page.getByText("Ссылка устарела или вход выполняется через новую форму входа.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Ко входу" })).toHaveAttribute("href", "/login");
});

test("профиль показывает статистику и ранг гостя", async ({ page }) => {
  await page.goto("/profile");
  await expect(page.getByText("Этапов сдано")).toBeVisible();
  await expect(page.getByText("0 из 117")).toBeVisible();
  await expect(page.getByText("БАЙТ-ПАДАВАН").first()).toBeVisible();

  // Характер ментора — в панели «Настройки»
  await page.getByRole("button", { name: "Настройки" }).click();
  const settings = page.getByRole("dialog", { name: "Настройки" });
  const dushny = settings.locator("label").filter({ hasText: "Душный препод" });
  // Тест про сохранение выбора, а не про геометрию: панель на телефоне ещё движется, поэтому кликаем по самой радиокнопке
  await dushny.getByRole("radio").dispatchEvent("click");
  await expect(dushny.getByRole("radio")).toBeChecked();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("java-zero-progress") ?? "{}"));
  expect(saved.state.persona).toBe("dushny");
});
