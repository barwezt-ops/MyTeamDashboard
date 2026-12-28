// Where each agent stands against the KPI rules the owner entered. It reports
// recorded facts next to those rules and never works out a payment.
import type { KpiMetric, KpiRule } from "../db/kpi.js";
import type { CallMetrics } from "./callMetrics.js";
import type { DashboardData, V2Agent } from "./data.js";
import { leaveText, leaveTotals, workedDays } from "./leave.js";
import { duration, plural, shortName } from "./templates.js";
import { labelOf } from "../parse/normalize.js";

/** Worst first. */
export const kpiLevels = [
  "lost",
  "cut",
  "close",
  "below",
  "ok",
  "none",
] as const;
export type KpiLevel = (typeof kpiLevels)[number];
export const levelNames: Record<KpiLevel, string> = {
  lost: "KPI lost",
  cut: "Losing part",
  close: "One step away",
  below: "Below target",
  ok: "On track",
  none: "No rules",
};

export const metricNames: Record<KpiMetric, string> = {
  aht: "AHT",
  asa: "ASA",
  acw: "ACW",
  hold: "Hold time",
  miss: "Missed calls",
};
const metricValue = (metrics: CallMetrics, metric: KpiMetric) =>
  metric === "miss"
    ? metrics.missRate === null
      ? null
      : metrics.missRate * 100
    : metric === "hold"
      ? null // Not in the phone data.
      : metrics[metric];
export const metricText = (metric: KpiMetric, value: number) =>
  metric === "miss"
    ? `${Math.round(value * 10) / 10}%`
    : `${value < 20 ? Math.round(value * 10) / 10 : Math.round(value)}s`;

/** The rules for the agent's roster account. */
export const ruleFor = (rules: KpiRule[], account: string) =>
  rules.find((rule) =>
    rule.accounts.some((name) => labelOf(name) === labelOf(account)),
  ) ?? null;

type Fact = {
  value: string;
  hint: string;
  level: Exclude<KpiLevel, "none">;
};
const fact = (value: string, hint = "", level: Fact["level"] = "ok") => ({
  value,
  hint,
  level,
});
const lossText = (cut: number) =>
  cut >= 100 ? "full KPI lost" : cut ? `${cut}% off` : "";

/** The step reached so far, and the one after it. */
function standing<T extends { cut: number; note: string }>(
  steps: T[],
  at: (step: T) => number,
  value: number,
) {
  const sorted = [...steps].sort((a, b) => at(a) - at(b));
  return {
    reached: sorted.filter((step) => at(step) <= value).at(-1) ?? null,
    next: sorted.find((step) => at(step) > value) ?? null,
  };
}
const withNote = (text: string, note: string) =>
  [text, note].filter(Boolean).join(", ");

export function qualityStanding(rule: KpiRule, average: number | null) {
  const tiers = [...rule.qaTiers].sort((a, b) => b.from - a.from);
  if (average === null || !tiers.length) return null;
  // Compared as it is shown, to one decimal.
  const shown = Math.round(average * 10) / 10;
  return {
    shown,
    pays: tiers.find((tier) => shown >= tier.from)?.pays ?? 0,
    next: tiers.filter((tier) => tier.from > shown).at(-1) ?? null,
  };
}

function qualityFact(rule: KpiRule, average: number | null): Fact {
  if (average === null) return fact("No QA yet");
  const quality = qualityStanding(rule, average);
  if (!quality) return fact(`${average.toFixed(1)}%`);
  const { shown, pays, next } = quality;
  return fact(
    `${shown.toFixed(1)}%`,
    `pays ${pays}%${next ? `, ${next.from}% pays ${next.pays}%` : ""}`,
    !next ? "ok" : pays ? "below" : "cut",
  );
}

function latenessFact(rule: KpiRule, count: number): Fact {
  const { reached, next } = standing(rule.lateness, (s) => s.count, count);
  const left = next ? next.count - count : 0;
  // Losing everything is worth an earlier warning than one more step.
  const close = !!next && left <= (next.cut >= 100 ? 2 : 1) && next.cut > 0;
  const loss = lossText(reached?.cut ?? 0);
  return fact(
    count ? plural(count, "time") : "None",
    [
      withNote(loss, reached?.note ?? ""),
      next && (close || loss)
        ? `number ${next.count}: ${withNote(lossText(next.cut), next.note)}`
        : "",
    ]
      .filter(Boolean)
      .join(" · "),
    reached && reached.cut >= 100
      ? "lost"
      : reached?.cut
        ? "cut"
        : close
          ? "close"
          : "ok",
  );
}

