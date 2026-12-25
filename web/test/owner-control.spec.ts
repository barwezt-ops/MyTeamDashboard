import { expect, test } from "@playwright/test";
import { openTeam, reviewScreen } from "./team";
import { expectAccessible } from "./accessibility";
test.use({ baseURL: "http://127.0.0.1:3212", timezoneId: "Africa/Cairo" });

test("act from Needs you with undo, edit days with a preview, and read the activity log", async ({
  page,
}, info) => {
  test.setTimeout(120000);
  const clean = await openTeam(page, "/");
  const needs = page.locator(".needs-list li.need").filter({
    has: page.getByRole("button", { name: /^More actions for/ }),
  });
  await expect(needs.first()).toBeVisible();
  const all = page.getByRole("button", { name: /^Show all \d+ for/ });
  if (await all.count()) await all.click();
  const before = await needs.count();
  expect(before).toBeGreaterThan(1);
  await needs
    .first()
    .getByRole("button", { name: /^More actions for/ })
    .click();
  const dialog = page.getByRole("dialog", { name: "Actions" });
  await dialog.getByRole("button", { name: "Hide this" }).focus();
  await page.keyboard.press("Enter");
  await dialog.getByRole("button", { name: "Other", exact: true }).click();
  await expect(needs).toHaveCount(before - 1);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(needs).toHaveCount(before);

  // Bulk: tick two rows and snooze them.
  await needs.nth(0).getByRole("checkbox").check();
  await needs.nth(1).getByRole("checkbox").check();
  await page.getByRole("button", { name: "Remind me later" }).click();
  await page.getByRole("button", { name: "Tomorrow" }).click();
  await expect(needs).toHaveCount(before - 2);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(needs).toHaveCount(before);

  await page.goto("/team");
  await page
    .getByRole("button", { name: /^More actions for/ })
    .first()
    .click();
  await dialog.getByRole("button", { name: "Correct the day" }).click();
  const editor = page.getByRole("dialog", { name: "Edit days" });
  await editor.getByLabel("From").fill("2026-12-01");
  await editor.getByText(/agent chosen/).click();
  await editor.getByRole("button", { name: "Choose everyone" }).click();
  await editor.getByLabel("Status").selectOption("forced annual");
  await editor.getByRole("button", { name: "Preview" }).click();
  await expect(editor.getByRole("status")).toContainText(/agents, 1 day, \d+/);
  await expectAccessible(page);
  await editor.getByRole("button", { name: "Save" }).click();
  await expect(editor).toHaveCount(0);

  await page.goto("/settings#activity");
  const log = page.getByRole("table", { name: "Activity" });
  await expect(log).toContainText("Correction");
  await log.getByRole("button", { name: "Undo" }).first().click();
  await expect(log).toContainText("Undone");

  await page.goto("/discrepancies");
  await expect(
    page.getByRole("heading", { name: "Review", level: 1 }),
  ).toBeVisible();
  await expect(page.locator("main")).not.toContainText(/\bD[1-7]\b/);
  await reviewScreen(page, info, "v3-review");
  await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
  await expectAccessible(page);
  await page.goto("/");
  await reviewScreen(page, info, "v3-home-actions");
  clean();
});
