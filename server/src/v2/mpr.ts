// The monthly performance review: one email per agent about a cycle.
import type { KpiRule, MprRecord } from "../db/kpi.js";
import type { OutboundWork } from "../db/outbound.js";
import { coachingDate } from "./coachingTemplate.js";
import type { DashboardData, V2Agent } from "./data.js";
import {
  agentKpi,
  cycleAgents,
  qualityStanding,
  recordedDaysOf,
  ruleFor,
} from "./kpi.js";
import { leaveText, leaveTotals, workedDays } from "./leave.js";
import { duration, plural, shortName } from "./templates.js";

/** A cycle is named for the month it ends in. */
export const cycleMonth = (to: string, style: "long" | "short" = "long") =>
  new Intl.DateTimeFormat("en-GB", { month: style, timeZone: "UTC" }).format(
    new Date(to),
  );

/** "1:20:00", as the review template writes time. */
function hours(minutes: number) {
  const seconds = Math.round(minutes * 60);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${Math.floor(seconds / 3600)}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
}
const across = (minutes: number, count: number) =>
  count
    ? `${hours(minutes)} across ${plural(count, "incident")}`
    : "No incidents";
const share = (value: number) => `${Math.round(value * 10) / 10}%`;

/** A first draft from the recorded facts. The owner edits it. */
export function draftPoints(
  agent: V2Agent,
  rules: KpiRule[],
  work: OutboundWork | null = null,
) {
  const { counts } = agent;
  const rule = ruleFor(rules, agent.account);
  const kpi = agentKpi(agent, rules, work);
  const quality = rule && qualityStanding(rule, agent.qaAverage);
  const leave = leaveTotals(recordedDaysOf(agent), rule?.ignoreLeave);
  const lines = [
    ...(counts.lateCount
      ? [
          `Lateness: ${plural(counts.lateCount, "incident")} (${duration(counts.lateMinutes)}). Please log in on time for every shift.`,
        ]
      : []),
    ...(counts.missingMinutes
      ? [
          `Missing time: ${duration(counts.missingMinutes)}. Please complete your full scheduled hours.`,
        ]
      : []),
    ...(counts.breakCount
      ? [
          `Breaks: over the limit on ${plural(counts.breakCount, "day")} (${duration(counts.breakMinutes)}). Please keep breaks within the allowed time.`,
        ]
      : []),
    ...(quality?.next
      ? [
          `Quality: average ${quality.shown.toFixed(1)}%. The next goal is ${quality.next.from}%.`,
        ]
      : []),
    ...(kpi?.targets ?? [])
      .filter((target) => target.scored && target.met === false)
      .map(
        (target) =>
          `${target.name}: ${target.text} against a target of ${target.goal}.`,
      ),
    ...(leave.unplanned
      ? [
          `Unplanned leave: ${plural(leave.unplanned, "day")} (${leaveText({ ...leave.byType, Annual: 0 })}). Please arrange leave in advance.`,
        ]
      : []),
  ];
  return lines.length
    ? lines
    : ["No attendance or adherence issues this cycle. Please keep it up."];
}

/** Shares that follow from the recorded facts. The rest is for the owner. */
function draftShares(
  agent: V2Agent,
  rules: KpiRule[],
  work: OutboundWork | null,
) {
  const rule = ruleFor(rules, agent.account);
  const kpi = agentKpi(agent, rules, work);
  const quality = rule && qualityStanding(rule, agent.qaAverage);
  const weighted = kpi?.targets.filter(
    (target) => target.scored && target.weight !== null,
  );
  const full = (weighted ?? []).reduce((sum, row) => sum + row.weight!, 0);
  return {
    quality:
      quality && rule.qualityWeight !== null
        ? `${share((rule.qualityWeight * quality.pays) / 100)} / ${share(rule.qualityWeight)}`
        : "",
    performance:
      weighted?.length && weighted.every((row) => row.met !== null)
        ? `${share(weighted.reduce((sum, row) => sum + (row.met ? row.weight! : 0), 0))} / ${share(full)}`
        : "",
  };
}

export function mprList(data: DashboardData, records: Map<string, MprRecord>) {
  return {
    month: cycleMonth(data.cycle.to),
    rows: cycleAgents(data)
      .filter((agent) => agent.active && !agent.left)
      .map((agent) => {
        const record = records.get(agent.code + "|" + data.cycle.from);
        const last = records.get(agent.code + "|" + data.prior.from);
        return {
          code: agent.code,
          name: shortName(agent),
          account: agent.account,
          started: !!record,
          doneOn: record?.doneOn ?? null,
          kpi: record?.kpi ?? "",
          lastKpi: last?.kpi ?? "",
        };
      }),
  };
}

