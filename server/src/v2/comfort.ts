// The small things: what a paste changed, what was read, the lateness split and
// ladder, quick filters and the factual summary before a 1:1. Facts only.
import type { Config } from "../config.js";
import {
  saveSyncSummary,
  type Changes,
  type ChangedItem,
  type LadderStep,
  type PasteRead,
} from "../db/comfort.js";
import type { Db } from "../db/db.js";
import { plusDays } from "../parse/normalize.js";
import { absenceCounts } from "./absences.js";
import type { CallsView } from "./calls.js";
import { dashboardData, type DashboardData, type V2Agent } from "./data.js";
import { isLate, isMissing, type DayFacts } from "./facts.js";
import type { QuickFilter } from "./quickFilters.js";
import { onLeave } from "./heat.js";
import { working, planState } from "./queues.js";
import * as say from "./templates.js";

type Flags = DashboardData["flags"];

export function flagChanges(
  data: DashboardData,
  before: Flags,
  after: Flags,
): Changes {
  const names = new Map(
    data.agents.map((agent) => [agent.code, say.shortName(agent)]),
  );
  const item = (flag: Flags[number]): ChangedItem => ({
    code: flag.code,
    name: names.get(flag.code) ?? flag.code,
    reason: flag.reason,
  });
  const own = (flags: Flags) =>
    new Map(
      flags
        .filter((flag) => flag.kind !== "status-map")
        .map((flag) => [flag.id, flag]),
    );
  const old = own(before);
  const now = own(after);
  return {
    new: [...now.values()].filter((flag) => !old.has(flag.id)).map(item),
    cleared: [...old.values()].filter((flag) => !now.has(flag.id)).map(item),
    changed: [...now.values()]
      .filter((flag) => {
        const prior = old.get(flag.id);
        return prior && prior.token !== flag.token;
      })
      .map(item),
  };
}

/**
 * Runs an attendance store and remembers what it did to the list of things
 * needing the owner. `apply` returns whether the paste was new.
 */
export function trackPaste(
  db: Db,
  config: Config,
  today: string,
  paste: {
    records: { code: string; date: string }[];
    dates: string[];
    snapshots: unknown[];
    warnings: unknown[];
  },
  apply: () => boolean,
) {
  const before = dashboardData(db, config, today);
  const changed = apply();
  const read: PasteRead = {
    agents: new Set(paste.records.map((row) => row.code)).size,
    from: paste.dates[0],
    to: paste.dates.at(-1)!,
    mtdAgents: paste.snapshots.length,
    errorCells: paste.warnings.length,
  };
  // The first paste has nothing to compare with.
  const compare = changed && before.attendanceThrough;
  const after = compare ? dashboardData(db, config, today) : null;
  saveSyncSummary(db, {
    read,
    ...(after
      ? { changes: flagChanges(after, before.flags, after.flags) }
      : {}),
  });
  return changed;
}

export function readLine(read: PasteRead) {
  const dates =
    read.from === read.to
      ? say.shortDate(read.from)
      : `${say.shortDate(read.from)} to ${say.shortDate(read.to)}`;
  return [
    say.plural(read.agents, "agent"),
    dates,
    read.mtdAgents ? `MTD ${say.plural(read.mtdAgents, "agent")}` : "MTD empty",
    ...(read.errorCells
      ? [`${say.plural(read.errorCells, "cell")} with a formula error`]
      : []),
  ].join(", ");
}

/** What to fix, and where, when a paste was refused. */
export function pasteAdvice(error: string) {
  const header = /^(\w+) requires one (.+) header\.$/.exec(error);
  if (header)
    return `In the ${header[1]} tab, keep exactly one column headed "${header[2]}" in the header row, then Sync Attendance.`;
  const rules: [RegExp, string][] = [
    [
      /status count headers/i,
      "In the MTD tab, check the status count headings: they are missing or repeated.",
    ],
    [
      /duplicate team code\/date rows/i,
      "In the Attendance tab, delete the repeated row for that agent and date.",
    ],
    [
      /invalid team date/i,
      "In the Attendance tab, type a real date in that row's Date cell.",
    ],
    [
      /duplicate team codes/i,
      "In the MTD tab, keep one row for each agent code.",
    ],
    [
      /formula errors in more than 20%/i,
      "In the tab named above, fix the formulas or paste the values again.",
    ],
    [
      /looks incomplete/i,
      "Less than half the team is in the paste. Paste the whole Attendance tab again.",
    ],
  ];
  const found = rules.find(([test]) => test.test(error));
  return found
    ? `${error} ${found[1]} Then Sync Attendance.`
    : `${error} Nothing was changed.`;
}

