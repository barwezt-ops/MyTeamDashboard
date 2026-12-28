import { afterEach, beforeEach, expect, it } from "vitest";
import { demoRule } from "../../fixtures/kpi.js";
import { seedCalls } from "../../fixtures/calls.js";
import { seedTeam, teamConfig, TEAM_TODAY } from "../../fixtures/team.js";
import {
  fixtureConfig,
  seedAgents,
  seedAttendance,
  type FakeDay,
} from "../../fixtures/v2.js";
import { openDb } from "../src/db/db.js";
import type { Db } from "../src/db/db.js";
import {
  kpiPreferences,
  kpiSchema,
  mprRecords,
  mprSchema,
  saveKpi,
  saveMpr,
  type KpiRule,
} from "../src/db/kpi.js";
import { record } from "../src/db/journal.js";
import { saveFollowup } from "../src/db/followup.js";
import { stillCurrent } from "../src/v2/actions.js";
import { ownerBackup, restoreOwner } from "../src/v2/backup.js";
import { dashboardData } from "../src/v2/data.js";
import {
  agentKpi,
  kpiConflicts,
  kpiRisk,
  kpiView,
  metricText,
} from "../src/v2/kpi.js";
import { mprDraft, mprEmail, mprList } from "../src/v2/mpr.js";
import { payrollView } from "../src/v2/payroll.js";

const code = "99001";
const today = "2026-12-10";
const config = fixtureConfig();
config.sources.attendance.enabled = true;
let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
  seedAgents(db, [
    [code, "Avery Sample"],
    ["99002", "Jordan Sample"],
  ]);
});
afterEach(() => void db.close());

/** Consecutive days from the start of the cycle. */
const load = (days: Partial<FakeDay>[]) =>
  seedAttendance(
    db,
    days.map((day, i) => ({
      code,
      date: `2026-11-${21 + i}`,
      ...day,
    })),
    today,
  );
const data = () => dashboardData(db, config, today);
const kpi = (rule: Partial<KpiRule> = {}) =>
  agentKpi(
    data().agents.find((row) => row.code === code)!,
    [{ ...demoRule, ...rule }],
  )!;
const qa = (score: number) =>
  db
    .prepare(
      "INSERT INTO qa_evaluations(code,date,score,form) VALUES (?,'2026-11-24',?,'Sample form')",
    )
    .run(code, score);

it("ships without rules and covers only the accounts the owner lists", () => {
  load([{ late: 5 }]);
  expect(kpiPreferences(db)).toEqual({ rules: [] });
  expect(kpiRisk(data(), [])).toBeNull();
  expect(kpiView(data(), []).rows.map((row) => row.level)).toEqual([
    "none",
    "none",
  ]);
  const other = { ...demoRule, accounts: ["Other account"] };
  expect(kpiView(data(), [other]).rows[0].kpi).toBeNull();
  expect(kpi({ accounts: [" support "] }).rule).toBe("Demo support");
  expect(
    kpiSchema.safeParse({ rules: [demoRule, { ...demoRule, name: "Twice" }] })
      .success,
  ).toBe(false);
});

it("steps through lateness, warning before a loss", () => {
  const late = (n: number) => {
    db.prepare("DELETE FROM attendance_days").run();
    db.prepare("DELETE FROM attendance_paste_details").run();
    load(Array.from({ length: 7 }, (_, i) => ({ late: i < n ? 5 : 0 })));
    const { level, facts } = kpi({ qaTiers: [], targets: [] });
    return [level, facts.lateness.hint];
  };
  expect(late(1)).toEqual(["ok", ""]);
  expect(late(2)).toEqual(["close", "number 3: 10% off"]);
  expect(late(3)).toEqual([
    "cut",
    "10% off · number 6: full KPI lost, HR meeting",
  ]);
  expect(late(6)).toEqual(["lost", "full KPI lost, HR meeting"]);
});

it("pays quality by tier, rounded the way it is shown", () => {
  load([{}]);
  const quality = (score: number) => {
    db.prepare("DELETE FROM qa_evaluations").run();
    qa(score);
    const { level, facts } = kpi({ targets: [] });
    return [level, facts.quality.hint];
  };
  expect(kpi().facts.quality.value).toBe("No QA yet");
  expect(quality(94.96)).toEqual(["ok", "pays 100%"]);
  expect(quality(94.9)).toEqual(["below", "pays 60%, 95% pays 100%"]);
  expect(quality(86.9)).toEqual(["cut", "pays 0%, 87% pays 20%"]);
});

