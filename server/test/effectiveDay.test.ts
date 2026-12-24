import { expect, it } from "vitest";
import { effectiveDay, wfmAnswer } from "../src/parse/effectiveDay.js";
import { attendancePasteStatusMap as map } from "../src/parse/status.js";
import { commentStatus } from "../src/parse/commentStatus.js";
import { dayFacts, breaksPerfectAttendance } from "../src/v2/facts.js";
import { openDb } from "../src/db/db.js";
import {
  agentsOf,
  attendanceOf,
  discrepanciesOf,
  scheduleOf,
} from "../src/db/repo.js";
import {
  prepareAttendancePaste,
  storeAttendancePaste,
} from "../src/sync/attendancePaste.js";
import { fixtureConfig, fakePaste, seedAgents } from "../../fixtures/v2.js";
import { dashboardData } from "../src/v2/data.js";
import { refreshAttendanceRules } from "../src/rules/index.js";
import { d5 } from "../src/rules/d5.js";
import { readSettings, saveSettings } from "../src/v2/settings.js";
import { exportBackup } from "../src/backup/data.js";
import { ownerBackup, restoreOwner } from "../src/v2/backup.js";
import { ownerBackup as rollbackBackup } from "./fixtures/ownerBackup7f9016c.js";
import type { Status } from "../src/api/dto.js";
const date = "2026-11-25",
  today = "2026-11-26",
  code = "99001";