function breakFact(rule: KpiRule, minutes: number, count: number): Fact {
  if (!minutes && !count) return fact("None");
  const { reached, next } = standing(rule.breaks, (s) => s.minutes, minutes);
  const loss = lossText(reached?.cut ?? 0);
  const past = rule.breakGrace !== null && minutes > rule.breakGrace;
  return fact(
    `${duration(minutes)} over`,
    [
      withNote(loss, reached?.note ?? ""),
      past && !loss ? `past the ${duration(rule.breakGrace)} grace` : "",
      next && (past || loss)
        ? `at ${duration(next.minutes)}: ${withNote(lossText(next.cut), next.note)}`
        : "",
    ]
      .filter(Boolean)
      .join(" · "),
    reached && reached.cut >= 100
      ? "lost"
      : reached?.cut
        ? "cut"
        : past
          ? "close"
          : "ok",
  );
}

function leaveFact(rule: KpiRule, totals: ReturnType<typeof leaveTotals>) {
  const { total, unplanned, byType } = totals;
  if (!total) return fact("None");
  const { leaveLoss, prorateAfter, prorateDays } = rule;
  const value = leaveText(byType);
  if (leaveLoss !== null && unplanned >= leaveLoss)
    return fact(value, `${unplanned} unplanned: full KPI lost`, "lost");
  const lossNear = leaveLoss !== null && leaveLoss - unplanned <= 1;
  const loss = lossNear ? `${leaveLoss} unplanned days: full KPI lost` : "";
  if (prorateAfter !== null && total > prorateAfter)
    return fact(
      value,
      [
        prorateDays === null
          ? "paid for days worked only"
          : `paid for ${Math.max(0, prorateDays - total)} of ${prorateDays} days`,
        loss,
      ]
        .filter(Boolean)
        .join(" · "),
      "cut",
    );
  if (loss) return fact(value, loss, "close");
  return prorateAfter !== null && total > prorateAfter - 1
    ? fact(
        value,
        `over ${plural(prorateAfter, "day")}: paid for days worked only`,
        "close",
      )
    : fact(value);
}

export const recordedDaysOf = (agent: V2Agent) =>
  agent.calendar.flatMap((day) => (day.attendance ? [day.attendance] : []));

export function agentKpi(agent: V2Agent, rules: KpiRule[]) {
  const rule = ruleFor(rules, agent.account);
  if (!rule) return null;
  const { counts } = agent;
  const { metrics } = agent.calls;
  const targets = rule.targets.map((target) => {
    const value = metricValue(metrics, target.metric);
    return {
      ...target,
      name: metricNames[target.metric],
      value,
      text: value === null ? "no data" : metricText(target.metric, value),
      goal: metricText(target.metric, target.max),
      met: value === null ? null : value <= target.max,
    };
  });
  const measured = targets.filter((target) => target.met !== null);
  const missed = measured.filter((target) => !target.met);
  const facts = {
    quality: qualityFact(rule, agent.qaAverage),
    phone: !targets.length
      ? fact("Not used")
      : !measured.length
        ? fact("No phone data")
        : missed.length
          ? fact(
              missed.map((row) => `${row.name} ${row.text}`).join(", "),
              `target ${missed.map((row) => row.goal).join(", ")}`,
              "below",
            )
          : fact(`${measured.length} of ${measured.length} met`),
    lateness: latenessFact(rule, counts.lateCount),
    breaks: breakFact(rule, counts.breakMinutes, counts.breakCount),
    leave: leaveFact(
      rule,
      leaveTotals(recordedDaysOf(agent), rule.ignoreLeave),
    ),
  };
  const level = kpiLevels.find((name) =>
    Object.values(facts).some((item) => item.level === name),
  )!;
  return { rule: rule.name, level, facts, targets };
}
export type AgentKpi = NonNullable<ReturnType<typeof agentKpi>>;

