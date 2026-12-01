import { afterAll, expect, it } from "vitest";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { openDb } from "../src/db/db.js";
import { coachingSchema } from "../src/v2/settings.js";
import {
  saveCoaching,
  undoOutsideCoaching,
} from "../src/v2/coachingRecords.js";
import { ownerBackup, restoreOwner } from "../src/v2/backup.js";
import { dashboardData } from "../src/v2/data.js";
import { coachingView } from "../src/v2/coaching.js";
import { seedAgents } from "../../fixtures/v2.js";
import { ownerBackup as ownerBackup5206f90 } from "./fixtures/ownerBackup5206f90.js";
import { seedTeam, teamConfig, TEAM_TODAY } from "../../fixtures/team.js";

const db = openDb(":memory:");
seedTeam(db);
afterAll(() => db.close());
const input = (source: "app" | "outside" = "app") =>
  coachingSchema.parse({
    code: "99105",
    date: TEAM_TODAY,
    type: "corrective",
    reasons: ["attendance"],
    evidence: [],
    whatHappened: "legacy",
    whatWasSaid: "",
    nextStep: "legacy",
    followUpDate: null,
    acknowledged: false,
    couldBeBetter: "Synthetic fact",
    wentWell: "Ownership",
    support: "SME session",
    actionItems: ["First", "Second"],
    topics: ["Punctuality"],
    source,
  });
