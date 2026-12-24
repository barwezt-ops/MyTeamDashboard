import { expect, it } from "vitest";
import { openDb } from "../src/db/db.js";
import { agentsOf, attendanceOf, scheduleOf } from "../src/db/repo.js";
import { ChangedSince, undo } from "../src/db/journal.js";
import {
  prepareAttendancePaste,
  storeAttendancePaste,
} from "../src/sync/attendancePaste.js";
import { refreshAttendanceRules } from "../src/rules/index.js";
import { dashboardData } from "../src/v2/data.js";
import {
  activity,
  applyAction,
  clearBefore,
  editDays,
  openItems,
  Refused,
  resolveUnread,
  unreadComments,
} from "../src/v2/actions.js";
import { ownerBackup, restoreOwner } from "../src/v2/backup.js";
import { ownerBackup as rollbackBackup } from "./fixtures/ownerBackup7f9016c.js";
import { readSettings, saveSettings } from "../src/v2/settings.js";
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
const dates = ["2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25"];

function setup(days: FakeDay[]) {
  const db = openDb(":memory:");
  seedAgents(db, [
    [code, "Avery Sample"],
    ["99002", "Jordan Sample"],
  ]);
  saveSettings(db, { ...readSettings(db), latenessIncidents: 3 });
  const load = (rows: FakeDay[]) => {
    const source = fakePaste(rows);
    storeAttendancePaste(
      db,
      prepareAttendancePaste(
        source.attendance,
        source.mtd,
        config,
        agentsOf(db),
      ),
      today,
      today + "T10:00:00Z",
      21,
    );
    refreshAttendanceRules(db, today, true);
  };
  load(days);
  return { db, load };
}
const lateDays = dates.map((date) => ({ code, date, late: 5 }));
const flagsOf = (db: ReturnType<typeof openDb>) =>
  dashboardData(db, config, today).flags.filter((flag) => flag.code === code);
const lateFlag = (db: ReturnType<typeof openDb>) =>
  flagsOf(db).find((flag) => flag.kind === "late");

it("recalculates a flag when one day is not an issue, keeps the source and undoes it", () => {
  const { db } = setup(lateDays);
  try {
    const flag = lateFlag(db)!;
    expect(flag).toMatchObject({ parts: ["late"], dates });
    const before = db.prepare("SELECT * FROM attendance_days").all();
    const { batch } = applyAction(db, config, today, {
      action: "clear",
      targets: [
        {
          type: "flag",
          id: flag.id,
          code,
          token: flag.token,
          dates: [dates[0]],
        },
      ],
      reason: "System/IT issue",
    });
    expect(lateFlag(db)?.reason).toBe("3 lateness incidents this cycle");
    expect(db.prepare("SELECT * FROM attendance_days").all()).toEqual(before);
    const agent = dashboardData(db, config, today).agents[0];
    expect(agent.counts).toMatchObject({ lateCount: 3, lateMinutes: 15 });
    expect(activity(db, { code }).rows[0]).toMatchObject({
      action: "Not an issue",
      reason: "System/IT issue",
      undone: false,
    });
    undo(db, batch);
    expect(lateFlag(db)?.reason).toBe("4 lateness incidents this cycle");
    expect(activity(db, {}).rows[0].undone).toBe(true);
  } finally {
    db.close();
  }
});

it("asks again when a cleared day changes, and keeps or reopens it", () => {
  const { db, load } = setup(lateDays);
  try {
    applyAction(db, config, today, {
      action: "clear",
      targets: [{ type: "day", code, dates: [dates[0]] }],
      parts: ["late"],
      reason: "Other",
    });
    const changed = () =>
      flagsOf(db).find((flag) => flag.kind === "changed-" + dates[0]);
    expect(changed()).toBeUndefined();
    load(lateDays.map((day, i) => (i ? day : { ...day, late: 90 })));
    expect(changed()?.detail).toContain("5m late → 90m late");
    const act = (action: "keep" | "reopen") =>
      applyAction(db, config, today, {
        action,
        targets: [{ type: "day", code, dates: [dates[0]] }],
        reason: "",
      });
    act("keep");
    expect(changed()).toBeUndefined();
    expect(dashboardData(db, config, today).agents[0].counts.lateCount).toBe(3);
    act("reopen");
    expect(dashboardData(db, config, today).agents[0].counts.lateCount).toBe(4);
  } finally {
    db.close();
  }
});

it("hides and snoozes a flag without changing counts until a new day arrives", () => {
  const { db, load } = setup(lateDays.slice(0, 3));
  try {
    const act = (action: "hide" | "remind", until?: string) => {
      const flag = lateFlag(db)!;
      return applyAction(db, config, today, {
        action,
        targets: [{ type: "flag", id: flag.id, code, token: flag.token }],
        reason: "Other",
        until,
      }).batch;
    };
    const snoozed = act("remind", "2026-11-28");
    expect(lateFlag(db)).toBeUndefined();
    expect(dashboardData(db, config, today).agents[0].counts.lateCount).toBe(3);
    expect(
      dashboardData(db, config, "2026-11-28").flags.some(
        (flag) => flag.kind === "late",
      ),
    ).toBe(true);
    undo(db, snoozed);
    act("hide");
    expect(lateFlag(db)).toBeUndefined();
    load(lateDays);
    expect(lateFlag(db)?.reason).toBe("4 lateness incidents this cycle");
  } finally {
    db.close();
  }
});

