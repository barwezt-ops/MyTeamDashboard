import { expect, it } from "vitest";
import { openDb } from "../src/db/db.js";
import { seedTeam, teamConfig, TEAM_TODAY } from "../../fixtures/team.js";
import { dashboardData } from "../src/v2/data.js";
import { profileView } from "../src/v2/profile.js";
import { homeView } from "../src/v2/home.js";
import { teamView } from "../src/v2/team.js";
import {
  callCandidates,
  callShiftSeconds,
  phoneRange,
  callsView,
} from "../src/v2/calls.js";
import {
  callMetrics,
  compareCalls,
  defaultCallSettings,
} from "../src/v2/callMetrics.js";
import {
  callNumbers,
  storeCallDays,
  type CallDay,
} from "../src/v2/callSource.js";
const rows: CallDay[] = Array.from(
  { length: 6 },
  (_, i) =>
    ({
      ...Object.fromEntries(callNumbers.map((k) => [k, 0])),
      code: "99101",
      date: `2026-11-${21 + i}`,
      flag: i === 5 ? "DATAERR" : "",
      synced_at: "2026-11-26T12:00:00Z",
      total_calls: 20,
      missed_calls: 2,
      ring_offers: 20,
      logon_sec: 28800,
      handle_sec: 8000,
      break_sec: 3600,
    }) as CallDay,
);
const settings = {
  ...defaultCallSettings,
  callTargets: {
    ahtGreenMax: 250,
    ahtRedMin: 300,
    missGreenMax: 0.035,
    missRedMin: 0.05,
  },
};
it("creates exactly two SOON flags with profile Calls links, never for Watch, early or unset targets", () => {
  const a = { code: "99101", account2: "WH" },
    c = compareCalls(a, [a], rows, settings);
  const flags = callCandidates(a.code, c, rows, true);
  expect(flags.map((f) => [f.severity, f.reason, f.href])).toEqual([
    ["SOON", "Coach on missed calls", "/agent/99101#calls"],
    ["SOON", "Coach on handle time", "/agent/99101#calls"],
  ]);
  expect(
    callCandidates(
      a.code,
      compareCalls(a, [a], rows, defaultCallSettings),
      rows,
      true,
    ),
  ).toEqual([]);
  expect(
    callCandidates(
      a.code,
      compareCalls(a, [a], rows.slice(0, 4), settings),
      rows,
      true,
    ),
  ).toEqual([]);
  expect(callCandidates(a.code, c, rows, false)).toEqual([]);
  const watch = rows.map((r) => ({
    ...r,
    missed_calls: 0.8,
    handle_sec: 5500,
  }));
  expect(
    callCandidates(a.code, compareCalls(a, [a], watch, settings), watch, true),
  ).toEqual([]);
});
it("composes profile periods, raw numbers and DATAERR log while leaving default Home hidden and table columns off", () => {
  const db = openDb(":memory:");
  try {
    seedTeam(db);
    storeCallDays(db, rows);
    const data = dashboardData(db, teamConfig(), TEAM_TODAY);
    const profile = profileView(data, "99101", [])!;
    expect(profile.calls.this.hasData).toBe(true);
    expect(profile.calls.this.header).toContain("5 days");
    expect(profile.calls.this.days[0].flag).toBe(
      "Phone data looks wrong this day",
    );
    expect(profile.calls.this.values).toHaveLength(11);
    expect(profile.calls.last.hasData).toBe(false);
    expect(profileView(data, "99102", [])!.calls.this.hasData).toBe(false);
    expect(homeView(data).calls).toBeNull();
    const table = teamView(data, data);
    expect(
      table.columns
        .filter((c) =>
          ["callsPerDay", "callMissRate", "callAht", "callVerdict"].includes(
            c.key,
          ),
        )
        .every((c) => !c.shown),
    ).toBe(true);
    expect(table.rows.find((r) => r.code === "99101")!.values).toMatchObject({
      callsPerDay: 24,
      callMissRate: 10,
      callAht: 400,
      callVerdict: null,
    });
    const configured = {
      ...data,
      settings: { ...data.settings, ...settings },
      agents: data.agents.map((a) => ({
        ...a,
        calls: compareCalls(a, data.agents, data.callDays, settings),
      })),
    };
    expect(homeView(configured).calls).toMatchObject({
      answered: 120,
      missRate: "10.0%",
      aht: "6:40",
    });
    expect(homeView(configured).calls!.needs.length).toBeLessThanOrEqual(3);
    const people = homeView(configured).calls!.needs;
    expect(new Set(people.map((p) => p.code)).size).toBe(people.length);
    const view = callsView(configured, configured.agents[0]);
    expect(view.lines[0].verdict).toBe("Needs coaching");
    expect(view.lines[0].note).toContain("Check first:");
    const aggregate = callMetrics(data.callDays);
    expect(aggregate.answered).toBe(120);
  } finally {
    db.close();
  }
});
it("recognizes known/overnight shift lengths without inventing a shift and formats held dates", () => {
  expect(callShiftSeconds("9:00 AM - 6:00 PM")).toBe(32400);
  expect(callShiftSeconds("22:00 - 06:00")).toBe(28800);
  expect(callShiftSeconds("09:00")).toBeNull();
  expect(callShiftSeconds("99:00 - 08:00")).toBeNull();
  expect(phoneRange({ from: "2026-10-01", to: "2026-11-29" })).toBe(
    "Phone data: 1 Oct \u2192 29 Nov",
  );
});
