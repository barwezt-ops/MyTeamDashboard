import { expect, test } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:3211" });

test("large synthetic roster supports searching and tab navigation", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Password").fill("synthetic-smoke-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".sidebar")).toBeVisible();
  await page.goto("/team");
  const agents = page.getByRole("table", { name: "Team" });
  await expect(agents.locator("tbody tr")).toHaveCount(200);
  await page.getByLabel("Search").fill("Fixture199");
  await expect(
    agents.getByRole("link", { name: "Fixture199 S." }),
  ).toBeVisible();
  await expect(agents.locator("tbody tr")).toHaveCount(1);

  const nav = page.getByRole("navigation", { name: "Dashboard" });
  await page.keyboard.press("Control+k");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Attendance trends" })
    .click();
  await expect(
    page.getByRole("table", { name: "Agent trend counts" }).locator("tbody tr"),
  ).toHaveCount(200);
  await nav.getByRole("link", { name: "Attendance", exact: true }).click();
  await page.getByRole("link", { name: "Review discrepancies →" }).click();
  const queue = page.getByRole("table", { name: "Discrepancies" });
  await expect(page.getByLabel("Cycle")).toHaveValue("current");
  await page.getByRole("button", { name: "Show them" }).click();
  await expect(queue.locator("tbody tr")).toHaveCount(400);
  await page.getByRole("textbox", { name: "Search agents" }).fill("FAKE-199");
  await expect(queue.locator("tbody tr")).toHaveCount(2);
});
