import { expect, test } from "@playwright/test";
import { openTeam, reviewScreen } from "./team";
test.use({ baseURL: "http://127.0.0.1:3212", timezoneId: "Africa/Cairo" });

test("last paste, remembered filters, ladder and the 1:1 summary", async ({
  page,
  context,
}, info) => {
  test.setTimeout(180000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const clean = await openTeam(page, "/team");

  const lateFirst = page.getByRole("button", { name: /^Late/ }).first();
  await lateFirst.click();
  const paused = page.getByRole("button", { name: "Paused", exact: true });
  await paused.click();
  await page.reload();
  await expect(paused).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("No agents match these filters.")).toBeVisible();
  await paused.click();
  await expect(
    page.getByRole("columnheader", { name: /^Late/ }).first(),
  ).toHaveAttribute("aria-sort", "descending");

  await page.goto("/settings?tab=rules");
  await page.getByRole("button", { name: "Add step" }).click();
  await page.getByLabel("Incident number").fill("2");
  await page.getByLabel("From minutes").fill("1");
  await page.getByLabel("Result", { exact: true }).fill("Demo step");
  await page.getByRole("button", { name: "Save ladder" }).click();
  await expect(page.getByText("Lateness ladder saved.")).toBeVisible();
  await page.getByLabel("Late on the same weekday").click();
  await expect(page.getByText("Patterns saved.")).toBeVisible();

  await page.goto("/team");
  await page.locator("tbody tr a").first().click();
  await expect(page.getByLabel("Lateness ladder")).toContainText(
    "1 min and over",
  );
  await page.getByRole("button", { name: "Copy 1:1 summary" }).click();
  await expect(page.getByText("1:1 summary copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "Attendance (after corrections)",
  );
  await reviewScreen(page, info, "v3-comfort-profile");

  await page.goto("/queues");
  await expect(
    page.getByRole("heading", { name: "Next 14 days by line" }),
  ).toBeVisible();

  // The fixture has no live paste, so the summary is added to the reply.
  await page.route(/\/api\/v2\/home\?/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: {
        ...(await response.json()),
        readLine: "19 agents, 21 Nov to 23 Nov, MTD empty",
        sinceLast: {
          new: [{ code: "99001", name: "Demo A.", reason: "A demo item" }],
          cleared: [],
          changed: [],
        },
      },
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "1 new" }).click();
  await expect(
    page.getByLabel("Items new since your last paste"),
  ).toContainText("A demo item");
  await reviewScreen(page, info, "v3-comfort-home");
  clean();
});
