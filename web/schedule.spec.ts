import { test, expect } from "@playwright/test";

test.use({
  channel: "chrome",
  baseURL: "https://localhost:8443",
  ignoreHTTPSErrors: true,
});

test("расписание, фильтры и схема зала", async ({ page, request }) => {
  const data = await request.get("/api/v1/screenings");
  expect(data.ok()).toBeTruthy();
  const shows = await data.json();
  expect(shows).toHaveLength(2);
  expect(shows[0].base_price).toBe("350.50");
  const date = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Kirov",
  }).format(new Date(shows[0].starts_at));
  await page.goto("/schedule");
  const rows = page.locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await page
    .getByLabel("Кинотеатр", { exact: true })
    .selectOption({ label: "Маяк" });
  await page
    .getByLabel("Зал", { exact: true })
    .selectOption({ label: "Зал 1" });
  await page.getByLabel("Дата", { exact: true }).fill(date);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(/350,5\s*₽/);
  await page.getByLabel("Начало с (МСК)").fill("00:00");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByText("Выбрать места", { exact: true }).click();
  await expect(page.getByLabel("Схема зала")).toBeVisible();
  await expect(page.locator(".seat-line")).toHaveCount(4);
  await expect(page.locator(".seat-line .vip")).toHaveCount(8);
});