export function mprDraft(
  data: DashboardData,
  code: string,
  rules: KpiRule[],
  records: Map<string, MprRecord>,
  reviewer: string,
  work: OutboundWork | null = null,
) {
  const agent = data.agents.find((row) => row.code === code);
  if (!agent) return null;
  const { counts } = agent;
  const kpi = agentKpi(agent, rules, work);
  const saved = records.get(code + "|" + data.cycle.from) ?? null;
  return {
    code,
    name: (agent.fullName || agent.firstName).trim(),
    account: agent.account,
    reviewer,
    cycle: data.cycle.from,
    month: cycleMonth(data.cycle.to),
    monthShort: cycleMonth(data.cycle.to, "short").slice(0, 3).toUpperCase(),
    today: data.today,
    facts: {
      worked: String(workedDays(recordedDaysOf(agent))),
      missing: hours(counts.missingMinutes),
      breaks: across(counts.breakMinutes, counts.breakCount),
      lateness: across(counts.lateMinutes, counts.lateCount),
    },
    standing: kpi
      ? [
          `QA ${kpi.facts.quality.value}${kpi.facts.quality.hint ? ` (${kpi.facts.quality.hint})` : ""}`,
          ...kpi.targets
            .filter((row) => row.scored)
            .map((row) => `${row.name} ${row.text}, target ${row.goal}`),
        ]
      : [],
    saved,
    draft: {
      kpi: "",
      ...draftShares(agent, rules, work),
      points: draftPoints(agent, rules, work).join("\n"),
      doneOn: null,
    } satisfies MprRecord,
    lastKpi: records.get(code + "|" + data.prior.from)?.kpi ?? "",
  };
}
export type MprDraft = NonNullable<ReturnType<typeof mprDraft>>;

const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );

/** Built only to be copied. Nothing is sent. */
export function mprEmail(
  draft: MprDraft,
  value: Pick<MprRecord, "kpi" | "quality" | "performance" | "points">,
  date: string,
  updated = false,
) {
  const points = value.points
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const subject = `MPR - ${draft.monthShort} - ${draft.name} (${draft.code})${updated ? " - Updated" : ""}`;
  const greeting = `Hi ${draft.name.split(/\s+/)[0]},`;
  const intro =
    "Thank you for joining today's MPR meeting. Please see below for a summary of the key points discussed:";
  const close = "Please let me know if you have any questions.";
  const shares = [
    value.quality && `Quality ${value.quality}`,
    value.performance && `Performance ${value.performance}`,
  ]
    .filter(Boolean)
    .join(" | ");
  const groups: [string, [string, string][]][] = [
    [
      "Employee Information",
      [
        ["Employee Name", draft.name],
        ["Employee ID", draft.code],
        ["Department/Account", draft.account],
        ["Reviewer Name", draft.reviewer],
        ["Review Period", `${draft.month} Cycle`],
        ["Date", coachingDate(date)],
      ],
    ],
    [
      "Attendance & Adherence",
      [
        ["Total Working Days", draft.facts.worked],
        ["Total Missing Hours/Minutes", draft.facts.missing],
        ["Exceeding Breaks", draft.facts.breaks],
        ["Lateness", draft.facts.lateness],
      ],
    ],
    [
      "Performance",
      [
        ["KPIs %", value.kpi],
        ["Quality / Performance", shares],
      ],
    ],
    [
      "Expectations & Areas for Improvement",
      points.map((line, i) => [String(i + 1), line]),
    ],
  ];
  const text = [
    greeting,
    "",
    intro,
    ...groups.flatMap(([title, rows]) => [
      "",
      title,
      ...rows.map(([key, cell]) =>
        /^\d+$/.test(key) ? `${key}. ${cell}` : `${key}: ${cell}`,
      ),
    ]),
    "",
    close,
    "",
    "Best regards,",
  ].join("\n");
  const td =
    "border:1px solid #c9c9c9;padding:5px 9px;font-family:Arial,sans-serif;font-size:11pt;text-align:left;vertical-align:top;";
  const html =
    `<p>${escape(greeting)}</p><p>${escape(intro)}</p>` +
    '<table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:11pt;">' +
    groups
      .map(
        ([title, rows]) =>
          `<tr><th colspan="2" bgcolor="#0b5394" style="${td}background-color:#0b5394;color:#ffffff;font-weight:bold;">${escape(title)}</th></tr>` +
          rows
            .map(([key, cell]) =>
              /^\d+$/.test(key)
                ? `<tr><td colspan="2" style="${td}">${key}. ${escape(cell)}</td></tr>`
                : `<tr><td style="${td}font-weight:bold;">${escape(key)}</td><td style="${td}">${escape(cell)}</td></tr>`,
            )
            .join(""),
      )
      .join("") +
    `</table><p>${escape(close)}</p><p>Best regards,</p>`;
  return { subject, text, html, groups };
}
