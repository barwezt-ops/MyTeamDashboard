import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDb } from "../src/db/db.js";
import { configSchema, loadConfig } from "../src/config.js";
import { seedAgents } from "../../fixtures/v2.js";
import { seedTeam } from "../../fixtures/team.js";
import {
  demoBreak,
  demoRoaming,
  incidentHeader,
  seedIncidents,
} from "../../fixtures/incidents.js";
import { incidentColumns } from "../src/fetch/googleSheets.js";
import { refusedHeader } from "../src/fetch/sourceColumns.js";
import { indexOf } from "../src/parse/columns.js";
import {
  incidentDate,
  incidentTime,
  incidentDuration,
  cascadeState,
  parseIncidents,
  storeIncidents,
  readIncidents,
  countedIncident,
  incidentCandidates,
  incidentLine,
  incidentBackup,
  syncIncidents,
  type IncidentKind,
} from "../src/v2/incidents.js";
import { dashboardData } from "../src/v2/data.js";
import { profileView } from "../src/v2/profile.js";
import { teamView } from "../src/v2/team.js";
import { prepView } from "../src/v2/coaching.js";
import { gridView } from "../src/v2/grid.js";
import { settingsSchema } from "../src/v2/settings.js";
import {
  exportBackup,
  parseBackup,
  restoreBackup,
} from "../src/backup/data.js";
import { createSync } from "../src/sync/service.js";
import { startLiveJobs } from "../src/sync/cron.js";
import { lastRun } from "../src/db/repo.js";

const now = new Date("2026-11-26T12:00:00Z");
const codes = new Set(["99101"]);
const parse = (
  kind: IncidentKind,
  rows: (string | number | boolean | undefined)[][],
) =>
  parseIncidents(
    [incidentHeader(kind), ...rows],
    kind,
    codes,
    21,
    now.toISOString(),
  );
