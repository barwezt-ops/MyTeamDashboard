import { expect, it } from "vitest";
import { openDb } from "../src/db/db.js";
import { seedTeam, teamConfig, TEAM_TODAY } from "../../fixtures/team.js";
import { seedCalls, reportCallTargets } from "../../fixtures/calls.js";
import {
  appendCallChoices,
  callTopics,
  callActions,
} from "../src/v2/callPreferences.js";
import {
  readSettings,
  saveSettings,
  settingsSchema,
} from "../src/v2/settings.js";
import { topicReason } from "../src/v2/coachingTemplate.js";
import { dashboardData } from "../src/v2/data.js";
import { coachingFacts, coachingView } from "../src/v2/coaching.js";
import { callAutoFacts } from "../src/v2/callWording.js";
import { ownerBackup, restoreOwner } from "../src/v2/backup.js";
import { ownerBackup as rollbackBackup } from "./fixtures/ownerBackup7f9016c.js";
it("defaults targets off, saves preferences separately, validates pairs/rates/minima atomically and survives rollback backup", () => {
  const db = openDb(":memory:");
  try {
    const initial = readSettings(db);
    expect(initial.callTargets).toEqual({
      ahtGreenMax: null,
      ahtRedMin: null,
      missGreenMax: null,
      missRedMin: null,
    });
    expect(initial).toMatchObject({
      callMinDays: 5,
      callMinCalls: 50,
      breakAllowanceMin: null,
    });
    saveSettings(db, {
      ...initial,
      callTargets: reportCallTargets,
      breakAllowanceMin: 60,
    });
    expect(readSettings(db).callTargets).toEqual(reportCallTargets);
    const legacy = JSON.parse(
      db.prepare("SELECT value FROM owner_settings").pluck().get() as string,
    );
    expect(legacy).not.toHaveProperty("callTargets");
    expect(() => rollbackBackup(db)).not.toThrow();
    const saved = ownerBackup(db);
    expect(saved.callPreferences).toHaveLength(1);
    for (const patch of [
      { callTargets: { ...reportCallTargets, ahtRedMin: null } },
      { callTargets: { ...reportCallTargets, ahtGreenMax: 301 } },
      { callTargets: { ...reportCallTargets, missRedMin: 5 } },
      { callMinDays: 0 },
      { callMinCalls: 1.5 },
      { breakAllowanceMin: -1 },
    ]) {
      expect(() =>
        saveSettings(db, { ...readSettings(db), ...patch }),
      ).toThrow();
      expect(ownerBackup(db)).toEqual(saved);
    }
    db.exec(
      "CREATE TRIGGER fail_call_prefs BEFORE UPDATE ON call_preferences BEGIN SELECT RAISE(FAIL,'synthetic failure'); END;",
    );
    expect(() =>
      saveSettings(db, { ...readSettings(db), coachingTarget: 3 }),
    ).toThrow("synthetic failure");
    expect(ownerBackup(db)).toEqual(saved);
    db.exec("DROP TRIGGER fail_call_prefs");
    restoreOwner(db, saved);
    expect(ownerBackup(db)).toEqual(saved);
    expect(readSettings(db).callTargets).toEqual(reportCallTargets);
  } finally {
    db.close();
  }
});
it("appends new topics/actions once to saved custom lists, preserving order and later owner removals", () => {
  const db = openDb(":memory:");
  try {
    const base = settingsSchema.parse({});
    const custom = {
      ...base.coachingLists,
      couldBeBetter: ["Custom topic", "Missed calls"],
      actionItems: ["Custom action", callActions[0]],
    };
    db.prepare("INSERT INTO coaching_preferences(id,value) VALUES(1,?)").run(
      JSON.stringify({ coachingLists: custom, followUpDays: 9 }),
    );
    const next = readSettings(db);
    expect(next.coachingLists.couldBeBetter).toEqual([
      "Custom topic",
      ...callTopics,
    ]);
    expect(next.coachingLists.actionItems).toEqual([
      "Custom action",
      ...callActions,
    ]);
    expect(appendCallChoices(next.coachingLists)).toEqual(next.coachingLists);
    saveSettings(db, next);
    expect(readSettings(db)).toEqual(next);
    saveSettings(db, {
      ...next,
      coachingLists: { ...next.coachingLists, couldBeBetter: ["Custom topic"] },
    });
    expect(readSettings(db).coachingLists.couldBeBetter).toEqual([
      "Custom topic",
    ]);
    expect(callTopics.map(topicReason)).toEqual(["quality", "quality"]);
  } finally {
    db.close();
  }
});
it("generates neutral coaching-cycle facts and suggests only red phone topics", () => {
  const db = openDb(":memory:");
  try {
    seedTeam(db);
    seedCalls(db);
    const data = dashboardData(db, teamConfig(), TEAM_TODAY),
      agent = data.agents.find((a) => a.code === "99101")!;
    const facts = coachingFacts(data, agent);
    expect(facts.facts["Missed calls"]).toBe(
      "Missed calls. 18 missed this cycle (10.7%), about 1 in 9.",
    );
    expect(facts.facts["Handle time (AHT)"]).toBe(
      "Handle time. 6:43 per call this cycle vs 4:44 for WH / BH.",
    );
    expect(facts.facts["Call handling"]).toBe(
      "Calls. 150 answered, 10.7% missed, AHT 6:43 this cycle.",
    );
    expect(facts.suggestedTopics).toEqual(expect.arrayContaining(callTopics));
    const early = data.agents.find((a) => a.code === "99103")!,
      onTrack = data.agents.find((a) => a.code === "99102")!;
    expect(coachingFacts(data, early).facts).toMatchObject({
      "Missed calls": "Missed calls.",
      "Handle time (AHT)": "Handle time (AHT).",
      "Call handling": "Call handling.",
    });
    expect(
      coachingView(data).agents.find((a) => a.code === onTrack.code)!
        .suggestedTopics,
    ).not.toEqual(expect.arrayContaining(callTopics));
    const zero = callAutoFacts(
      { ...agent.calls.metrics, missRate: 0, missed: 0, oneIn: null },
      240,
      "the team",
      true,
    );
    expect(Object.values(zero).join(" ")).not.toMatch(/Infinity|NaN/);
  } finally {
    db.close();
  }
});
