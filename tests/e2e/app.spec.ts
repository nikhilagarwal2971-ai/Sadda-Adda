import { expect, test, type Page } from "@playwright/test";

const email = `e2e-${Date.now()}@example.test`;
const password = "E2e-password-123";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/$/);
}

test.describe.serial("core flows", () => {
  test("redirects anonymous users to login", async ({ page }) => {
    await page.goto("/transactions");
    await expect(page).toHaveURL(/\/login/);
  });

  test("register shows the empty dashboard", async ({ page }) => {
    await page.goto("/register");
    await page.getByLabel("Full name").fill("E2E Tester");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: /create account/i }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByText(/set up your first account/i).first()).toBeVisible();
  });

  test("add account, post expense, balance updates", async ({ page }) => {
    await login(page);
    await page.goto("/accounts?new=1");
    await page.getByLabel("Account name").fill("E2E Savings");
    await page.getByLabel("Opening balance").fill("100000");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("E2E Savings").first()).toBeVisible();
    await expect(page.getByText("₹1,00,000.00").first()).toBeVisible();

    await page.goto("/transactions");
    await page.getByRole("button", { name: "Add transaction" }).first().click();
    await page.locator("#tx-account").selectOption({ label: "E2E Savings" });
    await page.locator("#tx-amount").fill("1234.50");
    await expect(page.locator("#tx-amount")).toHaveValue("1234.50");
    await page.locator("#tx-desc").fill("E2E groceries");
    await page.locator("#tx-cat").selectOption({ label: "Groceries" });
    await page.getByRole("button", { name: "Review & post" }).click();
    await page.getByRole("button", { name: "Post transaction" }).click();
    await expect(page.getByText("E2E groceries").first()).toBeVisible();

    await page.goto("/accounts");
    await expect(page.getByText("₹98,765.50").first()).toBeVisible();
  });

  test("filters transactions by search", async ({ page }) => {
    await login(page);
    await page.goto("/transactions?q=nomatchxyz");
    await expect(page.locator("main").getByText("E2E groceries")).toHaveCount(0);
    await page.goto("/transactions?q=groceries");
    await expect(page.locator("main").getByText("E2E groceries").first()).toBeVisible();
  });

  test("every page renders without error", async ({ page }) => {
    await login(page);
    for (const path of ["/", "/transactions", "/accounts", "/cards", "/budgets", "/investments", "/loans", "/net-worth", "/goals", "/recurring", "/reports", "/documents", "/settings"]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(200);
      await expect(page.getByRole("heading", { level: 1 }).first(), path).toBeVisible();
      await expect(page.getByText(/something went wrong/i), path).toHaveCount(0);
    }
  });

  test("downloads a CSV report", async ({ page }) => {
    await login(page);
    const res = await page.request.get("/api/reports/income-expense?format=csv");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("text/csv");
    expect(await res.text()).toContain("Groceries");
  });

  test("mobile layout shows bottom navigation", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await login(page);
    await expect(page.getByRole("navigation", { name: "Main mobile" })).toBeVisible();
    await ctx.close();
  });
});
