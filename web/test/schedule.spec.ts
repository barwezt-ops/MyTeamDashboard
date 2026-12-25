import { expect, test } from "@playwright/test";
import { openTeam, reviewScreen } from "./team";
test.use({ baseURL: "http://127.0.0.1:3212", timezoneId: "Africa/Cairo" });

test("set a pattern, change a day, preview a pasted block and undo", async ({
  page,
}, info) => {
  test.setTimeout(150000);
  const clean = await openTeam(page, "/schedule");
  const saved = page.locator(".saved-schedule li");

  const pattern = page.locator("form").filter({ hasText: "Weeks start on" });
  await pattern.getByRole("checkbox", { name: /^Avery/ }).check();
  await pattern.getByLabel("Week A Sunday start").fill("16:00");
  await pattern.getByLabel("Week A Sunday end").fill("01:00");
  await pattern
    .getByRole("button", { name: "Copy the first shift to every day" })
    .click();
  await pattern.getByRole("button", { name: "Save pattern" }).click();
  await expect(saved.filter({ hasText: "4:00 PM to 1:00 AM" })).toBeVisible();

  const oneOff = page
    .locator("form")
    .filter({ hasText: "Changes one day and beats" });
  await oneOff.getByLabel("Agent").selectOption({ index: 1 });
  await oneOff.getByLabel("Change").selectOption("off");
  await oneOff.getByRole("button", { name: "Save change" }).click();
  await expect(saved.filter({ hasText: "OFF" })).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(saved.filter({ hasText: "OFF" })).toHaveCount(0);

  const paste = page.locator("form").filter({ hasText: "Copy a block" });
  await paste.getByLabel("Pasted block").fill("99101\t14:00\tbanana\n12345\tx");
  await paste.getByRole("button", { name: "Preview" }).click();
  await expect(paste.getByRole("list", { name: "Problems" })).toContainText(
    "12345",
  );
  // Nothing is saved by a preview.
  await expect(saved.filter({ hasText: "2:00 PM" })).toHaveCount(0);
  await paste.getByRole("button", { name: "Save 1 day" }).click();
  await expect(saved.filter({ hasText: "2:00 PM" })).toBeVisible();
  await reviewScreen(page, info, "v3-schedule");
  clean();
});
