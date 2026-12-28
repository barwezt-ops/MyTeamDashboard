// View composition uses the same unrounded metrics as flags and coaching.
import type { KpiRule } from "../db/kpi.js";
import type { DashboardData, V2Agent } from "./data.js";
import type { CallDay } from "./callSource.js";
import type { Candidate } from "./flags.js";
import {
  callMetrics,
  compareCalls,
  callPeriodRows,
  median,
  defaultCallSettings,
  callTargetsSet,
  type CallPeriod,
  type CallComparison,
  type CallSettings,
} from "./callMetrics.js";
import {
  callLines,
  callHeader,
  callFallbackNote,
  earlyCallLine,
  unsetCallTargets,
  callClock,
  callDuration,
  callPercent,
} from "./callWording.js";
import { phoneTargets, type KpiTarget } from "./kpi.js";
import { shortDate, shortName } from "./templates.js";
export function callCandidates(
  code: string,
  c: CallComparison,
  rows: CallDay[],
  active: boolean,
): Candidate[] {
  if (!active) return [];
  return (
    [
      ["missed", "Coach on missed calls"],
      ["handle", "Coach on handle time"],
    ] as const
  ).flatMap(([key, reason]) =>
    c.verdicts[key] === "Needs coaching"
      ? [
          {
            kind: "calls-" + key,
            severity: "SOON" as const,
            reason,
            detail:
              key === "missed"
                ? callPercent(c.metrics.missRate) + " missed this cycle"
                : callClock(c.metrics.aht) + " per call this cycle",
            action: "View" as const,
            href: "/agent/" + encodeURIComponent(code) + "#calls",
            facts: rows
              .filter((r) => r.code === code)
              .map((r) =>
                [
                  r.date,
                  r.total_calls,
                  r.missed_calls,
                  r.ring_offers,
                  r.handle_sec,
                  r.logon_sec,
                  r.flag,
                ].join(":"),
              ),
          },
        ]
      : [],
  );
}
export function callShiftSeconds(raw: string) {
  const times = [...raw.matchAll(/\b(\d{1,2}):(\d{2})\s*(AM|PM)?/gi)];
  if (times.length !== 2) return null;
  const clock = (m: RegExpMatchArray) => {
    const hour = Number(m[1]),
      minute = Number(m[2]),
      ampm = m[3]?.toLowerCase();
    if (minute > 59 || (ampm ? hour < 1 || hour > 12 : hour > 23)) return null;
    return (
      ((ampm ? (hour % 12) + (ampm === "pm" ? 12 : 0) : hour) * 60 + minute) *
      60
    );
  };
  const start = clock(times[0]),
    end = clock(times[1]);
  return start === null || end === null || start === end
    ? null
    : (end - start + 86400) % 86400;
}
/** One day of calls against the same targets as the cycle. */
function dayKpi(targets: KpiTarget[]) {
  const measured = targets.filter((target) => target.met !== null);
  if (!measured.length) return null;
  const missed = measured.filter((target) => !target.met);
  return {
    met: !missed.length,
    text: missed.length
      ? missed.map((target) => `${target.name} ${target.text}`).join(", ")
      : "All met",
  };
}

