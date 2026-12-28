import { test, expect, type APIRequestContext } from "@playwright/test";

test.use({
  channel: "chrome",
  baseURL: "https://localhost",
  ignoreHTTPSErrors: true,
});
const api = "/api/v1";
test(
  "конфликт при выборе нескольких мест и гонка отмены с заказом",
  { tag: "@tickets" },
  async ({ request, page }) => {
    const headers = await viewer(request, "conflict@example.org");
    const show = (await (await request.get(api + "/screenings")).json())[1].id;
    const seats = await getSeats(request, show);
    const hold = async (id: number) => {
      const response = await request.post(api + "/holds", {
        headers,
        data: { screening_id: show, seat_ids: [id] },
      });
      expect(response.status()).toBe(200);
      return {
        screening_id: show,
        checkout_id: (await response.json()).checkout_id,
      };
    };
    await page.goto("/seats/" + show);
    for (const number of [6, 7])
      await page
        .getByRole("button", { name: "Ряд 1, место " + number, exact: true })
        .click();
    const data = await hold(seats[5].id);
    await expect(page.getByText("Оставить доступные места")).toBeVisible({
      timeout: 10000,
    });
    const proceed = page.getByText("Войти для оформления");
    await expect(proceed).toBeDisabled();
    await page.getByText("Оставить доступные места").click();
    await expect(proceed).toBeEnabled();
    await expect(page.getByText(/Итого 420/)).toBeVisible();
    const [release, order] = await Promise.all([
      request.delete(api + "/holds", { headers, data }),
      request.post(api + "/orders", { headers, data }),
    ]);
    expect(release.status()).toBe(order.status() === 201 ? 409 : 204);
    expect([201, 409]).toContain(order.status());
    const after = await getSeats(request, show);
    expect(after[5].held).toBe(false);
    expect(after[5].occupied).toBe(order.status() === 201);
    expect(after[6].occupied).toBe(false);
  },
);
async function viewer(request: APIRequestContext, email: string) {
  const data = { email, password: "viewer-password" };
  expect(
    (
      await request.post(api + "/auth/register", {
        data: { ...data, consent_pd: true },
      })
    ).status(),
  ).toBe(201);
  const login = await request.post(api + "/auth/login", { data });
  expect(login.ok()).toBeTruthy();
  return { Authorization: "Bearer " + (await login.json()).access_token };
}
type Seat = { id: number; held: boolean; occupied: boolean };
async function getSeats(
  request: APIRequestContext,
  show: number,
): Promise<Seat[]> {
  const response = await request.get(api + "/screenings/" + show);
  expect(response.ok()).toBeTruthy();
  return (await response.json()).seats;
}
test(
  "одна бронь, один заказ и один проход",
  { tag: "@tickets" },
  async ({ request }) => {
    const a = await viewer(request, "boris@example.org"),
      b = await viewer(request, "anna@example.org");
    const show = (await (await request.get(api + "/screenings")).json())[0].id;
    const [first, second, third] = await getSeats(request, show);
    const hold = (headers: typeof a, ids: number[]) =>
      request.post(api + "/holds", {
        headers,
        data: { screening_id: show, seat_ids: ids },
      });
    expect((await hold(a, [first.id, first.id])).status()).toBe(422);
    expect((await hold(a, [first.id, 999999])).status()).toBe(409);
    const results = await Promise.all([
      hold(a, [first.id, second.id]),
      hold(b, [first.id, third.id]),
    ]);
    expect(results.map((r) => r.status()).sort()).toEqual([200, 409]);
    const i = results.findIndex((r) => r.ok());
    const owner = i === 0 ? a : b,
      other = i === 0 ? b : a;
    const reservation = await results[i].json();
    const seats = await getSeats(request, show);
    expect(seats.filter((s) => s.held)).toHaveLength(2);
    expect(
      seats.find((s) => s.id === (i === 0 ? third.id : second.id))?.held,
    ).toBe(false);
    const data = { screening_id: show, checkout_id: reservation.checkout_id };
    const order = (headers: typeof a) =>
      request.post(api + "/orders", { headers, data });
    expect((await order(other)).status()).toBe(409);
    const orders = await Promise.all([order(owner), order(owner)]);
    expect(orders.map((r) => r.status()).sort()).toEqual([200, 201]);
    expect((await orders[0].json()).id).toBe((await orders[1].json()).id);
    expect(
      (await request.delete(api + "/holds", { headers: owner, data })).status(),
    ).toBe(409);
    expect(
      await (await request.get(api + "/orders", { headers: other })).json(),
    ).toHaveLength(0);
    const mine = await (
      await request.get(api + "/orders", { headers: owner })
    ).json();
    expect(mine).toHaveLength(1);
    expect(mine[0].tickets).toHaveLength(2);
    expect(mine[0].total).toBe("701.00");
    expect((await hold(other, [first.id])).status()).toBe(409);
    const check = (headers: typeof a) =>
      request.post(api + "/admin/orders/check-in", {
        headers,
        data: { qr_token: mine[0].qr_token },
      });
    expect((await check(owner)).status()).toBe(403);
    const admin = await request.post(api + "/auth/login", {
      data: { email: "editor@example.org", password: "catalog-ci-password" },
    });
    const headers = {
      Authorization: "Bearer " + (await admin.json()).access_token,
    };
    const scans = await Promise.all([check(headers), check(headers)]);
    expect(scans.map((r) => r.status()).sort()).toEqual([200, 409]);
    const free = i === 0 ? third.id : second.id;
    const tmp = await hold(other, [free]);
    expect(tmp.ok()).toBeTruthy();
    const key = (await tmp.json()).checkout_id;
    expect(
      (
        await request.delete(api + "/holds", {
          headers: other,
          data: { screening_id: show, checkout_id: key },
        })
      ).status(),
    ).toBe(204);
    expect(
      (await getSeats(request, show)).find((s) => s.id === free)?.held,
    ).toBe(false);
  },
);