// Comments below are generated synthetic requests, never copied from a source.
const request = (label: string) => ["Please", "update", "as", label].join(" ");
it.each([
  { raw: "NCNS", leave: "Annual", status: "PTO", rule: 5 },
  {
    raw: "Bereavement",
    leave: "",
    note: request("Annual"),
    status: "PTO",
    rule: 3,
  },
  { raw: "NCNS", leave: "UPL", status: "UPL", rule: 5 },
  { raw: "NCNS", leave: "", status: "Absent", rule: 6 },
  { raw: "NCNS", leave: "", note: request("Annual"), status: "PTO", rule: 3 },
  {
    raw: "NCNS",
    leave: "",
    note: request("Annual"),
    answer: "refused",
    status: "Absent",
    rule: 6,
  },
  {
    raw: "Active - Site",
    leave: "2nd Half Annual",
    status: "Present",
    rule: 6,
  },
  {
    raw: "NCNS",
    leave: "Annual",
    login: "15:40",
    logout: "00:45",
    status: "Present",
    rule: 5,
    conflict: true,
  },
  {
    raw: "Terminated",
    leave: "",
    note: request("AWOL"),
    status: "Inactive",
    rule: 2,
  },
  {
    raw: "Bereavement",
    leave: "",
    note: request("Annual"),
    answer: ["Updated", "record"].join(" "),
    status: "PTO",
    rule: 6,
  },
  {
    raw: "NCNS",
    leave: "",
    note: request("Annual"),
    answer: ["Updated", "record"].join(" "),
    status: "PTO",
    rule: 4,
  },
  {
    raw: "NCNS",
    leave: "Annual",
    note: request("Sick"),
    answer: ["Updated", "record"].join(" "),
    status: "PTO",
    rule: 5,
  },
  { raw: "NCNS", leave: "2nd Half Annual", status: "Absent", rule: 6 },
  {
    raw: "NCNS",
    leave: "Unmapped synthetic leave",
    status: "Unknown",
    rule: 5,
  },
] as {
  raw: string;
  leave: string;
  status: Status;
  rule: number;
  note?: string;
  answer?: string;
  login?: string;
  logout?: string;
  conflict?: boolean;
}[])("resolves $raw / $leave with decision $rule", (item) => {
  const correction = item.note
    ? {
        source: "sheet" as const,
        note: item.note,
        ...commentStatus(item.note, map, map[item.raw.toLowerCase()]),
      }
    : undefined;
  const row = effectiveDay(
    {
      code,
      date,
      raw: item.raw,
      status: map[item.raw.toLowerCase()] ?? "Unknown",
      missing: "01:00",
    },
    correction,
    {
      leave: item.leave,
      wfmComment: item.answer ?? "",
      login: item.login,
      logout: item.logout,
      tlComment: item.note,
    },
  );
  expect(row).toMatchObject({
    status: item.status,
    effective: { rule: item.rule, conflict: !!item.conflict },
  });
  const facts = dayFacts(
    row,
    { lateness: "00:15", exceeded: "Exceeded", breakOver: "00:06" },
    "Exceeded",
  );
  if (
    item.status === "PTO" ||
    item.status === "UPL" ||
    item.status === "Unknown"
  )
    expect(facts.absence).toBeNull();
  if (item.leave === "2nd Half Annual" && item.status === "Present")
    expect(facts).toMatchObject({ late: 15, missing: null });
});
it("applies app precedence, WFM states, break waivers and ambiguous waiver warnings", () => {
  const row = {
    code,
    date,
    raw: "Terminated",
    status: "Inactive" as const,
    missing: null,
  };
  expect(
    effectiveDay(row, {
      source: "app",
      label: "annual",
      status: "PTO",
      note: "",
    }),
  ).toMatchObject({ status: "PTO", effective: { rule: 1 } });
  for (const word of [
    "refused",
    "rejected",
    "declined",
    "not approved",
    "cannot",
  ])
    expect(wfmAnswer(word)).toBe("Refused");
  expect(wfmAnswer("pending")).toBe("Waiting");
  const raw = { ...row, raw: "Active - Site", status: "Present" as const };
  for (const answer of ["", ["updated", "record"].join(" "), "refused"]) {
    const used = effectiveDay(raw, undefined, {
      leave: "",
      wfmComment: answer,
      tlComment: ["waive", "exceeding"].join(" "),
    });
    const facts = dayFacts(
      used,
      { exceeded: "Exceeded", breakOver: "00:06" },
      "Exceeded",
    );
    expect(facts.breakExceeded).toBe(answer === "refused");
    expect(facts.breakMinutes ?? 0).toBe(answer === "refused" ? 6 : 0);
    if (answer !== "refused") expect(facts.wfmBreak).toBe(6);
  }
  expect(
    effectiveDay(raw, undefined, {
      leave: "",
      wfmComment: "",
      tlComment: "waive",
    }).correction?.warning,
  ).toContain("target unclear");
});
it("uses effective leave everywhere, preserves owner records, keeps WFM text local and rolls back safely", () => {
  const db = openDb(":memory:");
  try {
    seedAgents(db, [
      [code, "Avery Sample"],
      ["99002", "Jordan Sample"],
    ]);
    const config = fixtureConfig();
    config.sources.attendance.enabled = true;
    saveSettings(db, { ...readSettings(db), absentDays: 1 });
    const source = fakePaste([
      { code, date, status: "NCNS" },
      { code: "99002", date, status: "NCNS" },
    ]);
    const privateAnswer = ["Synthetic", "WFM", "answer"].join(" ");
    const rows = source.attendance.map((row, i) => ({
      ...row,
      leave: i ? "UPL" : "Annual",
      wfmComment: privateAnswer,
    }));
    storeAttendancePaste(
      db,
      prepareAttendancePaste(rows, source.mtd, config, agentsOf(db)),
      today,
      today + "T10:00:00Z",
      21,
    );
    for (const agent of [code, "99002"])
      db.prepare(
        "INSERT INTO schedule_days VALUES (?,?,'15:45','Scheduled','15:45',?)",
      ).run(agent, date, today);
    refreshAttendanceRules(db, today, true);
    const model = dashboardData(db, config, today);
    expect(model.flags.filter((flag) => flag.kind === "absence")).toEqual([]);
    expect(model.agents.map((row) => row.counts.absences)).toEqual([0, 0]);
    expect(discrepanciesOf(db).filter((row) => row.ruleId === "D2")).toEqual(
      [],
    );
    const days = model.agents.map(
      (row) => row.calendar.find((day) => day.date === date)!.attendance!,
    );
    expect(days.map(breaksPerfectAttendance)).toEqual([false, true]);
    expect(JSON.stringify(exportBackup(db))).not.toContain(privateAnswer);
    db.prepare(
      "INSERT INTO attendance_corrections VALUES (?,?,'sick','Sick','Synthetic owner note')",
    ).run(code, date);
    const ownerBefore = db
      .prepare("SELECT * FROM attendance_corrections")
      .all();
    storeAttendancePaste(
      db,
      prepareAttendancePaste(rows, source.mtd, config, agentsOf(db)),
      today,
      today + "T11:00:00Z",
      21,
    );
    expect(db.prepare("SELECT * FROM attendance_corrections").all()).toEqual(
      ownerBefore,
    );
    expect(attendanceOf(db, { from: date, to: date }, code)[0]).toMatchObject({
      status: "Sick",
      effective: { rule: 1 },
    });
    db.prepare(
      "INSERT INTO status_label_mappings VALUES('synthetic leave','PTO')",
    ).run();
    saveSettings(db, { ...readSettings(db), ignoreMissingUnder: 5 });
    db.prepare("INSERT INTO attendance_exclusions VALUES('99002')").run();
    const saved = ownerBackup(db);
    restoreOwner(db, saved);
    expect(ownerBackup(db)).toEqual(saved);
    expect(() => rollbackBackup(db)).not.toThrow();
    expect(
      JSON.parse(
        db
          .prepare("SELECT value FROM owner_settings WHERE key='v2'")
          .pluck()
          .get() as string,
      ),
    ).not.toHaveProperty("ignoreMissingUnder");
  } finally {
    db.close();
  }
});
it("keeps Confirmed and repeated settled leave out of explanations", () => {
  for (const [raw, note] of [
    ["Active - Site", "Confirmed"],
    ["Annual", "Annual"],
  ]) {
    const row = {
      code,
      date,
      raw,
      status: map[raw.toLowerCase()],
      missing: "00:10",
    };
    const correction = {
      source: "sheet" as const,
      note,
      ...commentStatus(note, map, row.status),
    };
    expect(
      effectiveDay(row, correction, {
        leave: "",
        wfmComment: "",
        tlComment: note,
      }).correction,
    ).toBeUndefined();
  }
});

