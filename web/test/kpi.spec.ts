import { expect, test } from "@playwright/test";
import { demoOutbound, demoOutboundRule, demoRule } from "../../fixtures/kpi";
import { expectAccessible } from "./accessibility";
import { openTeam, reviewScreen } from "./team";

test.use({ baseURL: "http://127.0.0.1:3212", timezoneId: "Africa/Cairo" });

test.describe("with phone data", () => {
  test.use({ baseURL: "http://127.0.0.1:3215" });
  test("KPI rules are entered in Settings and drive every screen", async ({
    page,
  }, info) => {
    test.setTimeout(240_000);
    const clean = await openTeam(page, "/kpi", "/calls-fixture");
    await expect(page.getByText("No KPI rules yet.")).toBeVisible();
    await page
      .getByRole("main")
      .getByRole("link", { name: "Settings" })
      .click();
    await page
      .getByRole("button", { name: "Add rules for an account" })
      .click();
    await page.getByLabel("Name", { exact: true }).fill("Typed rules");
    await expect(page.getByLabel(/^Roster accounts/)).toHaveValue("Support");
    await page.getByRole("button", { name: "Add lateness step" }).click();
    await page.getByLabel("Lateness number").fill("4");
    await page
      .getByRole("group", { name: "Lateness step 1" })
      .getByLabel(/^Takes off/)
      .fill("25");
    await page.getByRole("button", { name: "Save KPI rules" }).click();
    await expect(page.getByText("KPI rules saved.")).toBeVisible();
    await page.goto("/kpi");
    await expect(
      page.getByRole("row", { name: /Avery S\./ }).first(),
    ).toContainText("25% off");

    // The full set of invented rules, for the screenshots.
    expect(
      (
        await page.request.put("/api/v2/kpi-rules", {
          data: { rules: [demoRule] },
        })
      ).status(),
    ).toBe(200);
    await page.reload();
    await expect(
      page.getByText("Part-time agents are not prorated."),
    ).toBeVisible();
    await reviewScreen(page, info, "v3-kpi");
    await page.getByRole("button", { name: /^One step away/ }).click();
    await expect(
      page.getByRole("table", { name: "KPI standing" }).getByText("On track"),
    ).toHaveCount(0);

    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "KPI at risk" }),
    ).toBeVisible();
    await reviewScreen(page, info, "v3-kpi-home");
    await page.goto("/agent/99101");
    await expect(
      page.getByRole("heading", { name: "KPI dashboard" }),
    ).toBeVisible();
    const tiles = page.getByRole("list", { name: /^KPI results/ });
    await expect(
      tiles.getByRole("listitem").filter({ hasText: "AHT" }),
    ).toContainText("Missed");
    // The same target decides the calls panel and each day in it.
    const calls = page.getByRole("list", { name: "Calls against the KPI" });
    await expect(
      calls.getByRole("listitem").filter({ hasText: "AHT" }),
    ).toContainText("Missed");
    await page.getByText("Daily log").click();
    await expect(
      page.getByRole("table", { name: "Daily call log" }),
    ).toContainText("Missed: AHT");
    await reviewScreen(page, info, "v3-kpi-profile");
    await page.goto("/settings?tab=rules");
    await reviewScreen(page, info, "v3-kpi-rules");
    clean();
  });

  test("Home switches between inbound and outbound", async ({ page }, info) => {
    test.setTimeout(240_000);
    const clean = await openTeam(page, "/", "/calls-fixture");
    const sides = page.getByRole("group", { name: "Team side" });
    await sides.getByRole("button", { name: /^Outbound/ }).click();
    await expect(
      page.getByText(/Nobody on your roster has an outbound account/),
    ).toBeVisible();
    await expectAccessible(page);

    expect(
      (
        await page.request.post("http://127.0.0.1:3219/outbound-fixture")
      ).status(),
    ).toBe(204);
    await page.request.put("/api/v2/kpi-rules", {
      data: { rules: [demoRule, demoOutboundRule] },
    });
    // The side is remembered.
    await page.goto("/settings?tab=rules");
    await page
      .getByLabel("Daily tasks, one on each line")
      .fill(demoOutbound.tasks.join("\n"));
    await page.getByLabel("EOD average, share of KPI %").fill("40");
    await page.getByLabel("Tracker accuracy, at least %").fill("95");
    await page.getByRole("button", { name: "Save outbound settings" }).click();
    await expect(page.getByText("Outbound settings saved.")).toBeVisible();
    await page.goto("/");
    await expect(
      sides.getByRole("button", { name: /^Outbound · 4/ }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("Demo voicemails")).toBeVisible();

    await page.getByRole("button", { name: "Enter outbound numbers" }).click();
    const dialog = page.getByRole("dialog", { name: "Outbound numbers" });
    const people = dialog.getByRole("group");
    await expect(people).toHaveCount(4);
    await people.nth(0).getByLabel("EOD average").fill("50");
    await people.nth(0).getByLabel("Tracker accuracy %").fill("97");
    await people.nth(1).getByLabel("EOD average").fill("30");
    await dialog.getByRole("button", { name: "Use 40" }).click();
    await expectAccessible(page);
    await dialog.getByRole("button", { name: "Save numbers" }).click();
    await expect(page.getByText("Outbound numbers saved.")).toBeVisible();
    const targets = page.locator(".kpi-targets");
    const eod = targets
      .getByRole("listitem")
      .filter({ hasText: "EOD average" });
    await expect(eod).toContainText("1 of 2 met");
    await expect(eod).toContainText("Target team average 40");
    await reviewScreen(page, info, "v3-home-outbound");

    await eod.getByRole("link").click();
    await expect(
      page
        .getByRole("list", { name: /^KPI results/ })
        .getByRole("listitem")
        .filter({ hasText: "EOD average" }),
    ).toContainText("Missed");
    await reviewScreen(page, info, "v3-kpi-profile-outbound");
    await page.goto("/");
    await sides.getByRole("button", { name: /^Inbound · 12/ }).click();
    await expect(page.getByText("Demo voicemails")).toHaveCount(0);
    await expect(
      targets.getByRole("listitem").filter({ hasText: "Missed calls" }),
    ).toContainText("together");
    await reviewScreen(page, info, "v3-home-inbound");
    clean();
  });
});

