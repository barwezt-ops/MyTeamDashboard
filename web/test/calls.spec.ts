import { expect, test } from "@playwright/test";
import { openTeam, reviewScreen } from "./team";
const previousScreenshots = process.env.SAVE_SCREENSHOTS;
test.beforeEach(() => {
  process.env.SAVE_SCREENSHOTS = "1";
});
test.afterEach(() => {
  if (previousScreenshots === undefined) delete process.env.SAVE_SCREENSHOTS;
  else process.env.SAVE_SCREENSHOTS = previousScreenshots;
});
test.use({ baseURL: "http://127.0.0.1:3215", timezoneId: "Africa/Cairo" });
test("Calls profiles: coaching, on track, too early, no data and periods", async ({
  page,
}, info) => {
  test.setTimeout(240000);
  const clean = await openTeam(page, "/agent/99101#calls", "/calls-fixture");
  const section = page.locator("#calls");
  await expect(section).toContainText("Missed calls \u00b7 Needs coaching:");
  await expect(section).toContainText("Handle time \u00b7 Needs coaching:");
  await expect(section).toContainText("Check first: phone/headset issues");
  await expect(section.locator(".call-verdict.bad")).toHaveCount(2);
  expect(
    await section
      .locator(".call-verdict.bad")
      .first()
      .evaluate((el) => getComputedStyle(el).color),
  ).not.toBe(await section.evaluate((el) => getComputedStyle(el).color));
  await expect(section.locator("details[open]")).toHaveCount(0);
  await reviewScreen(page, info, "calls-profile-needs-coaching");
  await section.getByText("The numbers", { exact: true }).click();
  await expect(section).toContainText("ASA");
  await section.getByText("Daily log", { exact: true }).click();
  await expect(section).toContainText("Phone data looks wrong this day");
  await section.getByLabel("Calls period").selectOption("last");
  await expect(section).toContainText("1 days");
  await section.getByLabel("Calls period").selectOption("seven");
  await expect(section).toContainText("6 days");
  await page.goto("/agent/99102#calls");
  await expect(section).toContainText("Handle time \u00b7 On track:");
  await expect(section).toContainText("no missed calls");
  await reviewScreen(page, info, "calls-profile-on-track");
  await page.goto("/agent/99103#calls");
  await expect(section).toContainText("Too early to judge: 4 days");
  await expect(section).not.toContainText("Needs coaching:");
  await reviewScreen(page, info, "calls-profile-too-early");
  await page.goto("/agent/99105#calls");
  await expect(section).toContainText("No phone data yet (not on the dialer)");
  await reviewScreen(page, info, "calls-profile-no-data");
  clean();
});
test("Calls Home, Team picker and sorting, source range and suggested coaching topics", async ({
  page,
}, info) => {
  test.setTimeout(240000);
  const clean = await openTeam(page, "/", "/calls-fixture");
  const card = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "This cycle so far" }) })
    .locator("dl > div")
    .filter({ hasText: "Missed calls" });
  await expect(card).toContainText("AHT");
  await expect(card.getByRole("link")).toHaveCount(1);
  await reviewScreen(page, info, "calls-home");
  await card.getByRole("link").first().click();
  await expect(page).toHaveURL(/#calls$/);
  await expect(page.locator("#calls")).toBeInViewport();
  await page.goto("/team");
  const table = page.getByRole("table", { name: "Team", exact: true });
  await expect(
    table.getByRole("columnheader", { name: "Calls/day", exact: true }),
  ).toHaveCount(0);
  await page.getByText("Columns", { exact: true }).click();
  for (const name of ["Calls/day", "Miss %", "AHT", "Calls verdict"])
    await page.getByRole("checkbox", { name, exact: true }).check();
  await page.getByText("Columns", { exact: true }).click();
  await table.getByRole("button", { name: /Calls\/day/ }).click();
  await expect(
    table.getByRole("columnheader", { name: /Calls verdict/ }),
  ).toBeVisible();
  await reviewScreen(page, info, "calls-team");
  await page.goto("/settings");
  const source = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Phone data", exact: true }),
  });
  await expect(source).toContainText("Phone data: 21 Oct \u2192 26 Nov");
  await expect(source).toContainText("Last success");
  await page.goto("/coaching");
  await expect(
    page.getByRole("button", { name: "Missed calls", exact: true }),
  ).toBeVisible();
  clean();
});
test("Calls targets: preset is draft-only until Save, no-target views remain neutral", async ({
  page,
}, info) => {
  test.setTimeout(240000);
  const clean = await openTeam(
    page,
    "/agent/99101#calls",
    "/calls-fixture-no-targets",
  );
  const section = page.locator("#calls");
  await expect(section).toContainText(
    "Set call targets in Settings to see verdicts",
  );
  await expect(section).not.toContainText("Needs coaching:");
  await reviewScreen(page, info, "calls-profile-no-targets");
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Calls \u00b7 this cycle" }),
  ).toHaveCount(0);
  await page.goto("/settings#call-targets");
  const form = page.locator("#call-targets");
  await form
    .getByRole("button", { name: "Use the Agent Report's targets" })
    .click();
  await expect(form.getByLabel("AHT on track at or below (sec)")).toHaveValue(
    "250",
  );
  await expect(
    form.getByLabel("Missed calls on track at or below (%)"),
  ).toHaveValue("3.5");
  const draft = await page.request.get("/api/v2/settings");
  expect((await draft.json()).callTargets.ahtGreenMax).toBeNull();
  await reviewScreen(page, info, "calls-settings");
  await form.getByRole("button", { name: "Save call targets" }).click();
  await expect(page.getByRole("status")).toContainText("Call targets saved.");
  const saved = await page.request.get("/api/v2/settings");
  expect((await saved.json()).callTargets).toEqual({
    ahtGreenMax: 250,
    ahtRedMin: 300,
    missGreenMax: 0.035,
    missRedMin: 0.05,
  });
  await page.goto("/agent/99101#calls");
  await expect(section).toContainText("Needs coaching:");
  clean();
});
