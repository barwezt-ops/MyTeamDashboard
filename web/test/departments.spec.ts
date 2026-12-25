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
  await expect(page.locator(".board h4").first()).toHaveCSS(
    "text-transform",
    "uppercase",
  );
  await expect(page.locator(".board h4").first()).toHaveCSS(
    "font-size",
    "11px",
  );
  await page.screenshot({ path: info.outputPath("departments-queues.png") });
  await page.goto("/settings#departments");
  await expect(page.getByLabel("Abbreviation legend")).toContainText(
    "WH=Women's Health",
  );
  await page.screenshot({
    path: info.outputPath("departments-settings.png"),
    fullPage: true,
  });
  const legend = page.getByLabel("Abbreviation legend");
  const savedLegend = await legend.inputValue();
  const updates: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "PATCH" &&
      new URL(request.url()).pathname === "/api/v2/settings"
    )
      updates.push(request.url());
  });
  await legend.fill(savedLegend + "\nBroken line");
  await expect(
    page.getByText("Use CODE=Full name on each line", { exact: true }),
  ).toBeVisible();
  await expect(legend).toHaveAttribute("aria-invalid", "true");
  await expect(
    page.getByRole("button", { name: "Save department names" }),
  ).toBeDisabled();
  expect(updates).toEqual([]);
  await legend.fill(savedLegend);
  await expect(
    page.getByText("Use CODE=Full name on each line", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Save department names" }),
  ).toBeEnabled();
  await page.keyboard.press("Control+k");
  await page.getByLabel("Search commands").fill("PEDS");
  await expect(
    page.getByRole("dialog").getByRole("button", { name: /Jordan/ }),
  ).toBeVisible();
  clean();
});