it("counts breaks after the grace and leave without ignored kinds", () => {
  load([
    { breakExceeded: true, breakMinutes: 15 },
    { breakExceeded: true, breakMinutes: 10 },
  ]);
  expect(kpi().facts.breaks).toEqual({
    value: "25m over",
    hint: "past the 20m grace · at 1h 0m: 5% off",
    level: "close",
  });
  const away: Partial<FakeDay>[] = [
    {},
    {},
    { status: "Casual" },
    { status: "Sick" },
  ];
  load(away);
  expect(kpi().facts.leave).toMatchObject({
    value: "1 Sick, 1 Casual",
    level: "close",
  });
  away.push({ status: "Annual" });
  load(away);
  expect(kpi().facts.leave).toEqual({
    value: "1 Sick, 1 Casual, 1 Annual",
    hint: "paid for 19 of 22 days",
    level: "cut",
  });
  load([...away, { status: "NCNS" }, { status: "UPL" }]);
  expect(kpi().facts.leave).toMatchObject({
    hint: "4 unplanned: full KPI lost",
    level: "lost",
  });
  expect(kpi({ ignoreLeave: ["ncns", "upl"] }).facts.leave.level).toBe("cut");
});

it("checks phone targets and says when a metric has no data", () => {
  const team = openDb(":memory:");
  seedTeam(team);
  seedCalls(team);
  const rule: KpiRule = {
    ...demoRule,
    targets: [...demoRule.targets, { metric: "hold", max: 60, weight: null }],
  };
  const view = kpiView(dashboardData(team, teamConfig(), TEAM_TODAY), [rule]);
  const phone = (name: string) =>
    view.rows.find((row) => row.code === name)!.kpi!;
  expect(phone("99102").facts.phone).toMatchObject({
    value: "2 of 2 met",
    level: "ok",
  });
  expect(phone("99101").facts.phone).toEqual({
    value: "AHT 403s, Missed calls 10.7%",
    hint: "target 280s, 4%",
    level: "below",
  });
  expect(phone("99102").targets[2]).toMatchObject({
    text: "no data",
    met: null,
  });
  expect(phone("99105").facts.phone.value).toBe("No phone data");
  expect(view.notes).toEqual([
    "Demo support: Part-time agents are not prorated.",
    "Demo support: hold time is not in the phone data.",
  ]);
  // The worst standing comes first.
  expect(view.rows[0].level).not.toBe("ok");
  const settings = dashboardData(team, teamConfig(), TEAM_TODAY).settings;
  expect(
    kpiConflicts(
      [{ ...demoRule, targets: [{ metric: "miss", max: 3, weight: null }] }],
      {
        ...settings,
        qaBelow: 80,
      },
    ),
  ).toHaveLength(2);
  team.close();
});

it("keeps a decimal where whole seconds would hide a missed target", () => {
  expect(metricText("asa", 7.3)).toBe("7.3s");
  expect(metricText("asa", 7)).toBe("7s");
  expect(metricText("aht", 260.4)).toBe("260s");
  expect(metricText("miss", 2.54)).toBe("2.5%");
});

it("lists the days payroll would still count against the agent", () => {
  load([
    { late: 12 },
    { late: 20, tlComment: "Please waive lateness" },
    { missing: 30 },
    { status: "NCNS", tlComment: "Please mark as Annual" },
    { breakExceeded: true, breakMinutes: 9 },
  ]);
  record(db, [
    {
      table: "day_overrides",
      key: { code, date: "2026-11-23" },
      row: {
        code,
        date: "2026-11-23",
        late: 0,
        missing: 1,
        brk: 0,
        absence: 0,
        half: "",
        shift_start: "",
        shift_end: "",
        reason: "Approved leave",
        note: "private words",
        facts: "{}",
      },
      kind: "not-an-issue",
    },
  ]);
  const view = payrollView(db, config, data());
  const row = view.rows.find((item) => item.code === code)!;
  expect(row).toMatchObject({
    worked: 4,
    lateCount: 1,
    own: { late: 12, missing: 0, break: 9 },
    wfm: { late: 32, missing: 30, break: 9 },
    leave: "1 Annual",
  });
  expect(
    row.open.map((day) => [day.date, day.wfm, day.yours, day.state]),
  ).toEqual([
    [
      "2026-11-22",
      expect.stringContaining("20m late"),
      "Waive lateness",
      "Waiting",
    ],
    [
      "2026-11-23",
      expect.stringContaining("30m missing"),
      "Not an issue",
      "Not sent to WFM",
    ],
    ["2026-11-24", "NCNS", "Annual", "Waiting"],
  ]);
  expect(view.openTable.rows).toHaveLength(3);
  // Comments and notes never reach a copied table.
  expect(JSON.stringify(view)).not.toMatch(/Please|private/);
});