export function callsView(
  data: DashboardData,
  agent: V2Agent,
  period: CallPeriod = "this",
  rule: KpiRule | null = null,
) {
  const settings: CallSettings = { ...defaultCallSettings, ...data.settings };
  const rows = callPeriodRows(
    data.callDays,
    agent.code,
    data.cycle,
    data.today,
    period,
    data.settings.cycleStartDay,
  );
  const days = rows
    .filter((r) => r.code === agent.code)
    .sort((a, b) => b.date.localeCompare(a.date));
  const comparison = compareCalls(agent, data.agents, rows, settings),
    m = comparison.metrics;
  const targets = phoneTargets(rule, m);
  const missedKpi = (metric: string) =>
    targets.some((target) => target.metric === metric && target.met === false);
  const selectedDates = new Set(days.map((r) => r.date));
  const shift = median(
    agent.calendar
      .filter((d) => selectedDates.has(d.date))
      .map((d) =>
        callShiftSeconds(d.schedule?.raw ?? d.attendance?.shift ?? ""),
      ),
  );
  const number = (value: number | null, digits = 0) =>
    value === null ? "\u2014" : value.toFixed(digits);
  const values = [
    ["Answered", String(m.answered), null],
    [
      "Calls/day",
      number(m.callsPerDay, 1),
      number(comparison.queue.callsPerDay, 1),
    ],
    ["Missed", String(m.missed), null],
    ["Miss %", callPercent(m.missRate), callPercent(comparison.queue.missRate)],
    ["AHT", callClock(m.aht), callClock(comparison.queue.aht)],
    ["ASA", callClock(m.asa), null],
    ["Avg wrap", callClock(m.wrap), null],
    ["Break/day", callDuration(m.breakPerDay), null],
    ["Logon/day", callDuration(m.logonPerDay), null],
    ["Outbound", String(m.outbound), null],
    ["Callbacks", String(m.callbacks), null],
  ].map(([label, value, queue]) => ({ label: label!, value: value!, queue }));
  return {
    hasData: days.length > 0,
    header: callHeader(comparison),
    early: comparison.enough
      ? null
      : earlyCallLine(m.days, m.answered, settings),
    // "On track" by the coaching flags must not contradict a missed KPI.
    lines: callLines(comparison, settings, shift).map((line) =>
      line.verdict === "On track" &&
      missedKpi(line.metric === "Missed calls" ? "miss" : "aht")
        ? { ...line, verdict: null, text: `${line.metric}: ${line.body}` }
        : line,
    ),
    /** Null when the account has no KPI rules at all. */
    targets: rule ? targets : null,
    notes: [
      comparison.fallback ? callFallbackNote(comparison.department) : null,
      Object.values(settings.callTargets).some((v) => v === null)
        ? unsetCallTargets
        : null,
    ].filter((n): n is string => n !== null),
    values,
    peerLabel: comparison.peerLabel,
    days: days.map((r) => ({
      date: r.date,
      answered: r.total_calls,
      missed: r.missed_calls,
      missRate: callPercent(
        r.ring_offers ? r.missed_calls / r.ring_offers : null,
      ),
      aht: callClock(r.total_calls ? r.handle_sec / r.total_calls : null),
      kpi: dayKpi(phoneTargets(rule, callMetrics([r]))),
      break: callDuration(r.break_sec),
      logon: callDuration(r.logon_sec),
      flag: r.flag === "DATAERR" ? "Phone data looks wrong this day" : r.flag,
    })),
  };
}
export type CallsView = ReturnType<typeof callsView>;
export function callsHome(data: DashboardData) {
  const settings: CallSettings = { ...defaultCallSettings, ...data.settings };
  if (!callTargetsSet(settings)) return null;
  const rows = callPeriodRows(data.callDays, "", data.cycle, data.today),
    m = callMetrics(rows);
  const needs = data.agents
    .filter((a) => a.active && !a.pause)
    .flatMap((a) => {
      const metrics = (
        [
          ["missed", "Missed calls"],
          ["handle", "Handle time"],
        ] as const
      ).flatMap(([key, metric]) =>
        a.calls.verdicts[key] === "Needs coaching" ? [metric] : [],
      );
      return metrics.length
        ? [{ code: a.code, name: shortName(a), metric: metrics.join(" / ") }]
        : [];
    });
  return {
    answered: m.answered,
    missRate: callPercent(m.missRate),
    aht: callClock(m.aht),
    needs: needs.slice(0, 3),
  };
}
export const phoneRange = (
  range: { from: string | null; to: string | null } | undefined,
) =>
  range?.from && range.to
    ? "Phone data: " + shortDate(range.from) + " \u2192 " + shortDate(range.to)
    : "Phone data: none held yet";
