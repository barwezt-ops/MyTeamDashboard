// Pure phone metrics. Ratios stay unrounded until owner-facing formatting.
import type { CallDay } from "./callSource.js";
import { departmentLabel } from "./departments.js";
import { previousCycle, within, type Range } from "./cycle.js";
export type CallTargets = {
  ahtGreenMax: number | null;
  ahtRedMin: number | null;
  missGreenMax: number | null;
  missRedMin: number | null;
};
export type CallSettings = {
  callTargets: CallTargets;
  callMinDays: number;
  callMinCalls: number;
  breakAllowanceMin: number | null;
};
export const defaultCallSettings: CallSettings = {
  callTargets: {
    ahtGreenMax: null,
    ahtRedMin: null,
    missGreenMax: null,
    missRedMin: null,
  },
  callMinDays: 5,
  callMinCalls: 50,
  breakAllowanceMin: null,
};
export type CallPeriod = "this" | "last" | "seven";
export const divide = (top: number, bottom: number) =>
  bottom === 0 ? null : top / bottom;
export function callMetrics(rows: CallDay[]) {
  const sum = (
    key: keyof Pick<
      CallDay,
      | "total_calls"
      | "missed_calls"
      | "ring_offers"
      | "handle_sec"
      | "ring_sec"
      | "wrap_sec"
      | "acw_sec"
      | "break_sec"
      | "logon_sec"
      | "outbound"
      | "callbacks"
    >,
    values = rows,
  ) => values.reduce((s, r) => s + r[key], 0);
  const valid = rows.filter((r) => r.flag !== "DATAERR");
  const days = valid.filter((r) => r.logon_sec > 0).length;
  const answered = sum("total_calls"),
    missed = sum("missed_calls"),
    offers = sum("ring_offers");
  const missRate = divide(missed, offers);
  return {
    days,
    answered,
    missed,
    offers,
    missRate,
    oneIn: missRate ? Math.round(1 / missRate) : null,
    callsPerDay: divide(answered, days),
    missedPerDay: divide(missed, days),
    aht: divide(sum("handle_sec"), answered),
    asa: divide(sum("ring_sec"), answered),
    wrap: divide(sum("wrap_sec"), answered),
    acw: divide(sum("acw_sec"), answered),
    breakPerDay: divide(sum("break_sec", valid), days),
    logonPerDay: divide(sum("logon_sec", valid), days),
    outbound: sum("outbound"),
    callbacks: sum("callbacks"),
  };
}
export type CallMetrics = ReturnType<typeof callMetrics>;
export const enoughCalls = (
  m: CallMetrics,
  s: CallSettings = defaultCallSettings,
) => m.days >= s.callMinDays && m.answered >= s.callMinCalls;
export type CallVerdict = "Needs coaching" | "On track" | "Watch" | null;
export function callVerdict(
  value: number | null,
  green: number | null,
  red: number | null,
  enough: boolean,
): CallVerdict {
  return !enough || value === null || green === null || red === null
    ? null
    : value >= red
      ? "Needs coaching"
      : value <= green
        ? "On track"
        : "Watch";
}
export function callVerdicts(
  m: CallMetrics,
  s: CallSettings = defaultCallSettings,
) {
  const t = s.callTargets,
    enough = enoughCalls(m, s);
  return {
    missed: callVerdict(m.missRate, t.missGreenMax, t.missRedMin, enough),
    handle: callVerdict(m.aht, t.ahtGreenMax, t.ahtRedMin, enough),
  };
}
export const callTargetsSet = (s: CallSettings) =>
  (s.callTargets.ahtGreenMax !== null && s.callTargets.ahtRedMin !== null) ||
  (s.callTargets.missGreenMax !== null && s.callTargets.missRedMin !== null);
export function median(values: (number | null)[]) {
  const sorted = values
      .filter((n): n is number => n !== null)
      .sort((a, b) => a - b),
    n = sorted.length;
  return !n
    ? null
    : n % 2
      ? sorted[Math.floor(n / 2)]
      : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
}
export function ahtGap(
  aht: number | null,
  queue: number | null,
  calls: number | null,
) {
  const gap = aht === null || queue === null ? null : Math.round(aht - queue);
  return {
    gap,
    extraMinutes:
      gap === null || calls === null ? null : Math.round((gap * calls) / 60),
    moreCalls:
      gap === null || calls === null || !queue
        ? null
        : Math.round((gap * calls) / queue),
  };
}
export function callPeriodRows(
  rows: CallDay[],
  code: string,
  cycle: Range,
  today: string,
  period: CallPeriod = "this",
  startDay = 21,
) {
  if (period !== "seven")
    return rows.filter(
      (r) =>
        within(
          r.date,
          period === "last" ? previousCycle(cycle, startDay) : cycle,
        ) && r.date <= today,
    );
  // The selected agent's last seven recorded dates define the same comparison period for peers.
  const dates = [
    ...new Set(
      rows.filter((r) => r.code === code && r.date <= today).map((r) => r.date),
    ),
  ]
    .sort()
    .slice(-7);
  const selected = new Set(dates);
  return rows.filter((r) => selected.has(r.date));
}
export type CallAgent = { code: string; account2: string | null };
export function compareCalls(
  agent: CallAgent,
  team: CallAgent[],
  rows: CallDay[],
  settings: CallSettings = defaultCallSettings,
) {
  const metrics = callMetrics(rows.filter((r) => r.code === agent.code));
  const department = departmentLabel(agent.account2);
  const others = team
    .filter((a) => a.code !== agent.code)
    .map((a) => ({
      code: a.code,
      department: departmentLabel(a.account2),
      metrics: callMetrics(rows.filter((r) => r.code === a.code)),
    }))
    .filter((p) => p.metrics.days > 0);
  const same = others.filter((p) => p.department === department);
  const fallback = same.length < 2,
    peers = fallback ? others : same;
  const queue = {
    callsPerDay: median(peers.map((p) => p.metrics.callsPerDay)),
    missRate: median(peers.map((p) => p.metrics.missRate)),
    aht: median(peers.map((p) => p.metrics.aht)),
  };
  return {
    metrics,
    department,
    peers,
    queue,
    fallback,
    peerLabel: fallback ? "the team" : department,
    enough: enoughCalls(metrics, settings),
    verdicts: callVerdicts(metrics, settings),
    ...ahtGap(metrics.aht, queue.aht, metrics.callsPerDay),
  };
}
export type CallComparison = ReturnType<typeof compareCalls>;
