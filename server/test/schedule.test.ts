import { expect, it } from "vitest";
import { openDb } from "../src/db/db.js";
import { record, undo } from "../src/db/journal.js";
import { patternDay, readBlock, readCell } from "../src/db/plan.js";
import { agentsOf, scheduleOf } from "../src/db/repo.js";
import {
  prepareAttendancePaste,
  storeAttendancePaste,
} from "../src/sync/attendancePaste.js";
import { refreshAttendanceRules } from "../src/rules/index.js";
import { dashboardData } from "../src/v2/data.js";
import { ownerBackup } from "../src/v2/backup.js";
import { ownerBackup as rollbackBackup } from "./fixtures/ownerBackup7f9016c.js";
import { readSettings, saveSettings } from "../src/v2/settings.js";
import { scheduleNotice } from "../src/v2/templates.js";
import {
  fakePaste,
  fixtureConfig,
  seedAgents,
  type FakeDay,
} from "../../fixtures/v2.js";

const today = "2026-11-26";
const code = "99001";
const config = fixtureConfig();
config.sources.attendance.enabled = true;

function setup(rows: FakeDay[]) {
  const db = openDb(":memory:");
  seedAgents(db, [[code, "Avery Sample"]]);
  const source = fakePaste(rows);
  storeAttendancePaste(
    db,
    prepareAttendancePaste(source.attendance, source.mtd, config, agentsOf(db)),
    today,
    today + "T10:00:00Z",
    21,
  );
  refreshAttendanceRules(db, today, true);
  return db;
}
const planFor = (db: ReturnType<typeof openDb>, date: string) =>
  scheduleOf(db, { from: date, to: date }, code)[0];
const tab = (
  db: ReturnType<typeof openDb>,
  date: string,
  raw: string,
  start: string | null,
) =>
  db
    .prepare("INSERT OR REPLACE INTO schedule_days VALUES (?,?,?,?,?,?)")
    .run(code, date, raw, start ? "Scheduled" : "Off Day", start, today);
const pattern = JSON.stringify({
  a: [null, { start: "16:00", end: "01:00" }, null, null, null, null, null],
  b: [null, { start: "09:00", end: "18:00" }, null, null, null, null, null],
  aWeeks: 1,
  bWeeks: 1,
});

it("uses the owner's change, then the attendance row, then the dated tab", () => {
  const db = setup([{ code, date: "2026-11-23", shift: "14:00" }]);
  try {
    tab(db, "2026-11-23", "18:00", "18:00");
    tab(db, "2026-11-30", "18:00", "18:00");
    expect(planFor(db, "2026-11-23")).toMatchObject({
      shiftStart: "14:00",
      source: "attendance",
    });
    expect(planFor(db, "2026-11-30").shiftStart).toBe("18:00");
    const batch = record(db, [
      {
        table: "schedule_patterns",
        key: { code, start_date: "2026-11-22" },
        row: { code, start_date: "2026-11-22", pattern },
        kind: "pattern",
      },
    ]);
    // Alternating weeks, counted from the Sunday of the start date.
    expect(planFor(db, "2026-11-23")).toMatchObject({
      shiftStart: "16:00",
      shiftEnd: "01:00",
      source: "pattern",
    });
    expect(planFor(db, "2026-11-30").shiftStart).toBe("09:00");
    expect(planFor(db, "2026-12-07").shiftStart).toBe("16:00");
    record(db, [
      {
        table: "schedule_changes",
        key: { code, date: "2026-11-30" },
        row: {
          code,
          date: "2026-11-30",
          raw: "WFH",
          status: "Scheduled",
          shift_start: "",
          shift_end: "",
        },
        kind: "schedule",
      },
    ]);
    expect(planFor(db, "2026-11-30")).toMatchObject({
      raw: "WFH",
      shiftStart: "09:00",
      source: "you",
    });
    expect(ownerBackup(db).schedulePatterns).toHaveLength(1);
    expect(() => rollbackBackup(db)).not.toThrow();
    undo(db, batch);
    expect(planFor(db, "2026-11-23").source).toBe("attendance");
  } finally {
    db.close();
  }
});

it("reads shift cells and a pasted block, marking what it cannot read", () => {
  const map = { annual: "PTO" as const };
  expect(readCell("3:45 PM - 12:45 AM", map)).toMatchObject({
    start: "15:45",
    end: "00:45",
  });
  expect(readCell("18:00", map)?.start).toBe("18:00");
  expect(readCell("Annual", map)?.status).toBe("PTO");
  expect(readCell("banana", map)).toBeNull();
  const block = readBlock(
    "Code\tName\tSun\tMon\n99001\tAvery Sample\t14:00\tOFF\n99999\t14:00\n99002\t??\t18:00",
    "2026-11-29",
    new Set(["99001", "99002"]),
    map,
  );
  expect(block.cells.filter((cell) => cell.code === "99001")).toMatchObject([
    { date: "2026-11-29", value: { start: "14:00" } },
    { date: "2026-11-30", value: { raw: "OFF" } },
  ]);
  expect(block.problems.join(" ")).toContain("99999");
  expect(patternDay("2026-11-24", JSON.parse(pattern), "2026-11-23")).toBe(
    undefined,
  );
});

it("asks about a probably wrong shift and keeps its missing time out of URGENT", () => {
  const db = setup([
    {
      code,
      date: "2026-11-23",
      shift: "16:00",
      login: "14:51",
      missing: 57,
    },
  ]);
  try {
    saveSettings(db, {
      ...readSettings(db),
      missingMinutes: 30,
      shiftLengthHours: 10,
    });
    // Ends 2:00 AM with a ten hour shift; the fixture logs out at 12:45 AM.
    const flags = () => dashboardData(db, config, today).agents[0].flags;
    const item = flags().find((flag) => flag.kind === "shift-2026-11-23")!;
    expect(item.detail).toContain(
      "worked 2:51 PM to 12:45 AM, but WFM has 4:00 PM to 2:00 AM",
    );
    expect(flags().some((flag) => flag.kind === "missing")).toBe(false);
    // Once the owner fixes the shift, nothing is left to decide.
    record(db, [
      {
        table: "day_overrides",
        key: { code, date: "2026-11-23" },
        row: {
          code,
          date: "2026-11-23",
          shift_start: "15:00",
          shift_end: "01:00",
        },
        kind: "day-edit",
      },
    ]);
    expect(flags().some((flag) => flag.kind.startsWith("shift-"))).toBe(false);
    expect(flags().some((flag) => flag.kind === "missing")).toBe(true);
    // An early login alone is not flagged.
    saveSettings(db, { ...readSettings(db), shiftLengthHours: 8 });
    db.prepare("DELETE FROM day_overrides").run();
    expect(flags().some((flag) => flag.kind.startsWith("shift-"))).toBe(false);
  } finally {
    db.close();
  }
});

it("warns before the schedule tab runs out and says so once it has", () => {
  const db = setup([{ code, date: "2026-11-23" }]);
  try {
    tab(db, "2026-12-05", "18:00", "18:00");
    const coverage = (date: string) =>
      dashboardData(db, config, date).scheduleCoverage!;
    expect(coverage(today)).toMatchObject({ soon: true, ended: false });
    expect(scheduleNotice(coverage(today))).toContain("5 Dec");
    expect(coverage("2026-12-06").ended).toBe(true);
    expect(scheduleNotice(coverage("2026-12-06"))).toContain("ended 5 Dec");
  } finally {
    db.close();
  }
});