it("edits many days for many agents as one undoable step, with planned leave for the future", () => {
  const { db } = setup([
    { code, date: dates[3], status: "NCNS" },
    { code: "99002", date: dates[3], status: "Annual" },
  ]);
  try {
    const edit = {
      codes: [code, "99002"],
      from: dates[3],
      to: dates[3],
      label: "annual",
      waive: [],
      reason: "Approved leave",
      note: "Synthetic owner note",
    };
    expect(editDays(db, config, edit, true)).toEqual({
      agents: 2,
      days: 1,
      changes: 1,
    });
    expect(activity(db, {}).rows).toEqual([]);
    const { batch } = editDays(db, config, edit, false) as { batch: string };
    expect(
      attendanceOf(db, { from: dates[3], to: dates[3] }).map((r) => r.status),
    ).toEqual(["PTO", "PTO"]);
    editDays(
      db,
      config,
      { ...edit, from: "2026-12-01", to: "2026-12-01" },
      false,
    );
    expect(
      scheduleOf(db, { from: "2026-12-01", to: "2026-12-01" }),
    ).toHaveLength(2);
    undo(db, batch);
    expect(
      attendanceOf(db, { from: dates[3], to: dates[3] }, code)[0].status,
    ).toBe("Absent");
  } finally {
    db.close();
  }
});

it("applies half days and owner shifts, and refuses to undo over a newer change", () => {
  const { db } = setup([{ code, date: dates[3], late: 20 }]);
  try {
    const edit = (patch: object) =>
      editDays(
        db,
        config,
        {
          codes: [code],
          from: dates[3],
          to: dates[3],
          waive: [],
          reason: "",
          note: "",
          ...patch,
        },
        false,
      ) as { batch: string };
    const first = edit({ half: "1st half annual" });
    expect(dashboardData(db, config, today).agents[0].counts.lateCount).toBe(0);
    edit({ shiftStart: "17:00", shiftEnd: "02:00" });
    expect(
      scheduleOf(db, { from: dates[3], to: dates[3] }, code)[0].shiftStart,
    ).toBe("17:00");
    expect(() => undo(db, first.batch)).toThrow(ChangedSince);
  } finally {
    db.close();
  }
});

it("lists unreadable comments and saves the owner's pick", () => {
  const { db } = setup([
    {
      code,
      date: dates[2],
      status: "NCNS",
      tlComment: ["Sick", "or", "Annual"].join(" "),
    },
    { code, date: dates[3], late: 12, tlComment: "waive" },
  ]);
  try {
    const list = unreadComments(db, config);
    expect(list.map((row) => row.kind)).toEqual(["waiver", "status"]);
    expect(list[1].labels.sort()).toEqual(["annual", "sick"]);
    expect(() =>
      resolveUnread(db, config, { code, date: dates[2], label: "upl" }),
    ).toThrow(Refused);
    resolveUnread(db, config, { code, date: dates[2], label: "sick" });
    resolveUnread(db, config, { code, date: dates[3], waive: "late" });
    expect(unreadComments(db, config)).toEqual([]);
    expect(attendanceOf(db, { from: dates[2], to: dates[2] })[0].status).toBe(
      "Sick",
    );
  } finally {
    db.close();
  }
});

it("clears old review items, and backs decisions up without notes", () => {
  const { db } = setup(dates.map((date) => ({ code, date, missing: 30 })));
  try {
    const open = openItems(db, today).length;
    expect(open).toBeGreaterThan(1);
    const { count } = clearBefore(db, today, dates[2], true);
    expect(openItems(db, today)).toHaveLength(open);
    expect(clearBefore(db, today, dates[2], false).count).toBe(count);
    expect(openItems(db, today)).toHaveLength(open - count);
    editDays(
      db,
      config,
      {
        codes: [code],
        from: dates[3],
        to: dates[3],
        label: "annual",
        waive: ["missing"],
        reason: "Approved leave",
        note: "Synthetic owner note",
      },
      false,
    );
    const backup = ownerBackup(db);
    expect(JSON.stringify(backup)).not.toContain("Synthetic owner note");
    expect(backup.dayCorrections).toHaveLength(1);
    expect(backup.dayOverrides).toMatchObject([
      { reason: "Approved leave", missing: 1 },
    ]);
    expect(() => rollbackBackup(db)).not.toThrow();
    restoreOwner(db, backup);
    expect(
      db.prepare("SELECT note FROM attendance_corrections").pluck().get(),
    ).toBe("Synthetic owner note");
    const older = { ...backup };
    delete older.dayOverrides;
    delete older.dayCorrections;
    restoreOwner(db, older);
    expect(db.prepare("SELECT COUNT(*) FROM day_overrides").pluck().get()).toBe(
      1,
    );
  } finally {
    db.close();
  }
});
