import { expect, test } from "@playwright/test";
import { openTeam } from "./team";
test.use({ baseURL: "http://127.0.0.1:3214", timezoneId: "Africa/Cairo" });
test("breaks and roaming: cascade flag, profile, Team counts, grid, prep, source and exclusions", async ({
  page,
}, info) => {
  const clean = await openTeam(page, "/agent/99101", "/incidents-fixture");
  const section = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Breaks & roaming", exact: true }),
  });
  await expect(section).toContainText(
    "22 Nov · break at 3:19 PM · first 30 minutes · 18m · Verbal Warning · Cascaded",
  );
  await expect(section).toContainText(
    "24 Nov · roaming at 6:19 PM · Verbal Warning · Not cascaded",
  );
  await expect(section).toContainText("not counted · Waived");
  await expect(section).toContainText(
    "Dispute sent · awaiting final status: Demo dispute awaiting review",
  );
  await expect(section.getByText(/25 Nov · break.* · Disputed$/)).toBeVisible();
  await expect(
    section.getByText(/^Dispute sent · awaiting final status:/),
  ).toHaveCount(1);
  await section.screenshot({ path: info.outputPath("incidents-profile.png") });
  await page.goto("/");
  await expect(
    page.getByText("Roaming violation not cascaded yet", { exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("incidents-home.png") });
  await page.goto("/team");
  const table = page.getByRole("table", { name: "Team", exact: true });
  await expect(
    table.getByRole("columnheader", { name: "Break viol.", exact: true }),
  ).toBeVisible();
  await expect(
    table.getByRole("columnheader", { name: "Roaming", exact: true }),
  ).toBeVisible();
  const row = table.locator("tbody tr").filter({ hasText: "Avery S." });
  const columns = await table.locator("thead th").allTextContents();
  await expect(
    row
      .locator("td")
      .nth(columns.findIndex((label) => label.includes("Break viol."))),
  ).toHaveText("3");
  await expect(
    row
      .locator("td")
      .nth(columns.findIndex((label) => label.includes("Roaming"))),
  ).toHaveText("1");
  await page.screenshot({ path: info.outputPath("incidents-team.png") });
  await page.goto("/attendance");
  const cell = page.getByRole("button", {
    name: /Avery S\., 24 Nov:.*roaming at 6:19 PM/,
  });
  await expect(cell.locator(".incident-marker")).toBeVisible();
  await cell.hover();
  await expect(page.getByRole("tooltip")).toContainText("roaming at 6:19 PM");
  await page.screenshot({ path: info.outputPath("incidents-grid.png") });
  await page.goto("/coaching?view=prep&agent=99101");
  await expect(
    page.getByRole("heading", { name: "Break violations", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Roaming", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("3 counted incidents this cycle.")).toBeVisible();
  await page.screenshot({
    path: info.outputPath("incidents-prep.png"),
    fullPage: true,
  });
  await page.goto("/coaching?view=log&agent=99101");
  await expect(
    page.getByRole("checkbox", {
      name: "24 Nov · roaming at 6:19 PM · Verbal Warning · Not cascaded",
      exact: true,
    }),
  ).toBeVisible();
  await page.goto("/settings");
  await expect(page.getByLabel("Final statuses not counted")).toHaveValue(
    "Waived",
  );
  const source = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Breaks & roaming", exact: true }),
  });
  await expect(source).toContainText("Succeeded");
  await source.screenshot({ path: info.outputPath("incidents-source.png") });
  await page
    .getByRole("link", { name: "Attendance", exact: true })
    .last()
    .click();
  const exclusions = page.locator("#excluded-final-statuses");
  await exclusions.screenshot({
    path: info.outputPath("incidents-exclusions.png"),
  });
  await page
    .getByLabel("Final statuses not counted")
    .fill("Waived\nDemo Final");
  await page
    .getByRole("button", { name: "Save excluded final statuses" })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Excluded statuses saved",
  );
  const backup = await (await page.request.get("/api/backup")).text();
  expect(backup).not.toContain("feedback_text");
  expect(backup).not.toContain("Demo dispute awaiting review");
  clean();
});
