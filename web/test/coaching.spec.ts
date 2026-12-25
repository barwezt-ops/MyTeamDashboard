import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { openTeam, reviewScreen, teamUrl } from "./team";

test.use({ baseURL: teamUrl, timezoneId: "Africa/Cairo" });

test("coaching hub: overview, prep, log, follow-ups, history and fairness", async ({
  page,
}, info) => {
  test.setTimeout(150_000);
  const clean = await openTeam(page, "/coaching");
  await expect(
    page.getByRole("heading", { name: "Who needs it most" }),
  ).toBeVisible();
  const cards = page.locator(".agent-cards li");
  await expect(cards).toHaveCount(16);
  await expect(cards.first()).toContainText("open");
  await reviewScreen(page, info, "phase-6-coaching-overview");

  await page.getByRole("button", { name: "Prep Avery S." }).click();
  await expect(
    page.getByText("4 incidents, 38 minutes in total."),
  ).toBeVisible();
  await expect(
    page.getByText("Looking at these dates together, what do you notice?"),
  ).toBeVisible();
  await reviewScreen(page, info, "phase-6-coaching-prep");
  await page.getByRole("button", { name: "recognition" }).click();
  await expect(
    page.getByText("What are you most pleased with this cycle?"),
  ).toBeVisible();

  await page.getByRole("checkbox", { name: /^25 Nov: late 16m/ }).check();
  await page.getByRole("button", { name: "Log this coaching" }).click();
  await expect(page.getByLabel("Agent", { exact: true })).toHaveValue("99101");
  await expect(
    page.getByRole("checkbox", { name: /^25 Nov: late 16m/ }),
  ).toBeChecked();
  await reviewScreen(page, info, "phase-6-coaching-log");
  await expect(
    page.getByLabel("What could be better", { exact: true }),
  ).toHaveValue(/Punctuality. 4 late incidents/);
  await page
    .getByLabel("What could be better", { exact: true })
    .fill("Synthetic coaching facts");
  await page
    .getByLabel("What went well", { exact: true })
    .fill("Synthetic conversation");
  await page
    .getByRole("button", { name: "Add action item", exact: true })
    .click();
  await page
    .getByLabel("Action item 1", { exact: true })
    .fill("Synthetic next step");
  await page
    .getByRole("checkbox", { name: "attendance", exact: true })
    .uncheck();
  await page.getByRole("button", { name: "Save coaching" }).click();
  await expect(page.getByRole("alert")).toContainText("at least one reason");
  await page.getByRole("checkbox", { name: "attendance" }).check();
  await page.getByRole("checkbox", { name: /^25 Nov: late 16m/ }).check();
  await page.getByLabel("Measure the next step by").selectOption("lateness");
  await page.getByLabel("Most allowed until the follow-up").fill("");
  await page.getByRole("button", { name: "Save coaching" }).click();
  await expect(page.getByRole("alert")).toContainText("limit and a follow-up");
  await page.getByLabel("Follow-up date").fill("2026-12-03");
  await page.getByLabel("Most allowed until the follow-up").fill("0");
  await page.getByRole("checkbox", { name: "Agent acknowledged" }).check();
  await page.getByRole("button", { name: "Save coaching" }).click();
  await expect(page.getByRole("status")).toContainText("Coaching saved.");

  // History is filtered to the agent just coached.
  await expect(page).toHaveURL(/view=history&agent=99101/);
  await expect(page.locator(".timeline > li")).toHaveCount(2);
  await expect(
    page.getByRole("link", { name: "Coaching, 22 coachings due" }),
  ).toBeVisible();
  await reviewScreen(page, info, "phase-6-coaching-history");
  await page.getByRole("button", { name: "Copy as documentation" }).click();
  await expect(page.getByRole("status").last()).toContainText("copied");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.split(/\r?\n/)[0]).toBe(
    "Date\tWhat happened\tWhat was said\tAgreed next step\tFollow-up date",
  );
  expect(copied).toContain("Synthetic coaching facts");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  expect(await readFile((await (await download).path())!, "utf8")).toContain(
    "2026-12-03",
  );
  await page.getByLabel("Type").selectOption("recognition");
  await expect(
    page.getByText("No coaching matches these filters."),
  ).toBeVisible();

  await page.getByRole("link", { name: "Follow-ups" }).click();
  await reviewScreen(page, info, "phase-6-coaching-followups");
  await page
    .getByRole("button", { name: "Mark kept: Riley V., 26 Nov" })
    .click();
  await expect(
    page.getByRole("button", { name: "Reopen: Riley V., 26 Nov" }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Fairness" }).click();
  await expect(
    page.getByRole("table", { name: "Coaching counts" }).locator("tbody tr"),
  ).toHaveCount(16);
  await reviewScreen(page, info, "phase-6-coaching-fairness");
  await page.getByRole("button", { name: "All time" }).click();
  await expect(page.getByRole("button", { name: "All time" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  clean();
});

test("coaching v2: chips, email, edit, outside coaching and settings", async ({
  page,
}, info) => {
  test.setTimeout(240_000);
  const clean = await openTeam(page, "/coaching");
  const card = page.locator(".agent-cards li").filter({
    has: page.getByRole("button", {
      name: "Mark coached: Avery S.",
      exact: true,
    }),
  });
  await expect(card).toContainText("0 of 2");
  await expect(
    card
      .getByLabel("Suggested topics")
      .getByRole("button", { name: "Punctuality", exact: true }),
  ).toBeVisible();
  await reviewScreen(page, info, "coaching-v2-hub");
  await card
    .getByRole("button", { name: "Mark coached: Avery S.", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Mark coached",
    exact: true,
  });
  await dialog.getByLabel("Topic").selectOption("Punctuality");
  await dialog.getByLabel("Note").fill("Synthetic outside conversation");
  await reviewScreen(page, info, "coaching-v2-mark");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(card).toContainText("1 of 2");
  await card
    .getByLabel("Suggested topics")
    .getByRole("button", { name: "Punctuality", exact: true })
    .click();
  await expect(
    page.getByLabel("What could be better", { exact: true }),
  ).toHaveValue(
    "Punctuality. 4 late incidents (0:38 total lateness) this cycle.",
  );
  await page
    .getByRole("button", { name: "Open to feedback", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "Arrive before shift start so you are logged in and ready on time",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", {
      name: "Let me know in advance if anything may affect your start time",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Move up", exact: true })
    .nth(1)
    .click();
  await expect(page.getByLabel("Action item 1", { exact: true })).toHaveValue(
    "Let me know in advance if anything may affect your start time",
  );
  await page.setViewportSize({ width: 390, height: 1000 });
  const chip = page.getByRole("button", {
    name: "Arrive before shift start so you are logged in and ready on time",
    exact: true,
  });
  const bounds = await chip.boundingBox();
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(374);
  await expect(page.locator(".log-form ol")).toHaveCSS(
    "list-style-type",
    "decimal",
  );
  await reviewScreen(page, info, "coaching-v2-log");
  await page
    .getByRole("button", { name: "Save coaching", exact: true })
    .click();
  await expect(page).toHaveURL(/view=history/);
  const saved = page.locator(".timeline > li").filter({
    hasText: "Let me know in advance if anything may affect your start time",
  });
  await expect(
    saved.getByRole("button", { name: "Copy subject", exact: true }),
  ).toBeVisible();
  await saved
    .getByRole("button", { name: "Copy subject", exact: true })
    .click();
  await expect(page.getByRole("status").last()).toContainText(
    "Subject copied.",
  );
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "Coaching Session Summary - Avery Stone - 99101 - 11/26",
  );
  await saved.getByRole("button", { name: "Copy email", exact: true }).click();
  await expect(page.getByRole("status").last()).toContainText("Email copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "1. Let me know in advance",
  );
  await saved.getByText("Email preview", { exact: true }).click();
  await reviewScreen(page, info, "coaching-v2-email");
  await saved.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(
    page.getByLabel("What could be better", { exact: true }),
  ).toHaveValue(/0:38/);
  await page
    .getByLabel("What could be better", { exact: true })
    .fill("Edited synthetic fact");
  await page
    .getByRole("button", { name: "Save coaching", exact: true })
    .click();
  await expect(page.locator(".timeline > li").first()).toContainText(
    "Edited synthetic fact",
  );
  const outside = page
    .locator(".timeline > li")
    .filter({ hasText: "Synthetic outside conversation" });
  await expect(outside).toContainText("Logged outside the app");
  await reviewScreen(page, info, "coaching-v2-history");
  await outside
    .getByRole("button", { name: "Add details", exact: true })
    .click();
  await page
    .getByLabel("What went well", { exact: true })
    .fill("Synthetic detail");
  await page
    .getByRole("button", { name: "Save coaching", exact: true })
    .click();
  await expect(outside).toContainText("Logged outside the app");
  await outside.getByRole("button", { name: "Undo", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Remove coaching", exact: true })
    .click();
  await expect(
    page.getByText("Synthetic outside conversation", { exact: true }),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "Follow-ups", exact: true }).click();
  await page
    .getByRole("button", { name: "Log follow-up", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("combobox", { name: "Type", exact: true }),
  ).toHaveValue("follow-up");
  await expect(
    page.getByLabel("What could be better", { exact: true }),
  ).toHaveValue(/^This is a follow-up to our coaching on/);
  await reviewScreen(page, info, "coaching-v2-followup");
  await page.goto("/settings#coaching-lists");
  const settings = page.locator("#coaching-lists");
  await expect(
    settings.getByRole("heading", { name: "Coaching lists", exact: true }),
  ).toBeVisible();
  await reviewScreen(page, info, "coaching-v2-settings");
  await settings.getByLabel("Follow-up days").fill("9");
  await settings
    .getByLabel("What could be better")
    .fill("Punctuality\nCustom synthetic topic");
  await settings
    .getByRole("button", { name: "Save coaching lists", exact: true })
    .click();
  await expect(page.getByRole("status").last()).toContainText(
    "Coaching lists saved.",
  );
  await page.reload();
  await expect(
    page.locator("#coaching-lists").getByLabel("Follow-up days"),
  ).toHaveValue("9");
  await expect(
    page.locator("#coaching-lists").getByLabel("What could be better"),
  ).toHaveValue("Punctuality\nCustom synthetic topic");
  clean();
});

test("settings preserve the next edit when the post-save refresh arrives late", async ({
  page,
}) => {
  const clean = await openTeam(page, "/settings#thresholds");
  const window = page.getByLabel("\u2026within the last days");
  await expect(window).toHaveValue("5");
  let release!: () => void, held!: () => void;
  const refreshGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const refreshHeld = new Promise<void>((resolve) => {
    held = resolve;
  });
  await page.route("**/api/v2/settings", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch(),
      settings = await response.json();
    held();
    await refreshGate;
    // A different preference proves that this late response has been applied.
    await route.fulfill({ response, json: { ...settings, followUpDays: 19 } });
  });
  try {
    await page.getByLabel("Lateness incidents in a cycle").fill("5");
    await page
      .getByRole("button", { name: "Save flags and thresholds" })
      .click();
    await expect(page.getByRole("status")).toContainText("Thresholds saved.");
    await refreshHeld;
    await window.fill("");
    release();
    await expect(
      page.locator("#coaching-lists").getByLabel("Follow-up days"),
    ).toHaveValue("19");
    await expect(window).toHaveValue("");
    await page
      .getByRole("button", { name: "Save flags and thresholds" })
      .click();
    await expect(page.getByRole("alert")).toContainText(
      "Set both missing days and its window",
    );
    const persisted = await (await page.request.get("/api/v2/settings")).json();
    expect(persisted).toMatchObject({
      missingDays: 3,
      missingWindowDays: 5,
      followUpDays: 7,
    });
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" });
  }
  clean();
});
