import { expect, test } from "@playwright/test";
import { openTeam, reviewScreen } from "./team";
test.use({ baseURL: "http://127.0.0.1:3212", timezoneId: "Africa/Cairo" });

test("set a pattern, change a day, preview a pasted block and undo", async ({
  page,
}, info) => {
  test.setTimeout(150000);
  const clean = await openTeam(page, "/schedule");
  const saved = page.locator(".saved-schedule li");
  const sections = page.getByRole("navigation", { name: "Schedule sections" });
  const open = (name: string) =>
    sections.getByRole("link", { name, exact: true }).click();

  await open("Weekly pattern");
  const pattern = page.locator("form").filter({ hasText: "Weeks start on" });
  await pattern.getByRole("checkbox", { name: /^Avery/ }).check();
  await pattern.getByLabel("Week A Sunday start").fill("16:00");
  await pattern.getByLabel("Week A Sunday end").fill("01:00");
  await pattern
    .getByRole("button", { name: "Copy the first shift to every day" })
    .click();
  await pattern.getByRole("button", { name: "Save pattern" }).click();
  await expect(page.getByRole("status").last()).toContainText(/saved/i);
  await open("My changes");
  await expect(saved.filter({ hasText: "4:00 PM to 1:00 AM" })).toBeVisible();

  // The grid shows the plan in force, and a day is changed by clicking it.
  await open("Team schedule");
  const grid = page.getByRole("table", { name: "Team schedule" });
  const avery = grid.getByRole("row", { name: /Avery S\./ });
  await expect(avery).toContainText("4 PM");
  await reviewScreen(page, info, "v3-schedule");
  await avery.getByRole("button").nth(3).click();
  const day = page.getByRole("dialog");
  await expect(day.getByRole("heading")).toContainText("Avery S.");
  await day.getByLabel("Change").selectOption("off");
  await day.getByRole("button", { name: "Save change" }).click();
  await expect(day).toHaveCount(0);
  await expect(avery).toContainText("Off");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(avery).not.toContainText("Off");

  await open("Paste a schedule");
  const paste = page.locator("form").filter({ hasText: "Copy a block" });
  await paste.getByLabel("Pasted block").fill("99101\t14:00\tbanana\n12345\tx");
  await paste.getByRole("button", { name: "Preview" }).click();
  await expect(paste.getByRole("list", { name: "Problems" })).toContainText(
    "12345",
  );
  // Nothing is saved until the owner confirms.
  await paste.getByRole("button", { name: "Save 1 day" }).click();
  await open("My changes");
  await expect(saved.filter({ hasText: "2:00 PM" })).toBeVisible();
  clean();
});