const sourceConfig = () =>
  configSchema.parse({
    ...loadConfig(),
    sources: {
      ...loadConfig().sources,
      breakViolations: {
        enabled: true,
        access: "google",
        sheetId: "FakeIncidentFeed",
        breaksGid: "999002",
        roamingGid: "999003",
      },
    },
  });
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
describe("2P.3 date/time/duration styles", () => {
  it.each(["2026-11-22", "22 November 2026", 46348])("date %s", (value) =>
    expect(incidentDate(value)).toBe("2026-11-22"),
  );
  it.each(["3:19 PM", 919 / 1440])("time %s", (value) =>
    expect(incidentTime(value)).toBe("15:19"),
  );
  it.each(["0:18:00", 0.0125])("duration %s", (value) =>
    expect(incidentDuration(value)).toBe(18),
  );
  it("converts every mapped time in both tabs", () => {
    const row = demoBreak();
    row[3] = "3:00 PM";
    row[4] = "12:00 AM";
    const formatted = parse("breaks", [row]).records[0];
    const numeric: (string | number)[] = [...row];
    numeric[2] = 46348;
    numeric[3] = 15 / 24;
    numeric[4] = 0;
    numeric[5] = 919 / 1440;
    numeric[6] = 0.0125;
    expect(parse("breaks", [numeric]).records[0]).toEqual(formatted);
    expect(parse("roaming", [demoRoaming()]).records[0].time).toBe("18:19");
    const roaming: (string | number)[] = [...demoRoaming()];
    roaming[3] = 1099 / 1440;
    expect(parse("roaming", [roaming]).records[0].time).toBe("18:19");
  });
});
describe("2P.7 cascade states", () => {
  it.each([
    ["", "not cascaded", ""],
    ["Not cascaded", "not cascaded", ""],
    ["not cascaded yet", "not cascaded", ""],
    ["not yet cascaded", "not cascaded", ""],
    ["cascaded to agent", "cascaded", ""],
    ["  Cascaded  ", "cascaded", ""],
    ["cAsCaDiNg to agent", "cascaded", ""],
    [" Demo dispute ", "disputed", "Demo dispute"],
  ])("%s -> %s", (input, state, feedback) =>
    expect(cascadeState(input)).toEqual({
      cascade_state: state,
      feedback_text: feedback,
    }),
  );
});
it("validates optional source IDs and refuses other access modes", () => {
  const raw = sourceConfig();
  expect(() =>
    configSchema.parse({
      ...raw,
      sources: {
        ...raw.sources,
        breakViolations: { ...raw.sources.breakViolations, roamingGid: "" },
      },
    }),
  ).toThrow();
  expect(() =>
    configSchema.parse({
      ...raw,
      sources: {
        ...raw.sources,
        breakViolations: { ...raw.sources.breakViolations, access: "public" },
      },
    }),
  ).toThrow();
  expect(loadConfig().sources.breakViolations?.enabled).toBe(false);
});
it.each(["breaks", "roaming"] as const)(
  "%s sentinel is zero records",
  (kind) => {
    expect(
      parse(kind, [
        [
          kind === "breaks"
            ? "No break incidents for your team"
            : "No roaming incidents for your team",
        ],
      ]).records,
    ).toEqual([]);
  },
);
it("refuses headers, tolerates exactly 20% refused, fails above 20%, warns codes only", () => {
  const header = incidentHeader("breaks");
  header[9] = "Ops Comment";
  expect(() => parseIncidents([header, demoBreak()], "breaks", codes)).toThrow(
    "BREAK_SOURCE_HEADER_MISMATCH:J",
  );
  const invalid = demoBreak();
  invalid[2] = "not a date";
  expect(
    parse("breaks", [...Array.from({ length: 4 }, () => demoBreak()), invalid])
      .records,
  ).toHaveLength(4);
  expect(() => parse("breaks", [demoBreak(), invalid])).toThrow(
    "BREAK_SOURCE_REFUSED_OVER_20_PERCENT",
  );
  const unknown = demoBreak();
  unknown[0] = "99998";
  unknown[1] = "Demo Stranger";
  const result = parse("breaks", [demoBreak(), unknown]);
  expect(result.records).toHaveLength(1);
  expect(result.warnings).toEqual(["BREAK_SOURCE_UNKNOWN_CODES:99998"]);
  const unreadable = demoBreak();
  unreadable[0] = "#REF!";
  expect(() => parse("breaks", [unreadable])).toThrow(
    "BREAK_SOURCE_REFUSED_OVER_20_PERCENT",
  );
});
it("replaces only represented cycles; zero-row pulls do not delete; write failures roll back", () => {
  const db = openDb(":memory:");
  try {
    const old = parse("breaks", [demoBreak("2026-10-22")]).records;
    storeIncidents(db, "breaks", old);
    storeIncidents(db, "breaks", parse("breaks", [demoBreak()]).records);
    storeIncidents(
      db,
      "breaks",
      parse("breaks", [demoBreak("2026-11-24")]).records,
    );
    expect(
      readIncidents(db)
        .map((row) => row.date)
        .sort(),
    ).toEqual(["2026-10-22", "2026-11-24"]);
    storeIncidents(db, "breaks", []);
    expect(readIncidents(db)).toHaveLength(2);
    const broken = parse("breaks", [demoBreak("2026-11-25")]).records[0];
    expect(() => storeIncidents(db, "breaks", [broken, broken])).toThrow();
    expect(
      readIncidents(db)
        .map((row) => row.date)
        .sort(),
    ).toEqual(["2026-10-22", "2026-11-24"]);
  } finally {
    db.close();
  }
});
it("counted uncascaded URGENT appears, clears on cascade/exclusion, and supports dismissal", () => {
  const db = openDb(":memory:");
  const config = loadConfig();
  seedAgents(db, [["99101", "Demo Agent"]]);
  const snapshot = () => dashboardData(db, config, "2026-11-26");
  try {
    const save = (feedback = "", status = "") =>
      storeIncidents(
        db,
        "roaming",
        parse("roaming", [demoRoaming("2026-11-24", feedback, status)]).records,
      );
    save();
    const flag = snapshot().flags.find((flag) =>
      flag.kind.startsWith("cascade-"),
    )!;
    expect(flag.severity).toBe("URGENT");
    expect(flag.reason).toBe("Roaming violation not cascaded yet");
    expect(flag.detail).toBe("24 Nov · roaming at 6:19 PM · Verbal Warning");
    db.prepare("INSERT INTO flag_dismissals VALUES(?,?,?,?)").run(
      flag.id,
      JSON.stringify(flag.facts),
      "Demo dismissal",
      now.toISOString(),
    );
    expect(
      snapshot().flags.some((flag) => flag.kind.startsWith("cascade-")),
    ).toBe(false);
    db.exec("DELETE FROM flag_dismissals");
    save("Cascaded");
    expect(
      snapshot().flags.some((flag) => flag.kind.startsWith("cascade-")),
    ).toBe(false);
    save("", "Waived");
    expect(
      snapshot().flags.some((flag) => flag.kind.startsWith("cascade-")),
    ).toBe(false);
    expect(
      countedIncident(readIncidents(db)[0], settingsSchema.parse({})),
    ).toBe(false);
    save("Demo dispute");
    expect(
      snapshot().flags.some((flag) => flag.kind.startsWith("cascade-")),
    ).toBe(false);
  } finally {
    db.close();
  }
});
it("two counted incidents of the same kind are LATER, with no added threshold", () => {
  const rows = parse("breaks", [
    demoBreak(),
    demoBreak("2026-11-23"),
    demoBreak("2026-11-24", "", "Waived"),
  ]).records.map((row) => ({ ...row, kind: "breaks" as const }));
  const flags = incidentCandidates(rows, settingsSchema.parse({}));
  expect(flags).toHaveLength(1);
  expect(flags[0]).toMatchObject({
    severity: "LATER",
    reason: "2 breaks in the first 30 minutes this cycle",
  });
});
it("profile, Team, grid and prep expose counted facts; feedback never enters backup/export", () => {
  const db = openDb(":memory:");
  seedTeam(db);
  seedIncidents(db);
  const config = loadConfig();
  try {
    const data = dashboardData(db, config, "2026-11-26");
    const profile = profileView(data, "99101")!;
    expect(profile.incidents).toHaveLength(5);
    expect(
      profile.incidents.some((row) =>
        row.disputed?.includes("Demo dispute awaiting review"),
      ),
    ).toBe(true);
    expect(profile.incidents.find((row) => row.disputed)?.line).toMatch(
      / · Disputed$/,
    );
    const team = teamView(data, data);
    expect(team.rows.find((row) => row.code === "99101")!.values).toMatchObject(
      { breakViolations: 3, roaming: 1 },
    );
    expect(
      team.columns
        .filter((column) => ["breakViolations", "roaming"].includes(column.key))
        .every((column) => column.shown),
    ).toBe(true);
    const prep = prepView(data, "99101")!;
    expect(prep.sections.map((section) => section.title)).toEqual([
      "Corrections and explanations",
      "Lateness this cycle",
      "Missing time",
      "Absences",
      "Break exceeds",
      "Break violations",
      "Roaming",
      "Quality",
      "Last coaching",
      "Patterns",
    ]);
    expect(prep.sections.map((section) => section.title)).toContain(
      "Break violations",
    );
    expect(
      prep.evidence.filter((item) => item.id.includes("|incident|")),
    ).toHaveLength(5);
    expect(JSON.stringify(prep)).not.toContain("Demo dispute awaiting review");
    const cell = gridView(data)
      .rows.find((row) => row.code === "99101")!
      .cells.find((cell) => cell.date === "2026-11-24")!;
    expect(cell.incidents).toHaveLength(2);
    expect(cell.incidents.join(" ")).toContain("not counted · Waived");
    const payload = exportBackup(db, now);
    expect(payload).not.toContain("feedback_text");
    expect(payload).not.toContain("Demo dispute awaiting review");
    expect(incidentBackup(db).breaks).toHaveLength(4);
    expect(
      JSON.stringify(
        readIncidents(db).map((row) => incidentLine(row, data.settings)),
      ),
    ).not.toContain("Demo dispute awaiting review");
    const backup = parseBackup(Buffer.from(payload));
    restoreBackup(db, backup);
    expect(
      readIncidents(db).some(
        (row) => row.feedback_text === "Demo dispute awaiting review",
      ),
    ).toBe(true);
    const restored = openDb(":memory:");
    try {
      restoreBackup(restored, backup);
      expect(readIncidents(restored)).toHaveLength(5);
      expect(
        readIncidents(restored).every((row) => row.feedback_text === ""),
      ).toBe(true);
    } finally {
      restored.close();
    }
  } finally {
    db.close();
  }
});