it("migrates an old database additively and preserves old history exactly", () => {
  const dir = mkdtempSync(join(tmpdir(), "coaching-v2-"));
  try {
    const old = new Database(join(dir, "dashboard.db"));
    old.exec(readFileSync("server/src/db/schema.sql", "utf8"));
    old.exec("DROP TABLE coaching_details; DROP TABLE coaching_preferences;");
    old.exec(
      "INSERT INTO coachings(code,date,type,reasons,evidence,what_happened,what_was_said,next_step,acknowledged,created_at) VALUES ('99901','2026-11-22','corrective','[]','[]','Old fact','Old conversation','Old step',0,'2026-11-22T12:00:00Z')",
    );
    const before = old.prepare("SELECT * FROM coachings").get() as object;
    old.close();
    const migrated = openDb(dir);
    expect(migrated.pragma("user_version", { simple: true })).toBe(2);
    expect(migrated.prepare("SELECT * FROM coachings").get()).toEqual(before);
    seedAgents(migrated, [["99901", "Legacy Sample"]]);
    expect(
      coachingView(dashboardData(migrated, teamConfig(), TEAM_TODAY))
        .history[0],
    ).toMatchObject({
      whatHappened: "Old fact",
      whatWasSaid: "Old conversation",
      nextStep: "Old step",
      source: "app",
      objective: null,
      topics: [],
      updatedAt: null,
    });
    expect(migrated.prepare("SELECT * FROM coaching_details").all()).toEqual(
      [],
    );
    migrated.close();
    const prior = new Database(join(dir, "dashboard.db"));
    expect(
      prior
        .prepare("SELECT what_happened,what_was_said,next_step FROM coachings")
        .get(),
    ).toEqual({
      what_happened: "Old fact",
      what_was_said: "Old conversation",
      next_step: "Old step",
    });
    expect(() =>
      prior
        .prepare(
          "INSERT INTO coachings(code,date,type,reasons,evidence,what_happened,what_was_said,next_step,acknowledged,created_at) VALUES ('99901','2026-11-22','invalid','[]','[]','','','',0,'x')",
        )
        .run(),
    ).toThrow();
    prior.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it("maps template fields on save and edit and round-trips backups", () => {
  const id = saveCoaching(db, input());
  expect(
    db.prepare("SELECT * FROM coachings WHERE id=?").get(id),
  ).toMatchObject({
    what_happened: "Synthetic fact",
    what_was_said: "Ownership \u00b7 Support: SME session",
    next_step: "First; Second",
  });
  saveCoaching(
    db,
    { ...input(), couldBeBetter: "Edited fact", actionItems: [] },
    id,
  );
  expect(
    db.prepare("SELECT * FROM coachings WHERE id=?").get(id),
  ).toMatchObject({
    what_happened: "Edited fact",
    next_step: "\u2014",
  });
  expect(
    db
      .prepare("SELECT updated_at FROM coaching_details WHERE coaching_id=?")
      .get(id),
  ).toEqual({ updated_at: expect.any(String) });
  const backup = ownerBackup(db);
  restoreOwner(db, backup);
  expect(ownerBackup(db)).toEqual(backup);
});
it("counts only owner-entered coachings, both app and outside; QA never counts", () => {
  const snapshot = () => dashboardData(db, teamConfig(), TEAM_TODAY);
  const done = () =>
    snapshot().agents.find((a) => a.code === "99105")!.coachingDone;
  const before = done();
  saveCoaching(db, input("app"));
  const outside = saveCoaching(db, {
    ...input("outside"),
    couldBeBetter: "",
    actionItems: [],
  });
  expect(
    db.prepare("SELECT what_happened FROM coachings WHERE id=?").get(outside),
  ).toEqual({ what_happened: "Logged outside the app" });
  expect(done()).toBe(before + 2);
  db.prepare(
    "INSERT INTO qa_evaluations(code,date,score,form) VALUES ('99105',?,95,'Synthetic QA coaching')",
  ).run(TEAM_TODAY);
  expect(done()).toBe(before + 2);
  expect(
    coachingView(snapshot()).history.find((r) => r.id === outside)!
      .whatHappened,
  ).toBe("Logged outside the app");
});

import { coachingFacts, prepView } from "../src/v2/coaching.js";
import {
  coachingLists,
  topicMeasure,
  topicReason,
  removeFact,
  followUpPrefill,
  followUpDate,
} from "../src/v2/coachingTemplate.js";
import {
  readSettings,
  saveSettings,
  settingsSchema,
} from "../src/v2/settings.js";

it("uses all exact B3 fact formats, zero counts and counted-only incident dates", () => {
  const data = dashboardData(db, teamConfig(), TEAM_TODAY);
  const agent = data.agents.find((a) => a.code === "99101")!;
  const base = agent.calendar.flatMap((d) =>
    d.attendance ? [d.attendance] : [],
  )[0];
  agent.calendar = [
    {
      date: "2026-11-22",
      schedule: null,
      attendance: {
        ...base,
        date: "2026-11-22",
        status: "Present",
        raw: "Present",
        late: 65,
        missing: 70,
        breakExceeded: true,
        breakMinutes: 12,
        absence: null,
      },
    },
    {
      date: "2026-11-25",
      schedule: null,
      attendance: {
        ...base,
        date: "2026-11-25",
        status: "UPL",
        raw: "UPL",
        late: 0,
        missing: 0,
        breakExceeded: false,
        breakMinutes: null,
        absence: null,
      },
    },
    {
      date: "2026-11-26",
      schedule: null,
      attendance: {
        ...base,
        date: "2026-11-26",
        status: "Absent",
        raw: "NCNS",
        late: 0,
        missing: 0,
        breakExceeded: false,
        breakMinutes: null,
        absence: "NCNS",
      },
    },
  ] as typeof agent.calendar;
  const incident = {
    id: 99001,
    code: agent.code,
    date: "2026-11-22",
    cycle_start: data.cycle.from,
    start_time: null,
    end_time: null,
    duration: null,
    action: "",
    final_status: "",
    cascade_state: "cascaded",
    feedback_text: null,
  };
  agent.incidents = [
    { ...incident, kind: "breaks" },
    { ...incident, id: 99002, date: "2026-11-25", kind: "breaks" },
    {
      ...incident,
      id: 99003,
      date: "2026-11-26",
      kind: "breaks",
      final_status: "Waived",
    },
    { ...incident, id: 99004, kind: "roaming" },
  ] as typeof agent.incidents;
  agent.qaAverage = 92.5;
  agent.priorQaAverage = 90;
  const facts = coachingFacts(data, agent);
  expect(facts).toEqual({
    facts: {
      "Missed calls": "Missed calls.",
      "Handle time (AHT)": "Handle time (AHT).",
      "Call handling": "Call handling.",
      Punctuality:
        "Punctuality. 1 late incident (1:05 total lateness) this cycle.",
      "Missing time": "Missing time. 1:10 total missing this cycle.",
      "Break exceeding":
        "Break exceeding. Exceeded on 1 day (12 min over in total) this cycle.",
      "Break violation (first/last 30 min)":
        "Break violations. 2 this cycle: 22 Nov, 25 Nov.",
      "Roaming without break": "Roaming without break. 1 this cycle: 22 Nov.",
      "Absence / NCNS": "Absence. 1 UPL, 1 NCNS this cycle.",
    },
    qaFact: "QA average 92.5% this cycle (last cycle 90.0%).",
    suggestedTopics: coachingLists.couldBeBetter.slice(0, 6),
  });
  agent.calendar[0].attendance!.breakMinutes = null;
  expect(coachingFacts(data, agent).facts["Break exceeding"]).toBe(
    "Break exceeding. Exceeded on 1 day this cycle.",
  );
  agent.calendar = [];
  agent.incidents = [];
  agent.qaAverage = null;
  const zero = coachingFacts(data, agent);
  expect(zero.facts).toEqual({
    ...Object.fromEntries(
      coachingLists.couldBeBetter.slice(0, 6).map((t) => [t, t + "."]),
    ),
    "Missed calls": "Missed calls.",
    "Handle time (AHT)": "Handle time (AHT).",
    "Call handling": "Call handling.",
  });
  expect(zero.suggestedTopics).toEqual([]);
  expect(zero.qaFact).toBeNull();
});
it("reuses effective corrected/waived days for facts and prep preselection", () => {
  const data = dashboardData(db, teamConfig(), TEAM_TODAY);
  const a = data.agents.find((a) => a.code === "99101")!;
  const existing = a.calendar.flatMap((d) =>
    d.attendance ? [d.attendance] : [],
  )[0];
  a.calendar = [
    {
      date: existing.date,
      schedule: null,
      attendance: {
        ...existing,
        late: 0,
        missing: 0,
        breakExceeded: false,
        absence: null,
        status: "PTO",
        raw: "NCNS",
        wfmLate: 20,
        wfmMissing: 30,
      },
    },
  ] as typeof a.calendar;
  a.incidents = [];
  expect(coachingFacts(data, a).suggestedTopics).toEqual([]);
  expect(prepView(data, a.code)!.facts).toEqual(coachingFacts(data, a).facts);
});
it("preserves edited facts, sets only known reason/measure defaults and formats follow-up", () => {
  expect(removeFact("Punctuality.\nEdited fact", "Punctuality.")).toBe(
    "Edited fact",
  );
  expect(removeFact("Punctuality. Edited by owner", "Punctuality.")).toBe(
    "Punctuality. Edited by owner",
  );
  expect(
    [
      "Punctuality",
      "Missing time",
      "Break exceeding",
      "Ownership",
      "Custom",
    ].map(topicMeasure),
  ).toEqual(["lateness", "missing", "breaks", null, null]);
  expect(coachingLists.couldBeBetter.map(topicReason)).toEqual([
    "attendance",
    "attendance",
    "attendance",
    "attendance",
    "attendance",
    "attendance",
    "quality",
    "quality",
    "quality",
    "behaviour",
    "behaviour",
    "quality",
    "quality",
  ]);
  expect(topicReason("Custom")).toBeNull();
  expect(followUpDate("", 7)).toBe("");
  expect(followUpDate("2026-11-29", 7)).toBe("2026-12-06");
  expect(followUpPrefill("2026-11-22", "First; Second")).toBe(
    "This is a follow-up to our coaching on 11/22/2026, where the goal was: First; Second.",
  );
});
it("saves and reloads all six lists and followUpDays, including empty lists", () => {
  expect(settingsSchema.parse({}).coachingLists).toEqual(coachingLists);
  expect(settingsSchema.parse({}).followUpDays).toBe(7);
  const value = settingsSchema.parse({
    coachingLists: { ...coachingLists, couldBeBetter: ["Custom"], support: [] },
    followUpDays: 11,
  });
  saveSettings(db, value);
  expect(readSettings(db)).toEqual(value);
  expect(
    settingsSchema.safeParse({ ...value, followUpDays: 1.5 }).success,
  ).toBe(false);
});

import { coachingEmail } from "../src/v2/coachingEmail.js";
it("snapshots the exact subject and plain text email with fake TEAM details", () => {
  const email = coachingEmail(
    { name: "Avery Sample Person", code: "99901", account: "  Demo Account  " },
    {
      date: "2026-11-29",
      wentWell: "Ownership",
      couldBeBetter: "Synthetic fact",
      actionItems: ["First action", "Second action"],
      support: "SME session",
      expectations: "No repeat",
      followUpDate: "2026-12-06",
      whatWasSaid: "",
      whatHappened: "",
      nextStep: "",
    },
  );
  expect(email.subject).toBe(
    "Coaching Session Summary - Avery Sample - 99901 - 11/29",
  );
  expect(email.text).toMatchInlineSnapshot(`
    "Hi Avery,

    Please see below a summary of our coaching session.

    Coaching Template
    Coachee Name	Avery Sample Person (99901)
    Coaching Date	11/29/2026
    Account	Demo Account
    What went well	Ownership
    What could be better	Synthetic fact
    Action Items	1. First action
    2. Second action
    Support needed	SME session
    Expectations	No repeat
    Follow up Date	12/06/2026

    Best regards,"
  `);
  expect(email.html).toContain("1. First action<br>2. Second action");
  const safe = coachingEmail(
    { name: "Avery <Sample>", code: "99901", account: "Demo & test" },
    {
      date: "2026-11-29",
      wentWell: null,
      couldBeBetter: null,
      actionItems: null,
      support: null,
      expectations: null,
      followUpDate: null,
      whatWasSaid: "Legacy said",
      whatHappened: "<script>alert(1)</script>",
      nextStep: "Legacy step",
    },
  );
  expect(safe.html).not.toContain("<script>");
  expect(safe.html).toContain("&lt;script&gt;");
  expect(safe.text).toContain("Follow up Date\t\u2014");
});

import { coachingExport } from "../src/v2/documents.js";
import { ownerBackupSchema } from "../src/v2/backup.js";
it("exports every new coaching field and refuses non-string arrays on restore", () => {
  const view = coachingView(dashboardData(db, teamConfig(), TEAM_TODAY));
  const table = coachingExport(view.history);
  expect(table.headers.slice(-10)).toEqual([
    "Code",
    "Objective",
    "What went well",
    "What could be better",
    "Action items",
    "Support needed",
    "Expectations",
    "Topics",
    "Source",
    "Updated at",
  ]);
  expect(table.rows.every((row) => row.length === table.headers.length)).toBe(
    true,
  );
  const backup = ownerBackup(db);
  backup.coachingDetails[0].action_items = "[{}]";
  expect(ownerBackupSchema.safeParse(backup).success).toBe(false);
});

it("rollback backup: frozen 5206f90 ownerBackup succeeds after new-code coaching/details and preferences saves", () => {
  const directory = mkdtempSync(join(tmpdir(), "coaching-rollback-"));
  let current: ReturnType<typeof openDb> | undefined;
  try {
    current = openDb(directory);
    seedTeam(current);
    const originalColumns = current
      .prepare("PRAGMA table_info(coachings)")
      .all();
    const app = saveCoaching(current, input("app")),
      outside = saveCoaching(current, input("outside"));
    saveSettings(
      current,
      settingsSchema.parse({
        followUpDays: 12,
        coachingLists: {
          ...coachingLists,
          couldBeBetter: ["Custom synthetic topic"],
        },
      }),
    );
    saveCoaching(
      current,
      { ...input("outside"), couldBeBetter: "Updated synthetic fact" },
      outside,
    );
    expect(current.prepare("PRAGMA table_info(coachings)").all()).toEqual(
      originalColumns,
    );
    expect(
      current
        .prepare("SELECT sql FROM sqlite_master WHERE name='coachings'")
        .pluck()
        .get() as string,
    ).not.toContain("objective");
    const prior = ownerBackup5206f90(current);
    expect(prior.coachings.find((row) => row.id === app)).toMatchObject({
      what_happened: "Synthetic fact",
      next_step: "First; Second",
    });
    expect(prior.coachings.find((row) => row.id === outside)).toMatchObject({
      what_happened: "Updated synthetic fact",
    });
    expect(
      current
        .prepare("SELECT source FROM coaching_details WHERE coaching_id=?")
        .get(outside),
    ).toEqual({ source: "outside" });
    const backup = ownerBackup(current);
    expect(backup.coachingDetails).toHaveLength(2);
    restoreOwner(current, backup);
    expect(ownerBackup(current)).toEqual(backup);
    expect(readSettings(current).followUpDays).toBe(12);
    expect(ownerBackup5206f90(current)).toEqual(prior);
    const orphan = {
      ...backup,
      coachingDetails: [{ ...backup.coachingDetails[0], coaching_id: 99999 }],
    };
    expect(ownerBackupSchema.safeParse(orphan).success).toBe(false);
    expect(
      ownerBackupSchema.safeParse({
        ...backup,
        coachingDetails: [backup.coachingDetails[0], backup.coachingDetails[0]],
      }).success,
    ).toBe(false);
    const older = ownerBackupSchema.parse(prior);
    expect(older.coachingDetails).toEqual([]);
    expect(older.coachingPreferences).toEqual([]);
    restoreOwner(current, older);
    expect(current.prepare("SELECT * FROM coaching_details").all()).toEqual([]);
    expect(readSettings(current).followUpDays).toBe(7);
    expect(
      dashboardData(current, teamConfig(), TEAM_TODAY)
        .agents.find((row) => row.code === "99105")!
        .coaching.every((row) => row.source === "app"),
    ).toBe(true);
  } finally {
    current?.close();
    const target = join(directory, "dashboard.db");
    expect(target.startsWith(join(tmpdir(), "coaching-rollback-"))).toBe(true);
    rmSync(directory, { recursive: true, force: true });
  }
});
it("opens test/dev databases with former detail columns without altering coachings or crashing", () => {
  const directory = mkdtempSync(join(tmpdir(), "coaching-dev-"));
  let current: ReturnType<typeof openDb> | undefined;
  try {
    current = openDb(directory);
    for (const name of [
      "objective",
      "went_well",
      "could_be_better",
      "action_items",
      "support",
      "expectations",
      "topics",
      "updated_at",
    ])
      current.exec("ALTER TABLE coachings ADD COLUMN " + name + " TEXT");
    current.exec(
      "ALTER TABLE coachings ADD COLUMN source TEXT NOT NULL DEFAULT 'app'",
    );
    current.close();
    current = undefined;
    current = openDb(directory);
    seedTeam(current);
    const saved = saveCoaching(current, input("outside"));
    expect(
      ownerBackup(current).coachingDetails.find(
        (row) => row.coaching_id === saved,
      )!.source,
    ).toBe("outside");
    expect(
      dashboardData(current, teamConfig(), TEAM_TODAY)
        .agents.find((row) => row.code === "99105")!
        .coaching.find((row) => row.id === saved)!.source,
    ).toBe("outside");
  } finally {
    current?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
it("keeps legacy records app-entered when edited and saves/edits/undoes both tables atomically", () => {
  const current = openDb(":memory:");
  try {
    seedTeam(current);
    const legacy = (
      current.prepare("SELECT id FROM coachings LIMIT 1").get() as {
        id: number;
      }
    ).id;
    saveCoaching(current, input("outside"), legacy);
    expect(
      current
        .prepare("SELECT source FROM coaching_details WHERE coaching_id=?")
        .get(legacy),
    ).toEqual({ source: "app" });
    const id = saveCoaching(current, {
      ...input("outside"),
      followUpDate: "2026-12-03",
    });
    const before = ownerBackup(current);
    current.exec(
      "CREATE TEMP TRIGGER fail_details_insert BEFORE INSERT ON coaching_details BEGIN SELECT RAISE(ABORT,'Synthetic detail failure'); END",
    );
    expect(() => saveCoaching(current, input())).toThrow(
      "Synthetic detail failure",
    );
    expect(ownerBackup(current)).toEqual(before);
    expect(() =>
      saveCoaching(
        current,
        {
          ...input(),
          couldBeBetter: "Attempted edit",
          followUpDate: "2026-12-03",
        },
        id,
      ),
    ).toThrow("Synthetic detail failure");
    expect(ownerBackup(current)).toEqual(before);
    current.exec(
      "DROP TRIGGER fail_details_insert; CREATE TEMP TRIGGER fail_follow_delete BEFORE DELETE ON coaching_followups BEGIN SELECT RAISE(ABORT,'Synthetic follow-up failure'); END",
    );
    expect(() => undoOutsideCoaching(current, id)).toThrow(
      "Synthetic follow-up failure",
    );
    expect(ownerBackup(current)).toEqual(before);
    current.exec("DROP TRIGGER fail_follow_delete");
    expect(undoOutsideCoaching(current, id)).toBe(true);
    expect(
      current
        .prepare("SELECT 1 FROM coaching_details WHERE coaching_id=?")
        .get(id),
    ).toBeUndefined();
    expect(
      current
        .prepare("SELECT 1 FROM coaching_followups WHERE coaching_id=?")
        .get(id),
    ).toBeUndefined();
    expect(
      current.prepare("SELECT 1 FROM coachings WHERE id=?").get(id),
    ).toBeUndefined();
  } finally {
    current.close();
  }
});
it("excludes every shout-out-allowed absence status and counts only disqualifying absences", () => {
  const model = dashboardData(db, teamConfig(), TEAM_TODAY),
    agent = model.agents[0];
  const base = agent.calendar.flatMap((row) =>
    row.attendance ? [row.attendance] : [],
  )[0];
  agent.incidents = [];
  const day = (
    status: typeof base.status,
    raw = status as string,
    absence: typeof base.absence = null,
  ) => ({
    date: "2026-11-22",
    schedule: null,
    attendance: {
      ...base,
      date: "2026-11-22",
      status,
      raw,
      absence,
      late: 0,
      missing: 0,
      breakExceeded: false,
      breakMinutes: null,
    },
  });
  for (const status of ["Sick", "PTO", "Public Holiday", "Off Day"] as const) {
    agent.calendar = [day(status)] as typeof agent.calendar;
    expect(coachingFacts(model, agent).facts["Absence / NCNS"]).toBe(
      "Absence / NCNS.",
    );
    expect(coachingFacts(model, agent).suggestedTopics).not.toContain(
      "Absence / NCNS",
    );
    expect(
      prepView(model, agent.code)!.sections.find(
        (row) => row.title === "Absences",
      )!.summary,
    ).toBe("No absence recorded.");
  }
  agent.calendar = [
    day("UPL"),
    day("Absent", "NCNS", "NCNS"),
  ] as typeof agent.calendar;
  expect(coachingFacts(model, agent).facts["Absence / NCNS"]).toBe(
    "Absence. 1 UPL, 1 NCNS this cycle.",
  );
  expect(coachingFacts(model, agent).suggestedTopics).toContain(
    "Absence / NCNS",
  );
  for (const status of [
    "Casual",
    "Absent",
    "1st Half Forced UPL",
    "2nd Half UPL",
  ] as const) {
    agent.calendar = [day(status)] as typeof agent.calendar;
    expect(coachingFacts(model, agent).suggestedTopics).toContain(
      "Absence / NCNS",
    );
  }
});
it.each([1, 2])(
  "pluralizes late incidents, exceeded days and break violations for %i",
  (count) => {
    const model = dashboardData(db, teamConfig(), TEAM_TODAY),
      agent = model.agents[0];
    const base = agent.calendar.flatMap((row) =>
      row.attendance ? [row.attendance] : [],
    )[0];
    agent.calendar = Array.from({ length: count }, (_, i) => ({
      date: "2026-11-" + (22 + i),
      schedule: null,
      attendance: {
        ...base,
        date: "2026-11-" + (22 + i),
        late: 1,
        missing: 0,
        status: "Present",
        absence: null,
        breakExceeded: true,
        breakMinutes: 1,
      },
    })) as typeof agent.calendar;
    agent.incidents = Array.from({ length: count }, (_, i) => ({
      id: 99001 + i,
      code: agent.code,
      date: "2026-11-" + (22 + i),
      kind: "breaks",
      final_status: "",
    })) as typeof agent.incidents;
    const facts = coachingFacts(model, agent).facts;
    expect(facts.Punctuality).toBe(
      "Punctuality. " +
        count +
        " late incident" +
        (count === 1 ? "" : "s") +
        " (0:0" +
        count +
        " total lateness) this cycle.",
    );
    expect(facts["Break exceeding"]).toBe(
      "Break exceeding. Exceeded on " +
        count +
        " day" +
        (count === 1 ? "" : "s") +
        " (" +
        count +
        " min over in total) this cycle.",
    );
    expect(facts["Break violation (first/last 30 min)"]).toBe(
      "Break violation" +
        (count === 1 ? "" : "s") +
        ". " +
        count +
        " this cycle: " +
        (count === 1 ? "22 Nov" : "22 Nov, 23 Nov") +
        ".",
    );
  },
);
it.each(["done", "kept", "not kept"])(
  "preserves %s follow-up dates and refuses clearing/changing them atomically",
  (state) => {
    const current = openDb(":memory:");
    try {
      const body = { ...input(), followUpDate: "2026-12-03" };
      const id = saveCoaching(current, body);
      current
        .prepare("UPDATE coaching_followups SET state=? WHERE coaching_id=?")
        .run(state, id);
      const before = ownerBackup(current);
      for (const followUpDate of [null, "2026-12-04"]) {
        expect(() =>
          saveCoaching(
            current,
            { ...body, followUpDate, couldBeBetter: "Attempted change" },
            id,
          ),
        ).toThrow("This follow-up already has an outcome");
        expect(ownerBackup(current)).toEqual(before);
      }
      saveCoaching(current, { ...body, couldBeBetter: "Allowed edit" }, id);
      expect(
        current
          .prepare(
            "SELECT date,state FROM coaching_followups WHERE coaching_id=?",
          )
          .get(id),
      ).toEqual({ date: "2026-12-03", state });
      current
        .prepare(
          "UPDATE coaching_followups SET state='open' WHERE coaching_id=?",
        )
        .run(id);
      saveCoaching(current, { ...body, followUpDate: "2026-12-04" }, id);
      expect(
        current
          .prepare("SELECT date FROM coaching_followups WHERE coaching_id=?")
          .get(id),
      ).toEqual({ date: "2026-12-04" });
      saveCoaching(current, { ...body, followUpDate: null }, id);
      expect(
        current
          .prepare("SELECT * FROM coaching_followups WHERE coaching_id=?")
          .get(id),
      ).toBeUndefined();
    } finally {
      current.close();
    }
  },
);

import {
  exportBackup,
  parseBackup,
  previewBackup,
  restoreBackup,
} from "../src/backup/data.js";
it("previews each detail by coaching_id and restores the full backup with FK ordering", () => {
  const current = openDb(":memory:");
  try {
    seedTeam(current);
    const one = saveCoaching(current, input()),
      two = saveCoaching(current, input("outside"));
    const file = parseBackup(Buffer.from(exportBackup(current)));
    current
      .prepare(
        "UPDATE coaching_details SET could_be_better='Synthetic changed detail' WHERE coaching_id IN (?,?)",
      )
      .run(one, two);
    const preview = previewBackup(current, file);
    expect(preview.changes.owner).toEqual({ added: 0, updated: 2, removed: 0 });
    restoreBackup(current, file, preview.token);
    expect(ownerBackup(current)).toEqual(file.owner);
  } finally {
    current.close();
  }
});

it("validates both settings parts first and rolls back either write failure", () => {
  const current = openDb(":memory:");
  try {
    const initial = settingsSchema.parse({
      missingDays: 3,
      missingWindowDays: 5,
      followUpDays: 7,
    });
    saveSettings(current, initial);
    const rows = () => ({
      legacy: current.prepare("SELECT * FROM owner_settings").all(),
      preferences: current.prepare("SELECT * FROM coaching_preferences").all(),
    });
    const before = rows();
    for (const pair of [
      { missingDays: 3, missingWindowDays: null },
      { missingDays: null, missingWindowDays: 5 },
    ]) {
      expect(() =>
        saveSettings(current, { ...initial, ...pair, followUpDays: 19 }),
      ).toThrow("Set both missing days and its window");
      expect(rows()).toEqual(before);
    }
    expect(() =>
      saveSettings(current, { ...initial, missingDays: 4, followUpDays: 1.5 }),
    ).toThrow();
    expect(rows()).toEqual(before);
    for (const table of ["owner_settings", "coaching_preferences"]) {
      current.exec(
        "CREATE TEMP TRIGGER fail_settings BEFORE INSERT ON " +
          table +
          " BEGIN SELECT RAISE(ABORT,'Synthetic settings failure'); END",
      );
      expect(() =>
        saveSettings(current, { ...initial, missingDays: 4, followUpDays: 19 }),
      ).toThrow("Synthetic settings failure");
      expect(rows()).toEqual(before);
      current.exec("DROP TRIGGER fail_settings");
    }
    saveSettings(current, { ...initial, missingDays: 4, followUpDays: 19 });
    expect(readSettings(current)).toMatchObject({
      missingDays: 4,
      missingWindowDays: 5,
      followUpDays: 19,
    });
  } finally {
    current.close();
  }
});
