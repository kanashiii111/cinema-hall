import { test, expect } from "@playwright/test";
test.use({
  channel: "chrome",
  baseURL: "https://localhost:8443",
  ignoreHTTPSErrors: true,
});
test("интерактивная спецификация API", async ({ page }) => {
  await page.goto("/docs.html");
  const block = page.locator(".opblock").filter({ hasText: "/api/health" });
  await block.locator(".opblock-summary").click();
  await block.getByRole("button", { name: "Try it out" }).click();
  await block.getByRole("button", { name: "Execute", exact: true }).click();
  await expect(block.locator(".live-responses-table")).toContainText(
    /"status"\s*:\s*"ok"/,
  );
});