export function latenessSplit(days: DayFacts[]) {
  const late = days.filter(isLate);
  const part = (rows: DayFacts[]) => ({
    count: rows.length,
    minutes: Math.round(rows.reduce((total, day) => total + day.late!, 0)),
  });
  return {
    short: part(late.filter((day) => day.late! <= 15)),
    long: part(late.filter((day) => day.late! > 15)),
  };
}
export const splitText = (split: ReturnType<typeof latenessSplit>) =>
  [
    ["Up to 15 min", split.short],
    ["Over 15 min", split.long],
  ]
    .map(([label, part]) => {
      const { count, minutes } = part as { count: number; minutes: number };
      return `${label as string}: ${count}${count ? ` (${say.duration(minutes)})` : ""}`;
    })
    .join(" · ");

/** Where this cycle's lateness stands against each range the owner entered. */
export function ladderStanding(days: DayFacts[], ladder: LadderStep[]) {
  const ranges = new Map<string, LadderStep[]>();
  for (const step of ladder) {
    const key = `${step.from}-${step.to ?? ""}`;
    ranges.set(key, [...(ranges.get(key) ?? []), step]);
  }
  return [...ranges.values()].map((steps) => {
    const { from, to } = steps[0];
    const count = days.filter(
      (day) =>
        isLate(day) && day.late! >= from && day.late! <= (to ?? Infinity),
    ).length;
    const sorted = [...steps].sort((a, b) => a.count - b.count);
    const reached = sorted.filter((step) => step.count <= count).at(-1);
    const next = sorted.find((step) => step.count > count);
    return {
      range: to === null ? `${from} min and over` : `${from} to ${to} min`,
      count,
      reached: reached?.result ?? null,
      next: !next
        ? "No further step listed."
        : next.count === count + 1
          ? `The next one means: ${next.result}.`
          : `${next.result} at ${next.count}.`,
    };
  });
}

/**
 * The factual cycle summary to copy before a 1:1. It never names a leave type,
 * a reason or a private note.
 */
export function oneOnOne(
  data: DashboardData,
  agent: V2Agent,
  calls: CallsView,
) {
  const facts = agent.calendar.flatMap((day) =>
    day.attendance ? [day.attendance] : [],
  );
  const absences = absenceCounts(facts);
  const { counts, followUps, coaching } = agent;
  const open = followUps.filter((row) => row.state === "open");
  const coached = coaching.filter(
    (row) => row.date >= data.cycle.from && row.date <= data.cycle.to,
  );
  const values = new Map(calls.values.map((row) => [row.label, row.value]));
  return [
    `${say.shortName(agent)}, cycle ${say.shortDate(data.cycle.from)} to ${say.shortDate(data.cycle.to)}`,
    "",
    "Attendance (after corrections)",
    `- Days recorded: ${facts.length}`,
    `- Late: ${say.plural(counts.lateCount, "time")}, ${say.duration(counts.lateMinutes)}`,
    `- ${splitText(latenessSplit(facts))}`,
    `- Missing time: ${say.duration(counts.missingMinutes)} on ${say.plural(facts.filter(isMissing).length, "day")}`,
    `- NCNS: ${absences.NCNS}, AWOL: ${absences.AWOL}`,
    `- Break exceeded: ${say.plural(counts.breakCount, "day")}`,
    "",
    `Coaching: ${agent.coachingDone} of ${data.settings.coachingTarget}${coached.length ? `, last on ${say.shortDate(coached[0].date)}` : ""}`,
    `QA average: ${agent.qaAverage === null ? "no evaluations this cycle" : `${agent.qaAverage.toFixed(1)}%`}`,
    calls.hasData
      ? `Calls: ${values.get("Answered")} answered, ${values.get("Miss %")} missed, AHT ${values.get("AHT")}`
      : "Calls: no phone data this cycle",
    "",
    "Open follow-ups",
    ...(open.length
      ? open.map((row) => {
          const from = coaching.find((item) => item.id === row.coaching_id);
          return `- ${say.shortDate(row.date)}: ${from?.next_step ?? "Follow-up"}`;
        })
      : ["- None"]),
  ].join("\n");
}

export function quickTags(
  data: DashboardData,
  openWfm: Set<string>,
  isNew: (hireDate: string | null) => boolean,
) {
  return new Map(
    data.agents.map((agent) => {
      const state = (date: string) =>
        [...agent.calendar, ...agent.recent].find(
          (day) => day.date === date && day.attendance,
        )?.attendance?.status ??
        [...agent.next14, ...agent.recent, ...agent.calendar].find(
          (day) => day.date === date,
        )?.schedule?.status;
      const today = state(data.today);
      let before: ReturnType<typeof state>;
      // The last day that was not a day off.
      for (let back = 1; back <= 14; back++) {
        before = state(plusDays(data.today, -back));
        if (before !== "Off Day") break;
      }
      const tags: QuickFilter[] = [];
      if (today && onLeave(today)) tags.push("On leave today");
      if (before && onLeave(before) && working(planState(today)))
        tags.push("Back today");
      if (isNew(agent.hireDate)) tags.push("New hire");
      if (agent.pause) tags.push("Paused");
      if (openWfm.has(agent.code)) tags.push("Open WFM request");
      return [agent.code, tags] as const;
    }),
  );
}