it("keeps one missing-agent item, preserves its comment, supports exclusion, and groups schedule review", () => {
  const db = openDb(":memory:");
  try {
    seedAgents(db, [
      [code, "Avery Sample"],
      ["99002", "Jordan Sample"],
      ["99003", "Riley Sample"],
    ]);
    const config = fixtureConfig();
    const source = fakePaste([{ code, date, missing: 3 }]);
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
    for (const person of [code, "99002", "99003"])
      db.prepare(
        "INSERT INTO schedule_days VALUES (?,?,'15:45','Scheduled','15:45',?)",
      ).run(person, date, today);
    refreshAttendanceRules(db, today, true);
    let absent = discrepanciesOf(db).filter(
      (row) => row.ruleId === "D1" && row.state === "open",
    );
    expect(absent).toHaveLength(2);
    const id = absent.find((row) => row.code === "99002")!.id;
    db.prepare(
      "UPDATE discrepancies SET tl_comment='Synthetic owner reason' WHERE id=?",
    ).run(id);
    const next = fakePaste([{ code, date: today, missing: 3 }]);
    storeAttendancePaste(
      db,
      prepareAttendancePaste(next.attendance, next.mtd, config, agentsOf(db)),
      today,
      today + "T11:00:00Z",
      21,
    );
    refreshAttendanceRules(db, today, true);
    absent = discrepanciesOf(db).filter(
      (row) =>
        row.ruleId === "D1" && row.state === "open" && row.code === "99002",
    );
    expect(absent).toHaveLength(1);
    expect(absent[0]).toMatchObject({
      id,
      tlComment: "Synthetic owner reason",
      missing: `Not in your paste since ${date}`,
    });
    db.prepare("INSERT INTO attendance_exclusions VALUES ('99002')").run();
    refreshAttendanceRules(db, today, true);
    expect(
      discrepanciesOf(db).filter(
        (row) =>
          row.ruleId === "D1" && row.state === "open" && row.code === "99002",
      ),
    ).toEqual([]);
    const before = dashboardData(db, config, today).agents[0].counts;
    expect(discrepanciesOf(db).some((row) => row.ruleId === "D4")).toBe(true);
    saveSettings(db, { ...readSettings(db), ignoreMissingUnder: 5 });
    expect(discrepanciesOf(db).filter((row) => row.ruleId === "D4")).toEqual(
      [],
    );
    expect(dashboardData(db, config, today).agents[0].counts).toEqual(before);
    for (const person of ["99002", "99003"])
      db.prepare(
        "INSERT INTO discrepancies(id,code,date,rule_id,missing,source) VALUES (?,? ,?,'D5','Not on schedule','roster')",
      ).run(person + "|D5", person, date);
    let grouped = discrepanciesOf(db).filter((row) => row.ruleId === "D5");
    expect(grouped).toHaveLength(1);
    expect(grouped[0].members).toHaveLength(2);
    db.prepare("INSERT INTO schedule_review_dismissals VALUES(1,?)").run(
      JSON.stringify(["99002", "99003"]),
    );
    expect(discrepanciesOf(db).filter((row) => row.ruleId === "D5")).toEqual(
      [],
    );
    db.prepare(
      "UPDATE discrepancies SET missing='Back on schedule' WHERE code='99003' AND rule_id='D5'",
    ).run();
    grouped = discrepanciesOf(db).filter((row) => row.members);
    expect(grouped).toHaveLength(1);
  } finally {
    db.close();
  }
});

