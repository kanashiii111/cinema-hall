import { test, expect } from "@playwright/test";

test.use({
  channel: "chrome",
  baseURL: "https://localhost:8443",
  ignoreHTTPSErrors: true,
});

test(
  "создание зала, перенос показа, конфликт, цена и отмена",
  { tag: "@planner" },
  async ({ page, request }) => {
    test.setTimeout(60000);
    const url = "/api/v1/screenings";
    await page.goto("/admin/schedule");
    await page.getByLabel("Электронная почта").fill("editor@example.org");
    await page.locator("input[type=password]").fill("catalog-ci-password");
    const click = (name: string) =>
      page.getByRole("button", { name, exact: true }).click();
    const field = (name: string) => page.getByLabel(name, { exact: true });
    const save = async () => {
      await click("Сохранить");
      await expect(page.getByText("Изменения сохранены.")).toBeVisible();
    };
    await click("Войти");
    await click("Кинотеатры");
    await click("Добавить кинотеатр");
    await field("Название").fill("Центральный");
    await field("Город").fill("Киров");
    await field("Адрес").fill("ул. Мира, 1");
    await save();
    await click("Залы");
    await click("Добавить зал");
    await field("Кинотеатр").selectOption({ label: "Киров · Центральный" });
    await field("Название зала").fill("Синий");
    await field("Мест в ряду 1").fill("6");
    await page.getByRole("checkbox").first().check();
    await save();
    await expect(
      page.locator("article").filter({ hasText: "Синий" }),
    ).toContainText("Мест: 30");
    await click("Сеансы");
    const fill = async () => {
      await click("Добавить сеанс");
      await field("Фильм").selectOption({ label: "Орбита тишины · 108 мин" });
      await field("Кинотеатр").selectOption({ label: "Киров · Центральный" });
      await field("Зал").selectOption({ label: "Синий · 30 мест" });
      await field("Начало (МСК)").fill("2099-02-01T23:15");
      await field("Цена билета, ₽").fill("305,50");
    };
    await fill();
    await save();
    const row = page.locator("article").filter({ hasText: "Синий" });
    const shows = await (await request.get(url)).json();
    const show = shows.find((s: { hall: string }) => s.hall === "Синий");
    expect(show.base_price).toBe("305.50");
    expect(Date.parse(show.ends_at) - Date.parse(show.starts_at)).toBe(
      108 * 60000,
    );
    const item = url + "/" + show.id;
    expect((await (await request.get(item)).json()).seats).toHaveLength(30);
    await fill();
    await click("Сохранить");
    await expect(page.locator("form").getByRole("alert")).toContainText(
      "Зал занят",
    );
    await field("Начало (МСК)").fill("2099-02-02T01:03");
    await save();
    await expect(row).toHaveCount(2);
    await row.first().getByText("Изменить").click();
    await field("Начало (МСК)").fill("2099-02-01T19:00");
    await field("Цена билета, ₽").fill("420");
    await save();
    const changed = await (await request.get(item)).json();
    expect(changed.base_price).toBe("420.00");
    expect(Date.parse(changed.starts_at)).toBe(
      Date.parse("2099-02-01T19:00:00+03:00"),
    );
    await row.first().getByText("Изменить").click();
    await click("Отменить сеанс");
    await click("Подтвердить отмену");
    await expect(page.getByText("Сеанс отменён.")).toBeVisible();
    expect((await request.get(item)).status()).toBe(404);
  },
);
