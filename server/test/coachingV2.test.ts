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
