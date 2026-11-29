import { afterAll, expect, it } from "vitest";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { openDb } from "../src/db/db.js";
import { coachingSchema } from "../src/v2/settings.js";
import { saveCoaching } from "../src/v2/coachingRecords.js";
import { ownerBackup, restoreOwner } from "../src/v2/backup.js";
import { dashboardData } from "../src/v2/data.js";
import { coachingView } from "../src/v2/coaching.js";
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
    old.exec(
      "INSERT INTO coachings(code,date,type,reasons,evidence,what_happened,what_was_said,next_step,acknowledged,created_at) VALUES ('99901','2026-11-22','corrective','[]','[]','Old fact','Old conversation','Old step',0,'2026-11-22T12:00:00Z')",
    );
    const before = old.prepare("SELECT * FROM coachings").get() as object;
    old.close();
    const migrated = openDb(dir);
    expect(migrated.pragma("user_version", { simple: true })).toBe(2);
    expect(migrated.prepare("SELECT * FROM coachings").get()).toMatchObject({
      ...before,
      objective: null,
      topics: null,
      source: "app",
      updated_at: null,
    });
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
    updated_at: expect.any(String),
  });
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
      Punctuality:
        "Punctuality. 1 late incidents (1:05 total lateness) this cycle.",
      "Missing time": "Missing time. 1:10 total missing this cycle.",
      "Break exceeding":
        "Break exceeding. Exceeded on 1 days (12 min over in total) this cycle.",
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
    "Break exceeding. Exceeded on 1 days this cycle.",
  );
  agent.calendar = [];
  agent.incidents = [];
  agent.qaAverage = null;
  const zero = coachingFacts(data, agent);
  expect(Object.values(zero.facts)).toEqual(
    coachingLists.couldBeBetter.slice(0, 6).map((t) => t + "."),
  );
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
  backup.coachings[0].action_items = "[{}]";
  expect(ownerBackupSchema.safeParse(backup).success).toBe(false);
});
