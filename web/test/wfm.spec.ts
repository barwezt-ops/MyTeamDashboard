import { expect, test } from "@playwright/test";
import { openTeam, reviewScreen } from "./team";
test.use({ baseURL: "http://127.0.0.1:3212", timezoneId: "Africa/Cairo" });

test("send a day to WFM, copy the email table and earlier cycle flags", async ({
  page,
  context,
}, info) => {
  test.setTimeout(150000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const clean = await openTeam(page, "/team");
  await page
    .getByRole("button", { name: /^More actions for/ })
    .first()
    .click();
  await page
    .getByRole("dialog", { name: "Actions" })
    .getByRole("button", { name: "Send to WFM" })
    .click();
  const send = page.getByRole("dialog", { name: "Send to WFM" });
  await send.getByLabel("Date").fill("2026-11-24");
  await send.getByLabel("Status", { exact: true }).fill("annual");
  await send.getByRole("button", { name: "Add to follow-up" }).click();
  await expect(send).toHaveCount(0);

  await page.goto("/attendance?view=wfm");
  const table = page.getByRole("table", { name: "WFM requests" });
  await expect(table).toContainText("Annual");
  await expect(table).toContainText("Waiting");
  await page.getByRole("button", { name: /^Copy email \(\d+\)$/ }).click();
  await expect(page.getByText(/^Email table copied/)).toBeVisible();
  const copied = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return (await item.getType("text/html")).text();
  });
  expect(copied).toContain('bgcolor="#0b5394"');
  expect(copied).toContain("Requested Update");
  await page
    .getByRole("button", { name: /^Copy TL comment for/ })
    .first()
    .click();
  await expect(page.getByText("TL comment copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "Please update status to Annual - submitted and approved through POP",
  );
  await reviewScreen(page, info, "v3-wfm");

  await page.goto("/");
  const cycles = page.getByLabel("Flags from cycle");
  await expect(cycles.locator("option")).toHaveCount(6);
  await cycles.selectOption({ index: 1 });
  await expect(page.locator(".home-needs")).toContainText(
    /View|No flags in that cycle/,
  );
  clean();
});
