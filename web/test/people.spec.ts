import { expect, test } from "@playwright/test";
import { openTeam, reviewScreen } from "./team";
import { expectAccessible } from "./accessibility";
test.use({ baseURL: "http://127.0.0.1:3212", timezoneId: "Africa/Cairo" });

test("mark an agent as left, work the checklist, pause and add one by hand", async ({
  page,
  context,
}, info) => {
  test.setTimeout(150000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const clean = await openTeam(page, "/team");
  const table = page.getByRole("table", { name: "Team" });
  const first = table.locator("tbody tr").first();
  const name = (await first.getByRole("link").textContent())!.trim();
  await first.getByRole("link").click();

  await page.getByRole("button", { name: /^More for/ }).click();
  await page.getByRole("button", { name: "Mark as left" }).click();
  const dialog = page.getByRole("dialog", { name: /^Mark .* as left$/ });
  await dialog.getByLabel("Last working day").fill("2026-11-24");
  await dialog.getByLabel("Type").selectOption("Resigned");
  await expectAccessible(page);
  await dialog.getByRole("button", { name: "Mark as left" }).click();
  await expect(page.getByText("Left on")).toContainText("Resigned");
  await expect(page.getByText("Still on your TEAM tab")).toBeVisible();
  const list = page.getByRole("list", { name: "Leaver checklist" });
  await list.getByRole("checkbox").first().click();
  await expect(list.getByRole("checkbox").first()).toBeChecked();
  await page.getByRole("button", { name: "Skip Assets returned" }).click();
  await expect(
    page.getByRole("button", { name: "Restore Assets returned" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Copy leaver email" }).click();
  await expect(page.getByText("Leaver email table copied.")).toBeVisible();
  const copied = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return (await item.getType("text/html")).text();
  });
  expect(copied).toContain('bgcolor="#0b5394"');
  expect(copied).toContain("Request type");
  await reviewScreen(page, info, "v3-leaver");

  await page.goto("/team");
  await expect(table.getByRole("link", { name })).toHaveCount(0);
  await page.getByRole("button", { name: "Left", exact: true }).click();
  await expect(table.getByRole("link", { name })).toBeVisible();
  await table.getByRole("link", { name }).click();
  await page.getByRole("button", { name: "Bring back" }).click();
  await expect(page.getByText("Left on")).toHaveCount(0);
  await page.getByRole("button", { name: /^More for/ }).click();
  await expect(
    page.getByRole("button", { name: "Mark as left" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const pause = page.getByRole("dialog", { name: /^Pause / });
  await pause.getByLabel("Reason").fill("On loan");
  await pause.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(page.getByText(/Paused · On loan/)).toBeVisible();
  await page.getByRole("button", { name: "Remove pause" }).click();
  await expect(page.getByText(/Paused · On loan/)).toHaveCount(0);

  await page.goto("/team");
  await page.getByRole("button", { name: "Add agent" }).click();
  const add = page.getByRole("dialog", { name: "Add an agent" });
  await add.getByLabel("Agent code").fill("99900");
  await add.getByLabel("Name").fill("Riley Sample");
  await add.getByRole("button", { name: "Add agent", exact: true }).click();
  await expect(table.getByRole("link", { name: /Riley/ })).toBeVisible();
  await reviewScreen(page, info, "v3-team-people");
  clean();
});
