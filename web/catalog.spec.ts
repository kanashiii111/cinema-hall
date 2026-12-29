import { expect, test } from "@playwright/test";

test.use({
  channel: "chrome",
  ignoreHTTPSErrors: true,
  baseURL: "https://localhost:8443",
});

test("афиша и цены опубликованных сеансов", async ({ page, request }) => {
  const response = await request.get("/api/v1/movies", {
    params: { q: "Орбита", genre: "Фантастика" },
  });
  expect(response.ok()).toBeTruthy();
  const [movie] = await response.json();
  expect(
    movie.screenings.map((s: { base_price: string }) => s.base_price),
  ).toEqual(["350.50", "420.00"]);
  const show = movie.screenings[0];
  const date = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Kirov",
  }).format(new Date(show.starts_at));
  const filtered = await request.get("/api/v1/movies", {
    params: { cinema: show.cinema_id, date },
  });
  expect((await filtered.json())[0].screenings).toHaveLength(1);
  await page.goto("/");
  const title = page.getByRole("heading", { name: "Орбита тишины" });
  await expect(title).toBeVisible();
  await expect(page.getByText("Черновик")).toHaveCount(0);
  await page.getByPlaceholder("Название фильма").fill("маяк");
  await expect(title).toHaveCount(0);
  await page.getByText("Сбросить фильтры").click();
  await expect(page.getByText(/350,5\s*₽/)).toBeVisible();
  await title.click();
  await expect(page.getByText("Ближайшие сеансы")).toBeVisible();
  await expect(page.getByText(/420\s*₽/)).toBeVisible();
});
