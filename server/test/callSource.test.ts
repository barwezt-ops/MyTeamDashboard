import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  callHeaders,
  callNumbers,
  parseCallDays,
  storeCallDays,
  readCallDays,
  syncCallStats,
} from "../src/v2/callSource.js";
import { openDb } from "../src/db/db.js";
import { loadConfig, configSchema } from "../src/config.js";
import {
  exportBackup,
  parseBackup,
  restoreBackup,
} from "../src/backup/data.js";
import { ownerBackup as priorBackup } from "./fixtures/ownerBackup7f9016c.js";
import { seedAgents } from "../../fixtures/v2.js";
import { jobRunner } from "../src/sync/runJob.js";
import { createSync } from "../src/sync/service.js";
import { startLiveJobs } from "../src/sync/cron.js";
const codes = new Set(["99001", "99002"]);
const row = (
  code: string | number = "99001",
  date: string | number = "2026-11-29",
) => [code, date, ...callNumbers.map((_, i) => i + 1), ""];
const at = new Date("2026-12-02T12:00:00Z");
const config = () => {
  const c = loadConfig();
  c.sources.callStats = {
    enabled: true,
    access: "google",
    sheetId: "FakeCallsFeed",
    gid: "999004",
  };
  return c;
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it("requires IDs only when enabled and defaults disabled", () => {
  const c = loadConfig();
  expect(c.sources.callStats?.enabled).toBe(false);
  expect(
    configSchema.safeParse({
      ...c,
      sources: { ...c.sources, callStats: { enabled: true } },
    }).success,
  ).toBe(false);
  expect(
    configSchema.parse({ ...c, sources: { ...c.sources, callStats: {} } })
      .sources.callStats?.enabled,
  ).toBe(false);
});
it("parses exact A-T headers, ISO/month/serial dates and blank/numeric values", () => {
  for (const date of ["2026-11-29", "29 November 2026", 46355, "46355"]) {
    const result = parseCallDays(
      [callHeaders, row(99001, date)],
      codes,
      at.toISOString(),
    );
    expect(result.records[0]).toMatchObject({
      code: "99001",
      date: "2026-11-29",
      queue_calls: 1,
      chat_sec: 17,
    });
  }
  expect(
    parseCallDays(
      [
        callHeaders.map((h) => " " + h.toLowerCase() + " "),
        ["99001", "2026-11-29", ...callNumbers.map(() => "")],
      ],
      codes,
    ).records[0].total_calls,
  ).toBe(0);
  callHeaders.forEach((_, i) => {
    const h = [...callHeaders];
    h[i] = "wrong";
    expect(() => parseCallDays([h, row()], codes)).toThrow(
      "CALL_SOURCE_HEADER_MISMATCH:" + String.fromCharCode(65 + i),
    );
  });
});
it("refuses bad Code/Date/every number with row diagnostics; exactly 20% allowed", () => {
  for (const i of [0, 1, ...callNumbers.map((_, n) => n + 2)]) {
    const bad = row();
    bad[i] = "invalid";
    const raw = [
      callHeaders,
      [],
      bad,
      row(),
      row("99001", "2026-11-28"),
      row("99001", "2026-11-27"),
      row("99001", "2026-11-26"),
    ];
    expect(parseCallDays(raw, codes).warnings).toContain(
      "CALL_SOURCE_ROW_REFUSED:3",
    );
    expect(() =>
      parseCallDays([callHeaders, bad, row(), row(), row()], codes),
    ).toThrow("CALL_SOURCE_TOO_MANY_REFUSED");
  }
});
it("keeps first duplicate only, skips unknown codes, and recognizes empty sentinel", () => {
  const duplicate = row();
  duplicate[6] = 999;
  const report = parseCallDays(
    [callHeaders, row(), duplicate, row("99999")],
    codes,
  );
  expect(report.records).toHaveLength(1);
  expect(report.records[0].total_calls).toBe(5);
  expect(report.warnings).toEqual([
    "CALL_SOURCE_DUPLICATE_DAY:99001:2026-11-29",
    "CALL_SOURCE_UNKNOWN_CODE:99999",
  ]);
  expect(
    parseCallDays([callHeaders, ["No call data for your team"]], codes).records,
  ).toEqual([]);
});
it("replaces only pulled dates, preserves removed months, empty pulls, owner records and rollback backup", () => {
  const db = openDb(":memory:");
  try {
    seedAgents(db, [
      ["99001", ""],
      ["99002", ""],
    ]);
    const parse = (rows: ReturnType<typeof row>[]) =>
      parseCallDays([callHeaders, ...rows], codes, at.toISOString()).records;
    storeCallDays(
      db,
      parse([
        row("99001", "2026-10-20"),
        row("99001", "2026-11-21"),
        row("99002", "2026-12-01"),
      ]),
    );
    const before = priorBackup(db);
    storeCallDays(db, parse([row("99001", "2026-12-01")]));
    expect(readCallDays(db).map((r) => r.date)).toEqual([
      "2026-12-01",
      "2026-11-21",
      "2026-10-20",
    ]);
    expect(readCallDays(db).some((r) => r.code === "99002")).toBe(false);
    const saved = readCallDays(db);
    storeCallDays(db, []);
    expect(readCallDays(db)).toEqual(saved);
    expect(() =>
      db.transaction(() => {
        storeCallDays(db, [{ ...saved[0], total_calls: 999 }]);
        throw Error("fail");
      })(),
    ).toThrow();
    expect(readCallDays(db)).toEqual(saved);
    expect(priorBackup(db)).toEqual(before);
    const backup = parseBackup(Buffer.from(exportBackup(db, at)));
    expect(backup.callDays).toEqual(saved);
    db.prepare("DELETE FROM call_days").run();
    restoreBackup(db, backup);
    expect(readCallDays(db)).toEqual(saved);
    const old = JSON.parse(exportBackup(db, at));
    delete old.callDays;
    restoreBackup(db, parseBackup(Buffer.from(JSON.stringify(old))));
    expect(readCallDays(db)).toEqual(saved);
  } finally {
    db.close();
  }
});
it("reads only Calls_raw A1:T1/A2:T and failure writes nothing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "calls-source-")),
    db = openDb(":memory:");
  vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "fake-client");
  vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", "fake-secret");
  writeFileSync(
    join(dir, "google-token.json"),
    JSON.stringify({ refresh_token: "fake-refresh" }),
  );
  seedAgents(db, [["99001", ""]]);
  let bad = false;
  let title = "Calls_raw";
  const calls: string[] = [];
  const request: typeof fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(decodeURIComponent(url.pathname + url.search));
    if (url.hostname === "oauth2.googleapis.com")
      return Response.json({ access_token: "fake-token" });
    if (url.searchParams.get("fields") === "sheets(properties(sheetId,title))")
      return Response.json({
        sheets: [{ properties: { sheetId: 999004, title } }],
      });
    if (url.pathname.endsWith(":batchGet")) {
      expect(url.searchParams.getAll("ranges")).toEqual(["'Calls_raw'!A2:T"]);
      return Response.json({
        valueRanges: [{ values: [bad ? ["invalid"] : row()] }],
      });
    }
    expect(decodeURIComponent(url.pathname)).toContain("'Calls_raw'!A1:T1");
    return Response.json({ values: [callHeaders] });
  };
  try {
    expect((await syncCallStats(db, config(), dir, at, request)).rowsKept).toBe(
      1,
    );
    const saved = readCallDays(db);
    bad = true;
    expect(
      await jobRunner(db, () => at).runStep("callStats", () =>
        syncCallStats(db, config(), dir, at, request),
      ),
    ).toBe(false);
    expect(readCallDays(db)).toEqual(saved);
    title = "Unapproved";
    await expect(syncCallStats(db, config(), dir, at, request)).rejects.toThrow(
      "CALL_SOURCE_TAB_MISMATCH",
    );
    expect(calls.some((c) => /A2:U|Calls_sources|Calls by Agent/.test(c))).toBe(
      false,
    );
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
it("optional call failure does not block successful other sources", async () => {
  const db = openDb(":memory:");
  try {
    vi.stubGlobal("fetch", async () => Response.json({}, { status: 403 }));
    const c = config();
    c.sources.lineQueue = {
      ...loadConfig().sources.lineQueue!,
      enabled: true,
      sheetId: "FakeQueue",
      gid: "1",
    };
    expect(await createSync(db, c, "fixture", () => at).start("all")).toBe(
      false,
    );
    expect(
      db.prepare("SELECT ok FROM sync_log WHERE job='lineQueue'").pluck().get(),
    ).toBe(1);
    expect(
      db.prepare("SELECT ok FROM sync_log WHERE job='callStats'").pluck().get(),
    ).toBe(0);
  } finally {
    db.close();
  }
});
it("hourly call reads share owner attendance hours", async () => {
  const db = openDb(":memory:");
  const time = new Date("2026-12-02T11:00:00Z");
  db.prepare(
    "INSERT INTO sync_log(job,started_at,finished_at,ok) VALUES ('roster',?,?,1),('daily',?,?,1)",
  ).run(
    time.toISOString(),
    time.toISOString(),
    time.toISOString(),
    time.toISOString(),
  );
  const start = vi.fn(async () => true);
  const c = config();
  const jobs = startLiveJobs(
    db,
    ":memory:",
    c,
    { start, active: null } as unknown as ReturnType<typeof createSync>,
    () => time,
  );
  try {
    await jobs.check();
    expect(start).toHaveBeenCalledWith("callStats");
  } finally {
    jobs.stop();
    db.close();
  }
});