it("drafts the review email from the facts and remembers what was typed", () => {
  load([
    { late: 5 },
    { late: 10 },
    { missing: 61.5 },
    { breakExceeded: true, breakMinutes: 80 },
    { status: "Sick" },
  ]);
  qa(91);
  const draft = mprDraft(
    data(),
    code,
    [demoRule],
    mprRecords(db),
    "Demo Lead",
  )!;
  expect(draft).toMatchObject({
    month: "December",
    facts: {
      worked: "4",
      missing: "1:01:30",
      breaks: "1:20:00 across 1 incident",
      lateness: "0:15:00 across 2 incidents",
    },
    draft: { kpi: "", quality: "24% / 40%", performance: "" },
  });
  expect(draft.draft.points.split("\n")).toHaveLength(5);
  const email = mprEmail(
    draft,
    {
      ...draft.draft,
      kpi: "85%",
      performance: "55% / 60%",
      points: "One\n\nTwo <b>",
    },
    "2026-12-23",
    true,
  );
  expect(email.subject).toBe("MPR - DEC - Avery Sample (99001) - Updated");
  expect(email.text).toContain("Hi Avery,");
  expect(email.text).toContain("Review Period: December Cycle");
  expect(email.text).toContain("Date: 12/23/2026");
  expect(email.text).toContain(
    "Quality / Performance: Quality 24% / 40% | Performance 55% / 60%",
  );
  expect(email.text).toContain("2. Two <b>");
  expect(email.html).toContain("2. Two &lt;b&gt;");

  const saved = mprSchema.parse({ kpi: "85%", doneOn: "2026-12-10" });
  saveMpr(db, code, "2026-11-21", saved);
  expect(mprList(data(), mprRecords(db)).rows[0]).toMatchObject({
    code,
    started: true,
    doneOn: "2026-12-10",
    kpi: "85%",
  });
  // Next month's review shows this one's result.
  const next = dashboardData(db, config, "2027-01-05");
  expect(mprList(next, mprRecords(db)).rows[0]).toMatchObject({
    started: false,
    lastKpi: "85%",
  });
});

it("keeps rules and reviews in backups", () => {
  saveKpi(db, { rules: [demoRule] });
  saveMpr(db, code, "2026-11-21", mprSchema.parse({ kpi: "90%" }));
  const backup = ownerBackup(db);
  const other = openDb(":memory:");
  restoreOwner(other, backup);
  expect(kpiPreferences(other).rules).toEqual([demoRule]);
  expect(mprRecords(other).get(code + "|2026-11-21")?.kpi).toBe("90%");
  // A backup from before these existed leaves them alone.
  restoreOwner(other, {
    ...backup,
    kpiPreferences: undefined,
    mprRecords: undefined,
  });
  expect(kpiPreferences(other).rules).toHaveLength(1);
  other.close();
});

it("keeps closed cycles and leavers off the Review list", () => {
  const items = [
    { code, date: "2026-11-02", members: undefined },
    { code, date: "2026-11-24", members: undefined },
    { code: "99002", date: "2026-11-24", members: undefined },
  ];
  db.prepare("UPDATE agents SET active=0 WHERE code='99002'").run();
  const listed = (on: string) =>
    items.filter(stillCurrent(db, config, on)).map((row) => row.date);
  // The last cycle stays until its closing days are over or it is closed.
  expect(listed("2026-11-24")).toEqual(["2026-11-02", "2026-11-24"]);
  expect(listed("2026-11-28")).toEqual(["2026-11-24"]);
  saveFollowup(db, { closedCycle: "2026-11-21" });
  expect(listed("2026-11-24")).toEqual(["2026-11-24"]);
  const team = { code: "99002", date: "2026-01-01", members: [] };
  expect(stillCurrent(db, config, "2026-11-28")(team)).toBe(true);
});
