import { test, expect, type APIResponse } from "@playwright/test";
import { appendFileSync } from "node:fs";

test.use({
  channel: "chrome",
  baseURL: "https://localhost:8443",
  ignoreHTTPSErrors: true,
});
const api = "/api/v1";
type Seat = { id: number; occupied: boolean; held: boolean };

test(
  "пиковый заказ и последнее место",
  { tag: "@load" },
  async ({ request, page }) => {
    test.skip(
      !process.env.LOAD_SHOW,
      "Только для отдельного сеанса в тестовом Compose",
    );
    test.setTimeout(90000);
    const show = Number(process.env.LOAD_SHOW);
    const clients = Number(process.env.LOAD_CLIENTS ?? 8);
    expect([4, 8, 10]).toContain(clients);
    const count = clients * 3 + 1;
    const times = new Map<string, number[]>();
    async function measure<T>(name: string, run: () => Promise<T>) {
      const start = performance.now();
      const value = await run();
      const samples = times.get(name) ?? [];
      samples.push(performance.now() - start);
      times.set(name, samples);
      return value;
    }
    const read = async () => {
      const res = await measure("GET screening", () =>
        request.get(api + "/screenings/" + show),
      );
      expect(res.status()).toBe(200);
      return (await res.json()).seats as Seat[];
    };
    const seats = await read();
    expect(seats).toHaveLength(32);
    expect(seats.every((s) => !s.occupied && !s.held)).toBe(true);
    const viewers: { Authorization: string }[] = [];
    for (let i = 0; i < clients; i++) {
      const data = {
        email: "peak-" + show + "-" + i + "@example.org",
        password: "load-viewer-test",
      };
      expect(
        (
          await request.post(api + "/auth/register", {
            data: { ...data, consent_pd: true },
          })
        ).status(),
      ).toBe(201);
      const login = await request.post(api + "/auth/login", { data });
      expect(login.status()).toBe(200);
      viewers.push({
        Authorization: "Bearer " + (await login.json()).access_token,
      });
    }
    const hold = (i: number, ids: number[]) =>
      measure("POST holds", () =>
        request.post(api + "/holds", {
          headers: viewers[i],
          data: { screening_id: show, seat_ids: ids },
        }),
      );
    async function order(i: number, res: APIResponse) {
      expect(res.status()).toBe(200);
      const data = {
        screening_id: show,
        checkout_id: (await res.json()).checkout_id,
      };
      const send = () =>
        request.post(api + "/orders", { headers: viewers[i], data });
      const issued = await measure("POST orders", send);
      expect(issued.status()).toBe(201);
      const id = (await issued.json()).id;
      const replay = await measure("POST orders retry", send);
      expect(replay.status()).toBe(200);
      expect((await replay.json()).id).toBe(id);
      return id as number;
    }
    const orders: number[] = [];
    for (let wave = 0; wave < 3; wave++) {
      const path = ["/schedule", "/seats/" + show, "/schedule"][wave];
      const navigation = measure(
        "Page " + (wave === 1 ? "seats" : "schedule"),
        async () => {
          await page.goto(path, { waitUntil: "domcontentloaded" });
          await page
            .locator(wave === 1 ? ".seat-line button" : "tbody tr")
            .first()
            .waitFor({ state: "visible" });
        },
      );
      const [ids] = await Promise.all([
        Promise.all(
          viewers.map(async (_, i) => {
            const chosen = [seats[wave * clients + i].id];
            if (wave === 2)
              for (let j = 3 * clients + i; j < 31; j += clients)
                chosen.push(seats[j].id);
            return order(i, await hold(i, chosen));
          }),
        ),
        navigation,
      ]);
      orders.push(...ids);
    }
    const available = (await read()).filter((s) => !s.occupied && !s.held);
    expect(available.map((s) => s.id)).toEqual([seats[31].id]);
    const race = await Promise.all(
      viewers.map((_, i) => hold(i, [seats[31].id])),
    );
    expect(race.map((r) => r.status()).sort()).toEqual([
      200,
      ...Array(clients - 1).fill(409),
    ]);
    const winner = race.findIndex((r) => r.ok());
    orders.push(await order(winner, race[winner]));
    expect(new Set(orders).size).toBe(count);
    expect((await read()).every((s) => s.occupied && !s.held)).toBe(true);
    const report = [
      "### Пиковый заказ · зрителей " +
        clients +
        ", заказов " +
        count +
        ", билетов 32",
      "",
      "| Операция | Запросы | p95, мс | Максимум, мс | Предел, мс |",
      "|---|---:|---:|---:|---:|",
    ];
    for (const [name, samples] of times) {
      samples.sort((a, b) => a - b);
      const max = samples[samples.length - 1];
      const limit = name.startsWith("Page") ? 3000 : 2000;
      report.push(
        [
          "",
          name,
          samples.length,
          Math.ceil(samples[Math.ceil(samples.length * 0.95) - 1]),
          Math.ceil(max),
          limit,
          "",
        ].join("|"),
      );
      expect.soft(max, name).toBeLessThanOrEqual(limit);
    }
    console.log(report.join("\n"));
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, report.join("\n") + "\n");
  },
);
