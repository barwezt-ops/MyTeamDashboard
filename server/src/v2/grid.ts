// The attendance grid: every agent against every day of one cycle.
import { incidentLine } from "./incidents.js";
import { absenceCounts } from "./absences.js";
import type { DashboardData, V2Agent } from "./data.js";
import {
  isLate,
  isMissing,
  sum,
  waiverLabels,
  type DayFacts,
} from "./facts.js";
import type { Status } from "../api/dto.js";
import { heatStatus } from "./heat.js";
import { reportDay } from "./home.js";
import { noLine } from "./queues.js";
import * as say from "./templates.js";
import { attendanceLabel } from "../db/corrections.js";

/** Items that need the owner: URGENT, plus due follow-ups. */
export const needsAttention = (agent: V2Agent) =>
  agent.flags.filter(
    (flag) =>
      flag.state !== "explained" &&
      (flag.severity === "URGENT" ||
        (flag.severity === "SOON" && flag.kind !== "pace")),
  ).length;

export function dayText(
  day: V2Agent["calendar"][number],
  today: string,
): [label: string, value: string][] {
  const facts = day.attendance;
  const planned = day.schedule;
  const plan: [string, string][] = planned
    ? [
        [
          planned.source === "dated"
            ? "Planned"
            : `Planned (${say.planSources[planned.source]})`,
          planned.shiftStart ? say.clockTime(planned.shiftStart)! : planned.raw,
        ],
      ]
    : [];
  if (!facts)
    return [
      ...plan,
      [
        "Attendance",
        day.date >= today ? "Not reported yet" : "Nothing recorded",
      ],
    ];
  return [
    ["Status", attendanceLabel(facts)],
    ...waiverLabels(facts).map(
      (label) => ["Waiver", label] as [string, string],
    ),
    ...(facts.correction?.warning
      ? [["Explained", facts.correction.warning] as [string, string]]
      : []),
    ...(facts.correction
      ? [
          [
            facts.correction.source === "sheet" ? "TL comment" : "Owner note",
            facts.correction.note,
          ] as [string, string],
        ]
      : []),
    ...(facts.shift
      ? [["Shift", say.clockTime(facts.shift)!] as [string, string]]
      : plan),
    ["Login", say.clockTime(facts.login) ?? "—"],
    ["Logout", say.clockTime(facts.logout) ?? "—"],
    ["Late", facts.late === null ? "Not reported" : say.duration(facts.late)],
    [
      "Missing",
      facts.missing === null ? "Not reported" : say.duration(facts.missing),
    ],
    [
      "Break",
      !facts.breakExceeded
        ? "Not exceeded"
        : facts.breakMinutes
          ? `${say.breakOver(facts.breakMinutes)} over`
          : "Exceeded",
    ],
  ];
}

/**
 * The few characters written on a day: late or missing minutes, or a letter for
 * leave. Hover, focus and the day panel give the full wording.
 */
export function dayMark(
  facts: DayFacts | null,
  planned: Status | null,
): string {
  const letter = (status: Status | null) =>
    !status
      ? ""
      : status.includes("Half")
        ? "½"
        : ({ PTO: "AL", Sick: "S", Casual: "C", UPL: "U", Absent: "A" }[
            status as string
          ] ?? "");
  if (!facts) return letter(planned);
  const colour = heatStatus(facts, planned);
  if (colour === "Late") return String(Math.round(facts.late!));
  if (colour === "Missing") return String(Math.round(facts.missing!));
  return letter(facts.status) || (facts.breakExceeded ? "B" : "");
}

export function gridCells(
  agent: V2Agent,
  today: string,
  excludedFinalStatuses: string[] = ["Waived"],
) {
  return agent.calendar.map((day) => ({
    date: day.date,
    recorded: !!day.attendance,
    correction: day.attendance?.correction ?? null,
    label: day.attendance ? attendanceLabel(day.attendance) : null,
    // A past day with nothing recorded must not look like a day off.
    status:
      !day.attendance && day.date < today
        ? null
        : heatStatus(day.attendance, day.schedule?.status ?? null),
    mark:
      !day.attendance && day.date < today
        ? ""
        : dayMark(day.attendance ?? null, day.schedule?.status ?? null),
    // Planned days that have not been reported are drawn as outlines.
    planned: !day.attendance && day.date >= today,
    late: day.attendance?.late || null,
    missing: day.attendance?.missing || null,
    breakExceeded: day.attendance?.breakExceeded ?? false,
    breakMinutes: day.attendance?.breakMinutes ?? null,
    absence: day.attendance?.absence ?? null,
    incidents: agent.incidents
      .filter((row) => row.date === day.date)
      .map((row) => incidentLine(row, { excludedFinalStatuses })),
    details: [
      ...dayText(day, today),
      ...agent.incidents
        .filter((row) => row.date === day.date)
        .map(
          (row) =>
            [
              row.kind === "breaks" ? "Break violation" : "Roaming",
              incidentLine(row, { excludedFinalStatuses }),
            ] as [string, string],
        ),
    ],
  }));
}
export type GridCell = ReturnType<typeof gridCells>[number];

export function gridView(data: DashboardData) {
  const { today, cycle } = data;
  const yesterday = reportDay(data);
  const rows = data.agents
    .filter(
      (agent) => agent.active || agent.calendar.some((day) => day.attendance),
    )
    .map((agent) => {
      const recorded = agent.calendar.flatMap((day) =>
        day.attendance ? [day.attendance] : [],
      );
      return {
        code: agent.code,
        name: say.shortName(agent),
        line: agent.line ?? noLine,
        flags: needsAttention(agent),
        cells: gridCells(agent, today, data.settings.excludedFinalStatuses),
        totals: {
          lateCount: agent.counts.lateCount,
          lateMinutes: agent.counts.lateMinutes,
          missingMinutes: agent.counts.missingMinutes,
          breaks: agent.counts.breakCount,
          breakMinutes: agent.counts.breakMinutes,
          ...absenceCounts(recorded),
        },
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const days = (data.agents[0]?.calendar ?? []).map(({ date }, index) => {
    const facts = data.agents.flatMap((agent) => {
      const row = agent.calendar[index].attendance;
      return row ? [row] : [];
    });
    return {
      date,
      yesterday: date === yesterday,
      today: date === today,
      reported: facts.length > 0,
      present: facts.filter((row) => row.status === "Present").length,
      late: facts.filter(isLate).length,
    };
  });
  const recorded = data.agents.flatMap((agent) =>
    agent.calendar.flatMap((day) => (day.attendance ? [day.attendance] : [])),
  );
  return {
    today,
    cycle: { from: cycle.from, to: cycle.to },
    label: cycleLabel(cycle),
    summary: say.attendanceSummary({
      lateDays: recorded.filter(isLate).length,
      lateMinutes: sum(recorded, "late"),
      missingDays: recorded.filter(isMissing).length,
      reported: recorded.length,
    }),
    days,
    rows,
    lines: [...new Set(rows.map((row) => row.line))].sort(),
    through: data.attendanceThrough,
  };
}
export type GridView = ReturnType<typeof gridView>;

export const cycleLabel = (cycle: { from: string; to: string }) =>
  `${say.shortDate(cycle.from)} to ${say.shortDate(cycle.to)} ${cycle.to.slice(0, 4)}`;