it("keeps an empty-leave NCNS urgent and produces one LATER conflict item for real work", () => {
  const db = openDb(":memory:");
  try {
    seedAgents(db, [[code, "Avery Sample"]]);
    const config = fixtureConfig();
    saveSettings(db, { ...readSettings(db), absentDays: 1 });
    const source = fakePaste([{ code, date, status: "NCNS" }]);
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
    expect(dashboardData(db, config, today).flags).toContainEqual(
      expect.objectContaining({ kind: "absence", severity: "URGENT" }),
    );
    const half = source.attendance.map((row) => ({
      ...row,
      leave: "2nd Half Annual",
    }));
    storeAttendancePaste(
      db,
      prepareAttendancePaste(half, source.mtd, config, agentsOf(db)),
      today,
      today + "T10:30:00Z",
      21,
    );
    expect(
      dashboardData(db, config, today).flags.find(
        (flag) => flag.kind === "absence",
      )?.detail,
    ).toContain("half-day leave on file");
    const conflict = source.attendance.map((row) => ({
      ...row,
      leave: "Annual",
      login: "15:40",
      logout: "00:45",
    }));
    storeAttendancePaste(
      db,
      prepareAttendancePaste(conflict, source.mtd, config, agentsOf(db)),
      today,
      today + "T11:00:00Z",
      21,
    );
    const flags = dashboardData(db, config, today).flags;
    expect(
      flags.filter((flag) => flag.kind.startsWith("leave-worked")),
    ).toHaveLength(1);
    expect(
      flags.find((flag) => flag.kind.startsWith("leave-worked")),
    ).toMatchObject({
      severity: "LATER",
      reason: "Leave on file but worked. Check with WFM.",
    });
    expect(flags.some((flag) => flag.kind === "absence")).toBe(false);
  } finally {
    db.close();
  }
});

it("maps unknown leave once for the team and applies owner remapping to past days without rewriting source rows", () => {
  const db = openDb(":memory:");
  try {
    seedAgents(db, [[code, "Avery Sample"]]);
    const config = fixtureConfig();
    const source = fakePaste([
      { code, date, status: "NCNS" },
      { code, date: today, status: "NCNS" },
    ]);
    const rows = source.attendance.map((row) => ({
      ...row,
      leave: "Synthetic leave",
    }));
    storeAttendancePaste(
      db,
      prepareAttendancePaste(rows, source.mtd, config, agentsOf(db)),
      today,
      today + "T10:00:00Z",
      21,
    );
    const before = db.prepare("SELECT * FROM attendance_days").all();
    let model = dashboardData(db, config, today);
    expect(
      model.flags.filter((flag) => flag.kind === "status-map"),
    ).toHaveLength(1);
    expect(model.flags.some((flag) => flag.kind === "absence")).toBe(false);
    db.prepare(
      "INSERT INTO status_label_mappings VALUES('synthetic leave','PTO')",
    ).run();
    model = dashboardData(db, config, today);
    expect(model.flags.filter((flag) => flag.kind === "status-map")).toEqual(
      [],
    );
    expect(
      attendanceOf(db, { from: date, to: today }).every(
        (row) => row.status === "PTO",
      ),
    ).toBe(true);
    db.prepare("UPDATE status_label_mappings SET status='UPL'").run();
    expect(
      attendanceOf(db, { from: date, to: today }).every(
        (row) => row.status === "UPL",
      ),
    ).toBe(true);
    expect(db.prepare("SELECT * FROM attendance_days").all()).toEqual(before);
  } finally {
    db.close();
  }
});

it("does not mutate WFM input rows when excluding nonworking or half-day minutes", () => {
  for (const raw of ["Annual", "Terminated", "Active - Site"]) {
    const row = {
      code,
      date,
      raw,
      status: map[raw.toLowerCase()],
      missing: "00:30",
    };
    const original = { ...row };
    effectiveDay(row, undefined, {
      leave: raw === "Active - Site" ? "2nd Half Annual" : "",
      wfmComment: "",
    });
    expect(row).toEqual(original);
  }
});