const factNames = {
  quality: "QA",
  phone: "Phone",
  lateness: "Late",
  breaks: "Breaks",
  leave: "Leave",
} as const;
export const factKeys = Object.keys(factNames) as (keyof typeof factNames)[];

/** What put the agent at this level, in one line each. */
export const kpiReasons = (kpi: AgentKpi) =>
  factKeys
    .filter((key) => kpi.facts[key].level === kpi.level && kpi.level !== "ok")
    .map(
      (key) =>
        `${key === "phone" ? "" : factNames[key] + " "}${kpi.facts[key].value}${kpi.facts[key].hint ? ` (${kpi.facts[key].hint})` : ""}`,
    );

/** Active people, and anyone who worked for the owner in this cycle. */
export const cycleAgents = (data: DashboardData) =>
  data.agents
    .filter((agent) => agent.active || workedDays(recordedDaysOf(agent)) > 0)
    .sort((a, b) => shortName(a).localeCompare(shortName(b)));

export function kpiView(data: DashboardData, rules: KpiRule[]) {
  const rows = cycleAgents(data)
    .map((agent) => {
      const kpi = agentKpi(agent, rules);
      return {
        code: agent.code,
        name: shortName(agent),
        account: agent.account,
        gone: !agent.active || !!agent.left,
        level: kpi?.level ?? ("none" as const),
        kpi,
        reasons: kpi ? kpiReasons(kpi) : [],
      };
    })
    .sort((a, b) => kpiLevels.indexOf(a.level) - kpiLevels.indexOf(b.level));
  const used = new Set(rows.flatMap((row) => (row.kpi ? [row.kpi.rule] : [])));
  return {
    hasRules: rules.length > 0,
    rows,
    counts: Object.fromEntries(
      kpiLevels.map((level) => [
        level,
        rows.filter((row) => row.level === level).length,
      ]),
    ) as Record<KpiLevel, number>,
    notes: rules
      .filter((rule) => used.has(rule.name))
      .flatMap((rule) => [
        ...(rule.note ? [`${rule.name}: ${rule.note}`] : []),
        ...(rule.targets.some((target) => target.metric === "hold")
          ? [`${rule.name}: hold time is not in the phone data.`]
          : []),
      ]),
    phoneThrough:
      data.callDays
        .map((day) => day.date)
        .filter((date) => date >= data.cycle.from && date <= data.cycle.to)
        .sort()
        .at(-1) ?? null,
    attendanceThrough:
      data.attendanceThrough && data.attendanceThrough < data.cycle.to
        ? data.attendanceThrough
        : data.cycle.to,
  };
}

/** The few people worth seeing on Home. */
export function kpiRisk(data: DashboardData, rules: KpiRule[]) {
  if (!rules.length) return null;
  const { rows } = kpiView(data, rules);
  return rows
    .filter((row) => !row.gone && ["lost", "cut", "close"].includes(row.level))
    .map(({ code, name, level, reasons }) => ({ code, name, level, reasons }));
}

/** Where the owner's own flags are looser than the KPI rules. */
export function kpiConflicts(
  rules: KpiRule[],
  settings: DashboardData["settings"],
) {
  const { qaBelow } = settings;
  return rules.flatMap((rule) => {
    const floor = rule.qaTiers.length
      ? Math.min(...rule.qaTiers.map((tier) => tier.from))
      : null;
    const target = (metric: KpiMetric) =>
      rule.targets.find((row) => row.metric === metric)?.max;
    const { ahtGreenMax, missGreenMax } = settings.callTargets;
    const aht = target("aht");
    const miss = target("miss");
    return [
      ...(floor !== null && qaBelow !== null && qaBelow < floor
        ? [
            `${rule.name}: QA is flagged below ${qaBelow}%, but quality already pays nothing below ${floor}%.`,
          ]
        : []),
      ...(aht !== undefined && ahtGreenMax !== null && ahtGreenMax > aht
        ? [
            `${rule.name}: AHT shows On track up to ${ahtGreenMax}s, but the KPI target is ${aht}s.`,
          ]
        : []),
      ...(miss !== undefined &&
      missGreenMax !== null &&
      missGreenMax * 100 > miss
        ? [
            `${rule.name}: missed calls show On track up to ${metricText("miss", missGreenMax * 100)}, but the KPI target is ${miss}%.`,
          ]
        : []),
    ];
  });
}
