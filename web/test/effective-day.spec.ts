import { expect, test } from "@playwright/test";
import { openTeam, reviewScreen } from "./team";
import { expectAccessible } from "./accessibility";
test.use({ baseURL: "http://127.0.0.1:3213", timezoneId: "Africa/Cairo" });
test("leave-column resolution, Why facts and editable status labels at desktop and phone widths", async ({
  page,
}, info) => {
  test.setTimeout(120000);
  const clean = await openTeam(page, "/attendance", "/effective-day-fixture");
  await page
    .getByRole("button", { name: /25 Nov:.*NCNS.*Annual.*leave column/ })
    .click();
  const drawer = page.getByRole("dialog");
  await expect(drawer).toContainText("leave column");
  await drawer.getByText("Why?", { exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(drawer).toContainText(/leave column · .*\(rule 5\)/);
  await expect(drawer).toContainText("WFM status");
  await expectAccessible(page);
  await page.screenshot({
    path: info.outputPath("effective-day-desktop.png"),
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 1000 });
  await expectAccessible(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await page.screenshot({
    path: info.outputPath("effective-day-phone.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await page.goto("/settings#status-labels");
  await expect(
    page.getByRole("heading", { name: "Status labels", exact: true }),
  ).toBeVisible();
  const mapping = page.getByRole("row").filter({
    has: page.getByRole("cell", { name: "bereavement", exact: true }),
  });
  await expect(mapping.getByRole("combobox")).toHaveValue("PTO");
  await mapping.getByRole("combobox").selectOption("UPL");
  await mapping.getByRole("button", { name: "Save mapping" }).click();
  await expect(page.getByRole("status")).toContainText("Status mapping saved.");
  await page.reload();
  await expect(
    page.getByLabel("Counts as for bereavement", { exact: true }),
  ).toHaveValue("UPL");
  await mapping.getByRole("combobox").selectOption("PTO");
  await mapping.getByRole("button", { name: "Save mapping" }).click();
  await expect(page.getByRole("status")).toContainText("Status mapping saved.");
  await reviewScreen(page, info, "effective-day-settings");
  await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
  await expectAccessible(page);
  clean();
});

test("missing-agent exclusion disappears immediately and can be undone in Settings", async ({
  page,
}) => {
  const clean = await openTeam(
    page,
    "/discrepancies",
    "/missing-agent-fixture",
  );
  const row = page
    .getByRole("row")
    .filter({ hasText: "Not in your paste since" })
    .filter({ hasText: "99101" });
  await expect(row).toHaveCount(1);
  await row
    .getByRole("button", { name: "Not in my attendance sheet", exact: true })
    .click();
  await expect(row).toHaveCount(0);
  await page.goto("/settings?tab=attendance");
  await page
    .getByRole("button", { name: "Undo exclusion", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Attendance review restored.",
  );
  await page.goto("/discrepancies");
  await expect(row).toHaveCount(1);
  await row.getByRole("button", { name: "Mark as left", exact: true }).click();
  const leave = page.getByRole("dialog", { name: /as left$/ });
  await leave.getByLabel("Last working day").fill("2026-11-20");
  await leave.getByRole("button", { name: "Mark as left" }).click();
  await expect(page.getByRole("status")).toContainText("Marked as left.");
  await page.goto("/settings?tab=coaching");
  await page.getByRole("button", { name: "Bring back", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Brought back.");
  await expect(page.getByText("Nobody is marked as left.")).toBeVisible();
  clean();
});
