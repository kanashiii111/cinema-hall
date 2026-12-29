import { expect, test } from "@playwright/test";

test.use({
  channel: "chrome",
  ignoreHTTPSErrors: true,
  baseURL: "https://localhost",
});

test("регистрация, профиль, смена пароля и выход", async ({ page }) => {
  const checkHeader = async () => {
    const header = page.getByRole("banner");
    await expect(header).toBeVisible();
    await expect(page.getByRole("main")).toBeVisible();
    const [top, content] = await Promise.all([
      header.boundingBox(),
      page.getByRole("main").boundingBox(),
    ]);
    expect(top!.y + top!.height).toBeLessThanOrEqual(content!.y + 1);
  };
  await page.goto("/login");
  const register = page.locator("form").filter({ hasText: "Регистрация" });
  await register.getByLabel("Электронная почта").fill("browser@example.org");
  await register.locator("input[type=password]").fill("browser-password");
  await register.getByRole("checkbox").check();
  await register.getByRole("button", { name: "Зарегистрироваться" }).click();
  await expect(page).toHaveURL(/\/account$/);
  await page.getByLabel("Имя", { exact: true }).fill("Анна");
  await checkHeader();
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText("Готово", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Имя", { exact: true })).toHaveValue("Анна");
  await checkHeader();
  await page.setViewportSize({ width: 375, height: 812 });
  await checkHeader();
  await page
    .getByLabel("Текущий пароль", { exact: true })
    .fill("browser-password");
  await page
    .getByLabel("Новый пароль", { exact: true })
    .fill("updated-password");
  await page
    .getByLabel("Повторите пароль", { exact: true })
    .fill("updated-password");
  await page.getByRole("button", { name: "Сменить пароль" }).click();
  await expect(page.getByText("Пароль изменён. Войдите снова.")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
  const login = page.locator("form").filter({ hasText: "Вход" });
  await login.getByLabel("Электронная почта").fill("browser@example.org");
  await login.locator("input[type=password]").fill("updated-password");
  await login.getByRole("button", { name: "Войти", exact: true }).click();
  await page.getByRole("button", { name: "Выйти" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.reload();
  await expect(register).toBeVisible();
});