function googleFeed(
  badHeader = false,
  failRoaming = false,
  breakRows = [demoBreak()],
  roamingRows = [demoRoaming()],
) {
  const calls: string[][] = [];
  const request: typeof fetch = async (input) => {
    const url = new URL(String(input));
    if (url.hostname === "oauth2.googleapis.com")
      return Response.json({ access_token: "fake-token" });
    if (url.searchParams.get("fields") === "sheets(properties(sheetId,title))")
      return Response.json({
        sheets: [
          { properties: { sheetId: 999002, title: "Breaks_raw" } },
          { properties: { sheetId: 999003, title: "Roaming_raw" } },
        ],
      });
    const path = decodeURIComponent(url.pathname);
    const kind = path.includes("Roaming_raw") ? "roaming" : "breaks";
    if (path.includes("/values/")) {
      const header = incidentHeader(kind);
      header[1] = "Name";
      if (badHeader) header[kind === "breaks" ? 9 : 5] = "Ops Comment";
      return Response.json({ values: [header] });
    }
    const ranges = url.searchParams.getAll("ranges");
    calls.push(ranges);
    const roaming = ranges.some((range) => range.includes("Roaming_raw"));
    if (roaming && failRoaming)
      return Response.json(
        { error: { message: "Demo unavailable" } },
        { status: 400 },
      );
    const rows = roaming ? roamingRows : breakRows;
    expect(url.searchParams.get("valueRenderOption")).toBe("UNFORMATTED_VALUE");
    return Response.json({
      valueRanges: ranges.map((range) => {
        const match = /!([A-Z]+)2:([A-Z]+)$/.exec(range)!;
        expect(match).not.toBeNull();
        const first = indexOf(match[1]),
          last = indexOf(match[2]);
        expect(first <= 1 && last >= 1).toBe(false);
        expect(last).toBeLessThan(roaming ? 7 : 11);
        return { values: rows.map((row) => row.slice(first, last + 1)) };
      }),
    });
  };
  return { request, calls };
}
it("fetches only approved ranges and refuses changed headers before reading any data; failures preserve both tabs", async () => {
  const directory = mkdtempSync(join(tmpdir(), "incident-source-"));
  const db = openDb(":memory:");
  vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "fake-client");
  vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", "fake-secret");
  writeFileSync(
    join(directory, "google-token.json"),
    JSON.stringify({ refresh_token: "fake-refresh" }),
  );
  seedAgents(db, [["99101", "Demo Agent"]]);
  try {
    const valid = googleFeed();
    await syncIncidents(db, sourceConfig(), directory, now, valid.request);
    expect(valid.calls).toEqual([
      ["'Breaks_raw'!A2:A", "'Breaks_raw'!C2:K"],
      ["'Roaming_raw'!A2:A", "'Roaming_raw'!C2:G"],
    ]);
    expect(readIncidents(db)).toHaveLength(2);
    const before = readIncidents(db);
    for (const [kind, column] of [
      ["breaks", 5],
      ["breaks", 6],
      ["roaming", 3],
    ] as const) {
      const rows = Array.from({ length: 6 }, () =>
        kind === "breaks" ? demoBreak() : demoRoaming(),
      );
      rows[0][column] = "N/A";
      rows[1][column] = "N/A";
      const feed = googleFeed(
        false,
        false,
        kind === "breaks" ? rows : undefined,
        kind === "roaming" ? rows : undefined,
      );
      await expect(
        syncIncidents(db, sourceConfig(), directory, now, feed.request),
      ).rejects.toThrow("BREAK_SOURCE_REFUSED_OVER_20_PERCENT:" + kind);
      expect(readIncidents(db)).toEqual(before);
    }
    const bad = googleFeed(true);
    await expect(
      syncIncidents(db, sourceConfig(), directory, now, bad.request),
    ).rejects.toThrow("BREAK_SOURCE_HEADER_MISMATCH:J");
    expect(bad.calls).toEqual([]);
    await expect(
      syncIncidents(
        db,
        sourceConfig(),
        directory,
        now,
        googleFeed(false, true).request,
      ),
    ).rejects.toThrow();
    expect(readIncidents(db)).toEqual(before);
    expect(refusedHeader("Ops Comment")).toBe(true);
    expect(refusedHeader("WFM Comment")).toBe(true);
    // The generic QA path still cannot read these source-specific exception headers.
    const { fetchGoogleMappedTabRows } =
      await import("../src/fetch/googleSheets.js");
    await expect(
      fetchGoogleMappedTabRows(
        "FakeIncidentFeed",
        "999002",
        1,
        Object.values(incidentColumns.breaks),
        directory,
        valid.request,
      ),
    ).rejects.toThrow("missing or refused");
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
it("an optional-source failure does not prevent attendance/rules and marks the All run failed", async () => {
  const db = openDb(":memory:");
  const config = sourceConfig();
  config.sources.attendance.enabled = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const sync = createSync(
      db,
      config,
      "fixture",
      () => new Date("2026-11-21T12:00:00Z"),
    );
    expect(await sync.start("all")).toBe(false);
    expect(lastRun(db, "attendance")?.ok).toBe(true);
    expect(lastRun(db, "rules")?.ok).toBe(true);
    expect(lastRun(db, "breakViolations")?.ok).toBe(false);
  } finally {
    db.close();
  }
});
it("hourly incident checks use the owner's attendance hours and do not change roster timing", async () => {
  const db = openDb(":memory:");
  const config = sourceConfig();
  seedAgents(db, [["99101", "Demo Agent"]]);
  let time = new Date("2026-11-26T12:05:00Z");
  for (const job of ["roster", "daily"])
    db.prepare(
      "INSERT INTO sync_log(job,started_at,finished_at,ok) VALUES(?,?,?,1)",
    ).run(job, "2026-11-26T12:00:00Z", "2026-11-26T12:00:00Z");
  db.prepare("INSERT INTO owner_settings VALUES('v2',?)").run(
    JSON.stringify(
      settingsSchema.parse({ attendanceHours: { start: 14, end: 15 } }),
    ),
  );
  const sync = createSync(db, config, "fixture", () => time);
  const start = vi.spyOn(sync, "start").mockResolvedValue(true);
  const jobs = startLiveJobs(db, ":memory:", config, sync, () => time);
  try {
    await jobs.check();
    expect(start).toHaveBeenCalledWith("breakViolations");
    start.mockClear();
    time = new Date("2026-11-26T13:05:00Z");
    await jobs.check();
    expect(start).not.toHaveBeenCalled();
  } finally {
    jobs.stop();
    db.close();
  }
});

it.each([
  ["breaks", 3],
  ["breaks", 4],
  ["breaks", 5],
  ["breaks", 6],
  ["roaming", 3],
] as const)(
  "refuses one bad %s time/duration at column %s and imports five of six rows",
  (kind, column) => {
    const rows = Array.from({ length: 6 }, () =>
      kind === "breaks" ? demoBreak() : demoRoaming(),
    );
    rows[2][column] = "N/A";
    const result = parse(kind, rows);
    expect(result.records).toHaveLength(5);
    expect(result.warnings).toEqual([
      "BREAK_SOURCE_ROW_REFUSED:" + kind + ":4",
    ]);
    // Blank sheet rows must not change the row number reported to the owner.
    expect(parse(kind, [[], ...rows]).warnings).toEqual([
      "BREAK_SOURCE_ROW_REFUSED:" + kind + ":5",
    ]);
    expect(parse(kind, rows.slice(1))).toMatchObject({
      records: expect.any(Array),
      warnings: ["BREAK_SOURCE_ROW_REFUSED:" + kind + ":3"],
    });
    expect(() => parse(kind, [rows[2], ...rows.slice(2)])).toThrow(
      "BREAK_SOURCE_REFUSED_OVER_20_PERCENT:" + kind,
    );
  },
);
it("allows blank times and durations as null", () => {
  const row = demoBreak();
  row[3] = " ";
  row[4] = "";
  row[5] = "";
  row[6] = " ";
  expect(parse("breaks", [row]).records[0]).toMatchObject({
    shift_start: null,
    shift_end: null,
    break_time: null,
    duration_min: null,
  });
  const roaming = demoRoaming();
  roaming[3] = " ";
  expect(parse("roaming", [roaming]).records[0].time).toBeNull();
});
it("keeps negated cascade reminders active without retaining the feedback text", () => {
  const rows = parse("roaming", [
    demoRoaming("2026-11-24", "not cascaded yet", "Pending"),
  ]).records.map((row) => ({ ...row, kind: "roaming" as const }));
  expect(rows[0]).toMatchObject({
    cascade_state: "not cascaded",
    feedback_text: "",
  });
  expect(incidentCandidates(rows, settingsSchema.parse({}))[0]).toMatchObject({
    reason: "Roaming violation not cascaded yet",
    detail: "24 Nov · roaming at 6:19 PM · Verbal Warning · Pending",
    severity: "URGENT",
  });
});