test("the payroll check lists what WFM has not fixed", async ({
  page,
  context,
}, info) => {
  test.setTimeout(180_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const clean = await openTeam(page);
  expect(
    (
      await page.request.post("/api/v2/actions", {
        data: {
          action: "clear",
          targets: [
            { type: "day", code: "99102", dates: ["2026-11-25"] },
            { type: "day", code: "99101", dates: ["2026-11-25"] },
          ],
          parts: ["late", "missing", "break"],
          reason: "Approved leave",
        },
      })
    ).ok(),
  ).toBe(true);
  await page.goto("/kpi?view=payroll");
  // The finished cycle opens first.
  await expect(page.getByLabel("Cycle")).toHaveValue("2026-10-21");
  await page.getByLabel("Cycle").selectOption("2026-11-21");
  const open = page.getByRole("table", {
    name: "Still wrong in the WFM sheet",
  });
  await expect(open.getByText("Not sent to WFM")).toHaveCount(2);
  await expect(open).toContainText("32m missing");
  await page.getByRole("button", { name: "Copy list" }).click();
  await expect(page.getByText("List copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "99102",
  );
  await reviewScreen(page, info, "v3-payroll");
  clean();
});

test("a monthly review is written, copied and remembered", async ({
  page,
  context,
}, info) => {
  test.setTimeout(180_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const clean = await openTeam(page, "/kpi?view=mpr");
  await page.request.put("/api/v2/kpi-rules", { data: { rules: [demoRule] } });
  await expect(page.getByText("0 of 16 done")).toBeVisible();
  await page.getByRole("button", { name: "Write MPR for Avery S." }).click();
  const dialog = page.getByRole("dialog", { name: "MPR for Avery S." });
  await dialog.getByLabel("KPIs %").fill("85%");
  await dialog.getByLabel("Performance").fill("45% / 60%");
  await expect(dialog.getByLabel("Email preview")).toContainText(
    "MPR - NOV - Avery Stone (99101)",
  );
  await reviewScreen(page, info, "v3-mpr-dialog");
  await dialog
    .getByRole("button", { name: "Copy email and mark done" })
    .click();
  await expect(page.getByText("MPR copied and marked done.")).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain("KPIs %: 85%");
  expect(text).toContain("Review Period: November Cycle");
  await expect(page.getByText("1 of 16 done")).toBeVisible();
  await reviewScreen(page, info, "v3-mpr");
  clean();
});

test("a refused roster change asks before anyone is removed", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  const clean = await openTeam(page);
  const people = ["Avery Stone", "Jordan Brook", "Riley Vale"].map(
    (name, i) => ({ code: String(99101 + i), name }),
  );
  let answered = false;
  const sent: unknown[] = [];
  await page.route("**/api/v2/roster-hold", (route) =>
    route.fulfill({ json: answered ? null : { total: 8, people } }),
  );
  await page.route("**/api/v2/roster-hold/approve", (route) => {
    sent.push(route.request().postDataJSON());
    answered = true;
    return route.fulfill({ status: 204 });
  });
  await page.route("**/api/sync?job=roster", (route) => {
    sent.push("sync");
    return route.fulfill({ status: 202, json: { job: "roster" } });
  });
  await page.reload();
  const notice = page.getByLabel("Roster change to check");
  await expect(notice).toContainText("3 of your 8 people");
  await reviewScreen(page, info, "v3-roster-hold");
  await notice.getByRole("button", { name: "Yes, they left my team" }).click();
  await expect(notice).toHaveCount(0);
  expect(sent).toEqual([{ codes: ["99101", "99102", "99103"] }, "sync"]);
  clean();
});
