import { test, expect } from "@playwright/test";

test.use({
  channel: "chrome",
  ignoreHTTPSErrors: true,
  baseURL: "https://localhost:8443",
});

test("черновик, публикация, правка и снятие с афиши", async ({
  page,
  request,
}) => {
  const title = "Город над водой";
  const list = async () =>
    (await request.get("/api/v1/movies", { params: { q: title } })).json();
  await page.goto("/admin");
  await page.getByLabel("Электронная почта").fill("editor@example.org");
  await page.locator("input[type=password]").fill("catalog-ci-password");
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Сводка" })).toBeVisible();
  await page.getByRole("link", { name: "Фильмы", exact: true }).click();
  await page.getByRole("button", { name: "Добавить фильм" }).click();
  await page.getByLabel("Название", { exact: true }).fill(title);
  await page.getByLabel("Описание").fill("Путешествие на север");
  await page
    .getByLabel("Жанры через запятую")
    .fill("Драма, Драма, Приключения");
  await page.getByLabel("Длительность, мин").fill("110");
  await page.getByLabel("Рейтинг").fill("8.4");
  await page.getByLabel("Возраст").selectOption("12");
  await page.getByLabel("Постер до").setInputFiles({
    name: "test.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await page
    .getByLabel("Ссылка на трейлер")
    .fill("https://example.org/trailer");
  await page.getByText("Сохранить черновик").click();
  const row = page.locator("article").filter({ hasText: title });
  await expect(row).toContainText("Черновик");
  expect(await list()).toEqual([]);
  await row.getByText("Изменить").click();
  await page.getByText("Опубликовать", { exact: true }).click();
  await expect(row).toContainText("На афише");
  const [movie] = await list();
  expect(movie.genres).toHaveLength(2);
  expect(movie.age_limit).toBe(12);
  expect((await request.get("/media/" + movie.poster_key)).ok()).toBeTruthy();
  await row.getByText("Изменить").click();
  await page.getByLabel("Описание").fill("Новая версия");
  const clip = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    const recorder = new MediaRecorder(canvas.captureStream(10), {
      mimeType: "video/webm",
    });
    const blob = new Promise<Blob>((resolve) => {
      recorder.ondataavailable = (e) => resolve(e.data);
    });
    recorder.start();
    ctx.fillRect(0, 0, 100, 100);
    await new Promise((resolve) => setTimeout(resolve, 350));
    recorder.stop();
    return Array.from(new Uint8Array(await (await blob).arrayBuffer()));
  });
  await page
    .locator("select")
    .filter({ hasText: "Загрузить видео" })
    .selectOption("file");
  await page.locator("input[name=trailer]").setInputFiles({
    name: "clip.webm",
    mimeType: "video/webm",
    buffer: Buffer.from(clip),
  });
  await page.getByText("Сохранить на афише").click();
  await expect(row).toBeVisible();
  expect((await list())[0].description).toBe("Новая версия");
  const video = await request.get((await list())[0].trailer_url);
  expect(await video.body()).toEqual(Buffer.from(clip));
  await row.getByText("Изменить").click();
  await page.getByText("Снять с афиши").click();
  await expect(row).toContainText("Черновик");
  expect((await request.get("/api/v1/movies/" + movie.id)).status()).toBe(404);
  await page.getByRole("link", { name: "Журнал аудита" }).click();
  await page.getByLabel("Действие", { exact: true }).selectOption("update");
  await page.getByRole("button", { name: "Найти" }).click();
  const event = page.locator("tbody tr").filter({ hasText: title }).first();
  await event.getByRole("button").click();
  await expect(page.getByText("Подробности события")).toBeVisible();
  await expect(page.getByText("Черновик", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Пользователи" }).click();
  await page
    .getByPlaceholder("Имя или электронная почта")
    .fill("EDITOR@example.org");
  await page.getByLabel("Роль", { exact: true }).selectOption("admin");
  await page.getByRole("button", { name: "Найти" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.locator("tbody tr").getByRole("button").click();
  await expect(
    page.getByText(/Согласие на обработку данных получено/),
  ).toBeVisible();
});