test(
  "гость выбирает места, получает QR и проходит один раз",
  { tag: "@tickets" },
  async ({ page, request, browser }) => {
    test.setTimeout(60000);
    const show = (await (await request.get(api + "/screenings")).json())[1].id;
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/seats/" + show);
    for (const n of [1, 2])
      await page
        .getByRole("button", { name: "Ряд 1, место " + n, exact: true })
        .click();
    await page.getByText("Войти для оформления").click();
    const form = page.locator("form").filter({ hasText: "Регистрация" });
    await form.getByLabel("Электронная почта").fill("ticket@example.org");
    await form.locator("input[type=password]").fill("ticket-password");
    await form.getByRole("checkbox").check();
    await form.getByText("Зарегистрироваться").click();
    await page.getByText("Перейти к оформлению").click();
    await expect(page.getByText(/Итого 840/)).toBeVisible();
    await expect(page.getByText("Заказать", { exact: true })).toBeVisible();
    expect((await getSeats(request, show)).filter((s) => s.held)).toHaveLength(
      2,
    );
    await page.reload();
    await page.getByText("Заказать", { exact: true }).click();
    await expect(page.getByText("Заказ оформлен")).toBeVisible();
    await page.goto("/tickets");
    await expect(page.locator(".pass svg")).toBeVisible();
    await page.getByRole("link", { name: "Профиль", exact: true }).click();
    await page.getByLabel("Скрывать QR до нажатия").check();
    await page.getByLabel(/Открывать «Мои билеты»/).check();
    const saved = page.waitForResponse(
      (r) => r.url().endsWith("/auth/me") && r.request().method() === "PATCH",
    );
    await page.getByRole("button", { name: "Сохранить", exact: true }).click();
    expect((await saved).ok()).toBeTruthy();
    await page.goto("/tickets");
    await expect(
      page.getByRole("button", { name: "Действующие" }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.getByText("Обменять", { exact: true }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByRole("button", { name: "Ряд 1, место 3", exact: true })
      .click();
    expect((await getSeats(request, show)).filter((s) => s.held)).toHaveLength(
      0,
    );
    await dialog.getByText("Подтвердить обмен").click();
    await expect(page.getByText("Обменён", { exact: true })).toBeVisible();
    await expect(page.locator(".pass svg")).toHaveCount(0);
    await page.getByText("Показать QR").click();
    const image = await page.locator(".pass svg").screenshot();
    const admin = await browser.newPage({ ignoreHTTPSErrors: true });
    await admin.goto("https://localhost/admin/scan");
    await admin.getByLabel("Электронная почта").fill("editor@example.org");
    await admin.locator("input[type=password]").fill("catalog-ci-password");
    await admin.getByRole("button", { name: "Войти", exact: true }).click();
    const scan = () =>
      admin.locator("input[type=file]").setInputFiles({
        name: "ticket.png",
        mimeType: "image/png",
        buffer: image,
      });
    await scan();
    await expect(admin.getByText("Проход разрешён")).toBeVisible();
    await scan();
    await expect(admin.getByText("Проход уже отмечен.")).toBeVisible();
    const screening = await (
      await request.get(api + "/screenings/" + show)
    ).json();
    const date = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Kirov",
    }).format(new Date(screening.starts_at));
    await admin.getByRole("link", { name: "Аналитика" }).click();
    await admin.getByLabel("Сеансы с").fill(date);
    await admin.getByLabel("По включительно").fill(date);
    await admin
      .locator(".report-filters select")
      .last()
      .selectOption(String(show));
    await admin.getByRole("button", { name: "Сеансы", exact: true }).click();
    const report = admin.locator(".report-table tbody tr");
    await expect(report).toHaveCount(1);
    await expect(report.locator("td").nth(2)).toHaveText("2");
    await admin.close();
    await page.reload();
    await page.getByRole("button", { name: "История", exact: true }).click();
    await expect(page.getByText("Использован", { exact: true })).toHaveCount(2);
  },
);
