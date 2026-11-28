import { expect, test } from "@playwright/test";
import { openTeam, teamUrl } from "./team";
test.use({ baseURL: teamUrl, timezoneId: "Africa/Cairo" });
test("TEAM departments: column, filter, sort, profile, queue groups and legend", async ({
  page,
}, info) => {
  const clean = await openTeam(page, "/team");
  const table = page.getByRole("table", { name: "Team", exact: true });
  await expect(
    table.getByRole("columnheader", { name: "Department", exact: true }),
  ).toBeVisible();
  await expect(table.locator("tbody tr").first()).toContainText("WH / BH");
  await page.getByLabel("Search", { exact: true }).fill("PEDS");
  await expect(table.locator("tbody tr")).toHaveCount(4);
  await page.getByLabel("Search", { exact: true }).fill("");
  await table.getByRole("button", { name: "Department", exact: true }).click();
  await expect(
    table.getByRole("columnheader", { name: /Department/ }),
  ).toHaveAttribute("aria-sort", "ascending");
  await page.screenshot({ path: info.outputPath("departments-team.png") });
  await page.goto("/agent/99101");
  const header = page.getByRole("region", { name: "Agent", exact: true });
  await expect(header).toContainText("WH / BH");
  await page.screenshot({ path: info.outputPath("departments-profile.png") });
  await page.goto("/queues");
  await expect(
    page
      .locator(".board article")
      .first()
      .getByRole("heading", { name: /WH \/ BH ·/ }),
  ).toBeVisible();
  await expect(page.locator(".board li")).toHaveCount(16);
  await page.screenshot({ path: info.outputPath("departments-queues.png") });
  await page.goto("/settings");
  await expect(page.getByLabel("Abbreviation legend")).toContainText(
    "WH=Women's Health",
  );
  await page.screenshot({
    path: info.outputPath("departments-settings.png"),
    fullPage: true,
  });
  await page.keyboard.press("Control+k");
  await page.getByLabel("Search commands").fill("PEDS");
  await expect(
    page.getByRole("dialog").getByRole("button", { name: /Jordan/ }),
  ).toBeVisible();
  clean();
});
