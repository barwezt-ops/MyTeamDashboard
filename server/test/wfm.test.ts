import { expect, it } from "vitest";
import { openDb } from "../src/db/db.js";
import { record, undo } from "../src/db/journal.js";
import { agentsOf, attendanceOf } from "../src/db/repo.js";
import { saveFollowup } from "../src/db/followup.js";
import {
  prepareAttendancePaste,
  storeAttendancePaste,
  withFinishedTab,
} from "../src/sync/attendancePaste.js";
import { refreshAttendanceRules } from "../src/rules/index.js";
import { dashboardData } from "../src/v2/data.js";
import { wfmRequests } from "../src/v2/wfm.js";
import { closingCard } from "../src/v2/closing.js";
import { attendanceGaps } from "../src/v2/gaps.js";
import { ownerBackup, restoreOwner } from "../src/v2/backup.js";
import { ownerBackup as rollbackBackup } from "./fixtures/ownerBackup7f9016c.js";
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

function prepare(db: ReturnType<typeof openDb>, rows: FakeDay[]) {
  const source = fakePaste(rows);
  const agents = agentsOf(db);
  return {
    source,
    paste: prepareAttendancePaste(
      source.attendance,
      source.mtd,
      config,
      agents,
    ),
    agents,
  };
}
function load(db: ReturnType<typeof openDb>, rows: FakeDay[], on = today) {
  storeAttendancePaste(db, prepare(db, rows).paste, on, on + "T10:00:00Z", 21);
  refreshAttendanceRules(db, on, true);
}
function setup(rows: FakeDay[]) {
  const db = openDb(":memory:");
  seedAgents(db, [
    [code, "Avery Sample"],
    ["99002", "Jordan Sample"],
  ]);
  load(db, rows);
  return db;
}
const comment = "Please mark as Annual";
const absent: FakeDay = {
  code,
  date: "2026-11-23",
  status: "NCNS",
  tlComment: comment,
};
const list = (db: ReturnType<typeof openDb>, on = today) =>
  wfmRequests(db, config, on);

it("lists requests that still need a chase before finished ones", () => {
  const older = { ...absent, date: "2026-11-22" };
  const db = setup([older, absent]);
  try {
    expect(list(db)).toHaveLength(2);
    load(db, [older, { ...absent, status: "Annual" }], today);
    expect(list(db).map((row) => [row.date, row.state])).toEqual([
      ["2026-11-22", "Waiting"],
      ["2026-11-23", "Done"],
    ]);
  } finally {
    db.close();
  }
});

it("lists a TL comment as waiting, counts the days and closes itself when the sheet matches", () => {
  const db = setup([absent]);
  try {
    expect(list(db)[0]).toMatchObject({
      state: "Waiting",
      update: "Annual",
      waited: 0,
      reply:
        "Please update status to Annual - submitted and approved through POP",
    });
    expect(list(db, "2026-11-29")[0].waited).toBe(3);
    load(db, [{ ...absent, status: "Annual" }], "2026-11-27");
    expect(list(db, "2026-11-27")[0].state).toBe("Done");
  } finally {
    db.close();
  }
});

it("accepts WFM's version, keeps what was sent through a backup and undoes it", () => {
  const db = setup([absent]);
  try {
    const applied = attendanceOf(db, {
      from: absent.date,
      to: absent.date,
    })[0];
    expect(applied.status).toBe("PTO");
    const batch = record(db, [
      {
        table: "wfm_requests",
        key: { code, date: absent.date },
        row: {
          code,
          date: absent.date,
          requested: "",
          asked_on: today,
          prior_answer: "",
          closed: "accepted",
        },
        kind: "wfm-accept",
      },
    ]);
    expect(list(db)).toEqual([]);
    expect(
      attendanceOf(db, { from: absent.date, to: absent.date })[0].status,
    ).toBe("Absent");
    const backup = ownerBackup(db);
    expect(JSON.stringify(backup)).not.toContain(comment);
    db.transaction(() => restoreOwner(db, backup))();
    expect(list(db)).toEqual([]);
    expect(() => rollbackBackup(db)).not.toThrow();
    db.prepare("DELETE FROM activity_log WHERE batch<>?").run(batch);
    undo(db, batch);
    expect(list(db)).toHaveLength(1);
  } finally {
    db.close();
  }
});

it("adds late changes from the finished tab, with the main tab winning", () => {
  const db = openDb(":memory:");
  seedAgents(db, [[code, "Avery Sample"]]);
  try {
    const main = prepare(db, [{ code, date: "2026-11-23", status: "Sick" }]);
    const finished = fakePaste([
      { code, date: "2026-11-23", status: "NCNS" },
      { code, date: "2026-11-10", status: "Annual" },
    ]);
    const merged = withFinishedTab(
      { ...main.paste, sourceWarnings: [] },
      main.source.attendance,
      finished.attendance,
      config,
      main.agents,
    );
    storeAttendancePaste(db, merged, today, today + "T10:00:00Z", 21);
    const days = attendanceOf(db, { from: "2026-11-01", to: today });
    expect(days.map((day) => [day.date, day.raw])).toEqual([
      ["2026-11-10", "Annual"],
      ["2026-11-23", "Sick"],
    ]);
    const changes = () =>
      JSON.parse(
        db
          .prepare("SELECT value FROM finished_changes")
          .pluck()
          .get() as string,
      ).rows;
    expect(changes()).toEqual([{ code, date: "2026-11-10" }]);
    storeAttendancePaste(db, merged, today, today + "T11:00:00Z", 21);
    expect(changes()).toEqual([]);
  } finally {
    db.close();
  }
});

it("shows the closing card for the first days and names who is missing", () => {
  const db = setup([
    absent,
    { code: "99002", date: "2026-11-23" },
    { code, date: "2026-11-24" },
    { code, date: "2026-11-10" },
  ]);
  try {
    expect(
      attendanceGaps(db, { from: "2026-11-21", to: today }, today),
    ).toEqual(
      expect.arrayContaining([
        { date: "2026-11-24", text: "24 Nov: no row for Jordan S." },
      ]),
    );
    const card = closingCard(db, config, dashboardData(db, config, today))!;
    expect(card.title).toBe("Closing November cycle");
    expect(card.missingDays.length).toBeGreaterThan(20);
    saveFollowup(db, { closedCycle: "2026-11-21" });
    expect(
      closingCard(db, config, dashboardData(db, config, today)),
    ).toBeNull();
  } finally {
    db.close();
  }
});
