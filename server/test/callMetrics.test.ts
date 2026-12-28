import { expect, it } from "vitest";
import {
  callMetrics,
  divide,
  median,
  ahtGap,
  callVerdict,
  callVerdicts,
  enoughCalls,
  compareCalls,
  callPeriodRows,
  defaultCallSettings,
} from "../src/v2/callMetrics.js";
import { callNumbers, type CallDay } from "../src/v2/callSource.js";
import { coachingCycle } from "../src/parse/normalize.js";
const day = (patch: Partial<CallDay> = {}): CallDay =>
  ({
    ...Object.fromEntries(callNumbers.map((k) => [k, 0])),
    code: "99001",
    date: "2026-11-21",
    flag: "",
    synced_at: "2026-12-02T12:00:00Z",
    ...patch,
  }) as CallDay;
it("computes every sum/ratio from all rows, with DATAERR excluded only from worked days/break/logon", () => {
  const m = callMetrics([
    day({
      total_calls: 10,
      missed_calls: 2,
      ring_offers: 20,
      handle_sec: 3000,
      ring_sec: 50,
      wrap_sec: 100,
      acw_sec: 200,
      break_sec: 3600,
      logon_sec: 28800,
      outbound: 3,
      callbacks: 4,
    }),
    day({
      date: "2026-11-22",
      total_calls: 10,
      missed_calls: 3,
      ring_offers: 30,
      handle_sec: 4000,
      ring_sec: 150,
      wrap_sec: 300,
      acw_sec: 400,
      break_sec: 9999,
      logon_sec: 99999,
      flag: "DATAERR",
      outbound: 2,
      callbacks: 1,
    }),
    day({ date: "2026-11-23", logon_sec: 0, break_sec: 60 }),
  ]);
  expect(m).toEqual({
    days: 1,
    answered: 20,
    missed: 5,
    offers: 50,
    missRate: 0.1,
    oneIn: 10,
    callsPerDay: 20,
    missedPerDay: 5,
    aht: 350,
    asa: 10,
    wrap: 20,
    acw: 30,
    breakPerDay: 3660,
    logonPerDay: 28800,
    outbound: 5,
    callbacks: 5,
  });
  expect(divide(1, 0)).toBeNull();
  for (const k of [
    "callsPerDay",
    "missRate",
    "oneIn",
    "missedPerDay",
    "aht",
    "asa",
    "wrap",
    "acw",
    "breakPerDay",
    "logonPerDay",
  ] as const)
    expect(callMetrics([])[k]).toBeNull();
  expect(
    callMetrics([day({ logon_sec: 10, ring_offers: 10, total_calls: 1 })])
      .missRate,
  ).toBe(0);
});
it("handles cycle boundaries across October/November and seven recorded dates rather than calendar days", () => {
  const rows = [
    "2026-10-20",
    "2026-10-21",
    "2026-11-20",
    "2026-11-21",
    "2026-11-23",
    "2026-11-25",
    "2026-11-27",
    "2026-11-29",
    "2026-12-01",
    "2026-12-03",
  ].map((date) => day({ date }));
  expect(
    callPeriodRows(
      rows,
      "99001",
      coachingCycle("2026-10-21", 21),
      "2026-12-02",
    ).map((r) => r.date),
  ).toEqual(["2026-10-21", "2026-11-20"]);
  expect(
    callPeriodRows(
      rows,
      "99001",
      coachingCycle("2026-11-21", 21),
      "2026-12-02",
      "last",
    ).map((r) => r.date),
  ).toEqual(["2026-10-21", "2026-11-20"]);
  expect(
    callPeriodRows(
      rows,
      "99001",
      coachingCycle("2026-12-02", 21),
      "2026-12-02",
      "seven",
    ).map((r) => r.date),
  ).toEqual(rows.slice(2, 9).map((r) => r.date));
  expect(
    callPeriodRows(
      rows,
      "99001",
      coachingCycle("2026-10-20", 21),
      "2026-10-20",
    ).map((r) => r.date),
  ).toEqual(["2026-10-20"]);
});
it("excludes self, uses exact department labels, requires worked data and falls back below two peers", () => {
  const team = [
    { code: "99001", account2: "Inbound (WH) / (BH)" },
    { code: "99002", account2: "WH / BH" },
    { code: "99003", account2: "WH / BH" },
    { code: "99004", account2: "PEDS" },
    { code: "99005", account2: "WH / BH" },
  ];
  const rows = team.slice(0, 4).map((a, i) =>
    day({
      code: a.code,
      logon_sec: 10,
      total_calls: [100, 20, 30, 1000][i],
      handle_sec: [100, 2000, 6000, 999999][i],
    }),
  );
  const comparison = compareCalls(team[0], team, rows);
  expect(comparison.peers.map((p) => p.code)).toEqual(["99002", "99003"]);
  expect(comparison.peerLabel).toBe("WH / BH");
  expect(comparison.queue).toEqual({
    callsPerDay: 25,
    missRate: null,
    aht: 150,
  });
  const fallback = compareCalls(
    team[0],
    team,
    rows.filter((r) => r.code !== "99003"),
  );
  expect(fallback.fallback).toBe(true);
  expect(fallback.peerLabel).toBe("the team");
  expect(fallback.peers.map((p) => p.code)).toEqual(["99002", "99004"]);
  expect(compareCalls(team[0], [team[0]], rows).queue.aht).toBeNull();
});
it("uses median, and rounds a raw AHT difference before daily estimates", () => {
  expect(median([])).toBeNull();
  expect(median([null, 8, 1, 3])).toBe(3);
  expect(median([8, 2, 1, 3])).toBe(2.5);
  expect(ahtGap(403, 293, 25.5)).toEqual({
    gap: 110,
    extraMinutes: 47,
    moreCalls: 10,
  });
  expect(ahtGap(252.5, 285.4, 10).gap).toBe(-33);
  expect(ahtGap(null, 2, 3).gap).toBeNull();
  expect(ahtGap(20, 0, 5).moreCalls).toBeNull();
});
it("requires both minimums; exact green/red/between boundaries apply only with enough data and targets", () => {
  const m = callMetrics(
    Array.from({ length: 5 }, (_, i) =>
      day({ date: `2026-11-${21 + i}`, total_calls: 10, logon_sec: 1 }),
    ),
  );
  expect(enoughCalls(m)).toBe(true);
  expect(enoughCalls({ ...m, days: 4 })).toBe(false);
  expect(enoughCalls({ ...m, answered: 49 })).toBe(false);
  for (const [value, green, red, result] of [
    [250, 250, 300, "On track"],
    [300, 250, 300, "Needs coaching"],
    [275, 250, 300, "Watch"],
    [0.035, 0.035, 0.05, "On track"],
    [0.05, 0.035, 0.05, "Needs coaching"],
    [0.04, 0.035, 0.05, "Watch"],
  ] as const)
    expect(callVerdict(value, green, red, true)).toBe(result);
  expect(callVerdict(300, 250, 300, false)).toBeNull();
  expect(callVerdict(300, null, 300, true)).toBeNull();
  expect(callVerdict(null, 250, 300, true)).toBeNull();
  expect(callVerdicts(m, defaultCallSettings)).toEqual({
    missed: null,
    handle: null,
  });
});
