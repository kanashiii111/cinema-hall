import { expect, test } from "@playwright/test";

test.use({
  channel: "chrome",
  baseURL: "https://localhost",
  ignoreHTTPSErrors: true,
});

test(
  "навигация и ширина страниц управления",
  { tag: "@planner" },
  async ({ page }) => {
    test.setTimeout(90000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/admin");
    await page.getByLabel("Электронная почта").fill("editor@example.org");
    await page.locator("input[type=password]").fill("catalog-ci-password");
    await page.getByRole("button", { name: "Войти", exact: true }).click();
    const menu = page.getByRole("navigation", { name: "Разделы управления" });
    await expect(menu).toBeVisible();
    const links = await menu.getByRole("link").allTextContents();
    expect(links.length).toBeGreaterThanOrEqual(8);
    for (const name of links) {
      await menu.getByRole("link", { name, exact: true }).click();
      await expect(menu.locator('[aria-current="page"]')).toHaveText(name);
      await expect(page.locator("main h1").first()).toBeVisible();
      await expect(page.locator(".loading-stack")).toHaveCount(0);
      await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
      await page.getByRole("button", { name: "Сменить тему" }).click();
      for (const width of [1440, 768, 375, 320]) {
        await page.setViewportSize({ width, height: 850 });
        await expect
          .poll(
            () =>
              page.evaluate(() => {
                const header = document
                  .querySelector("header")!
                  .getBoundingClientRect();
                const main = document
                  .querySelector("main")!
                  .getBoundingClientRect();
                return (
                  header.bottom <= main.top + 1 &&
                  document.documentElement.scrollWidth <= innerWidth
                );
              }),
            { message: `${name}, ширина ${width}` },
          )
          .toBe(true);
      }
    }
    expect(errors).toEqual([]);
  },
);