it("preserves configured schedule meanings until an owner mapping overrides them and applies departures by date", () => {
  const db = openDb(":memory:");
  try {
    seedAgents(db, [[code, "Avery Sample"]]);
    db.prepare(
      "INSERT INTO schedule_days VALUES (?,?,'Annual','UPL',NULL,?)",
    ).run(code, date, today);
    expect(scheduleOf(db, { from: date, to: date })[0].status).toBe("UPL");
    db.prepare(
      "INSERT INTO status_label_mappings VALUES('annual','PTO')",
    ).run();
    expect(scheduleOf(db, { from: date, to: date })[0].status).toBe("PTO");
    db.prepare("INSERT INTO owner_departures VALUES(?,?,'Resigned')").run(
      code,
      date,
    );
    expect(agentsOf(db, date)[0].active).toBe(true);
    expect(agentsOf(db, today)[0].active).toBe(false);
    expect(
      db.prepare("SELECT active FROM agents WHERE code=?").pluck().get(code),
    ).toBe(1);
  } finally {
    db.close();
  }
});

it("excuses lateness only for first-half leave and ignores empty clocks", () => {
  const row = {
    code,
    date,
    raw: "Active - Site",
    status: "Present" as const,
    missing: null,
  };
  const late = (leave: string) =>
    dayFacts(
      effectiveDay(row, undefined, { leave, wfmComment: "" }),
      { lateness: "00:15" },
      "Exceeded",
    ).late;
  expect(late("1st Half Annual")).toBe(0);
  expect(late("2nd Half Annual")).toBe(15);
  expect(
    effectiveDay(row, undefined, {
      leave: "Annual",
      wfmComment: "",
      login: "00:00:00",
      logout: "00:00:00",
    }).effective?.conflict,
  ).toBe(false);
});

it("still raises an ambiguous no-show, keeps the roster check and never copies departures into source reads", () => {
  const db = openDb(":memory:");
  try {
    seedAgents(db, [
      [code, "Avery Sample"],
      ["99002", "Jordan Sample"],
    ]);
    const config = fixtureConfig();
    const source = fakePaste([{ code, date, status: "NCNS" }]);
    const rows = source.attendance.map((row) => ({
      ...row,
      tlComment: ["Sick", "or", "Annual"].join(" "),
    }));
    storeAttendancePaste(
      db,
      prepareAttendancePaste(rows, source.mtd, config, agentsOf(db)),
      today,
      today + "T10:00:00Z",
      21,
    );
    db.prepare(
      "INSERT INTO schedule_days VALUES (?,?,'15:45','Scheduled','15:45',?)",
    ).run(code, date, today);
    refreshAttendanceRules(db, today, true);
    expect(discrepanciesOf(db).some((row) => row.ruleId === "D2")).toBe(true);
    const stored = agentsOf(db, null)[1];
    db.prepare("INSERT INTO owner_departures VALUES('99002',?,'Resigned')").run(
      date,
    );
    expect(agentsOf(db, null)[1]).toEqual(stored);
    const inactive = { ...stored, code: "99008", active: false };
    const context = {
      agents: [inactive, { ...inactive, code: "99009" }],
      schedule: [],
      attendance: [],
      scheduleMembers: new Set(["99008", "99009"]),
      departedCodes: ["99009"],
      today,
      from: date,
      attendanceEnabled: false,
    };
    expect(d5(context).map((row) => row.code)).toEqual(["99008"]);
  } finally {
    db.close();
  }
});

it("starts a new missing-from-paste date after the agent has been back", () => {
  const db = openDb(":memory:");
  try {
    seedAgents(db, [
      [code, "Avery Sample"],
      ["99002", "Jordan Sample"],
    ]);
    const config = fixtureConfig();
    const sync = (day: string, codes: string[]) => {
      const source = fakePaste(codes.map((c) => ({ code: c, date: day })));
      storeAttendancePaste(
        db,
        prepareAttendancePaste(
          source.attendance,
          source.mtd,
          config,
          agentsOf(db),
        ),
        day,
        day + "T10:00:00Z",
        21,
      );
      refreshAttendanceRules(db, day, true);
    };
    sync("2026-11-23", [code]);
    sync("2026-11-24", [code, "99002"]);
    sync(date, [code]);
    expect(
      discrepanciesOf(db).filter(
        (row) => row.code === "99002" && row.state === "open",
      ),
    ).toMatchObject([{ missing: `Not in your paste since ${date}` }]);
  } finally {
    db.close();
  }
});
