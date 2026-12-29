import { test, expect } from "@playwright/test";

test.use({
  channel: "chrome",
  baseURL: "https://localhost",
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

test("длинные названия в расписании и на схеме зала", async ({ page }) => {
  const title = "КинематографическаяВечностьНеобычайнойПродолжительности";
  await page.route("**/api/v1/screenings**", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    const labels = {
      title,
      cinema: "Кинотеатр на центральной площади города",
      hall: "Большой зал с панорамным экраном и объёмным звуком",
      age_limit: 12,
    };
    const json = Array.isArray(data)
      ? [{ ...data[0], ...labels }]
      : { ...data, ...labels };
    await route.fulfill({ response, json });
  });
  const checkPage = async (width: number) => {
    await page.setViewportSize({ width, height: 812 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `Горизонтальная прокрутка при ширине ${width}`,
    ).toBeLessThanOrEqual(width);
  };
  await page.goto("/schedule");
  const link = page.getByRole("link", { name: title });
  await expect(link).toBeVisible();
  for (const width of [320, 375, 768, 820, 1024]) {
    await checkPage(width);
    const cell = page.locator(".schedule tbody td").nth(1);
    expect(await cell.evaluate((td) => td.clientWidth)).toBeGreaterThan(120);
    expect(
      await page
        .locator(".schedule td")
        .evaluateAll((cells) =>
          cells.every((td) => td.scrollWidth <= td.clientWidth + 1),
        ),
    ).toBeTruthy();
  }
  await page.getByText("Выбрать места", { exact: true }).click();
  await expect(page.getByLabel("Схема зала")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /Кинематографическая/ }),
  ).toBeVisible();
  for (const width of [320, 375, 768, 1024, 1440]) await checkPage(width);
});
