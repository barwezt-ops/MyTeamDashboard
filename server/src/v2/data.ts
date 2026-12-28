// Composes the V2 read model from synced data and owner records. It covers the
// owner's team only.
import { statusLabels } from "../db/statusLabels.js";
import { statusMapView } from "./statusMap.js";
import {
  checklistOf,
  departuresOf,
  excusedIn,
  handAgentsOf,
  pauseOn,
  pausesOf,
  wfmLeft,
} from "../db/people.js";
import { overridesOf } from "../db/overrides.js";
import { comfortPreferences } from "../db/comfort.js";
import { wfmFacts } from "./wfmFacts.js";
import { readCallDays } from "./callSource.js";
import {
  compareCalls,
  callPeriodRows,
  defaultCallSettings,
} from "./callMetrics.js";
import { callCandidates } from "./calls.js";
import type { Db } from "../db/db.js";
import { mtdForCycle } from "../sync/attendancePaste.js";
import type { Config } from "../config.js";
import { agentsOf, attendanceOf, notesOf, scheduleOf } from "../db/repo.js";
import { rosterLine } from "../parse/master.js";
import { plusDays } from "../parse/normalize.js";
import {
  cycleInfo,
  datesBetween,
  expectedCoachings,
  previousCycle,
  recentCycles,
  within,
} from "./cycle.js";
import { dayFacts, isLate, isMissing, sum, type DayFacts } from "./facts.js";
import {
  candidateFlags,
  flagId,
  openFlags,
  type Flag,
  sortFlags,
  type Dismissal,
  type DueFollowUp,
} from "./flags.js";
import { stepOutcome } from "./outcomes.js";
import { breakStreak, findPatterns } from "./patterns.js";
import { plannedDay, type LineHistory } from "./sources.js";
import { readIncidents, incidentCandidates } from "./incidents.js";
import { readSettings } from "./settings.js";
import { clockTime, shortDate } from "./templates.js";
import {
  addMinutes,
  clockDiff,
  patternsOf,
  readCell,
  schedulePreferences,
  spanMinutes,
} from "../db/plan.js";
import { attendanceLabel } from "../db/corrections.js";

export type CoachingRow = {
  id: number;
  code: string;
  date: string;
  type: "corrective" | "recognition" | "follow-up";
  reasons: string;
  evidence: string;
  what_happened: string;
  what_was_said: string;
  next_step: string;
  acknowledged: number;
  measure: string;
  target: number | null;
  created_at: string;
  objective: string | null;
  went_well: string | null;
  could_be_better: string | null;
  action_items: string | null;
  support: string | null;
  expectations: string | null;
  topics: string | null;
  source: "app" | "outside";
  updated_at: string | null;
};
export type FollowUp = {
  id: number;
  coaching_id: number;
  code: string;
  date: string;
  state: "open" | "done" | "kept" | "not kept";
};
export type Evaluation = {
  id: number;
  code: string;
  date: string;
  score: number;
  form: string;
};
type NoteRow = {
  id: number;
  code: string;
  date: string;
  body: string;
  tags: string;
  created_at: string;
  updated_at: string;
};
type MtdRow = { code: string; sync_date: string; fields: string };

const average = (rows: Evaluation[]) =>
  rows.length
    ? rows.reduce((total, row) => total + row.score, 0) / rows.length
    : null;

function groupByCode<T extends { code: string }>(rows: T[]) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.code);
    if (group) group.push(row);
    else groups.set(row.code, [row]);
  }
  return (code: string) => groups.get(code) ?? [];
}

/** The agreed step in one line, with dates written the way the app writes them. */
export const agreedText = (step: string) =>
  /[\p{L}\p{N}]/u.test(step)
    ? `Agreed: ${step.replace(/\d{4}-\d\d-\d\d/g, (date) => shortDate(date))}`
    : "No next step written down";

export function dashboardData(
  db: Db,
  config: Config,
  today: string,
  asOf = today,
) {
  config = { ...config, statusMap: statusLabels(db, config.statusMap) };
  const settings = readSettings(db, config.coachingCycleStartDay);
  const cycle = cycleInfo(asOf, today, settings.cycleStartDay);
  const prior = previousCycle(cycle, settings.cycleStartDay);
  const cycles = recentCycles(asOf, settings.cycleStartDay, 6);
  const first = cycles[cycles.length - 1].from;
  const yesterday = plusDays(today, -1);
  const breakLabel = config.sources.attendance.paste?.breakExceededLabel;

  const mine = agentsOf(db, asOf).filter(
    (agent) => agent.ownerGroup === "mine",
  );
  const codes = new Set(mine.map((agent) => agent.code));
  const team = <T extends { code: string }>(rows: T[]) =>
    rows.filter((row) => codes.has(row.code));
  const all = <T>(sql: string, ...values: string[]) =>
    db.prepare(sql).all(...values) as T[];

  const lineNow = new Map(
    mine.map((agent) => [agent.code, rosterLine(config, agent)]),
  );
  // A line from the roster replaces the queue tab's, so the two never disagree.
  const history = team(
    all<LineHistory>("SELECT * FROM line_history ORDER BY id"),
  ).map((row) => ({ ...row, line: lineNow.get(row.code) ?? row.line }));
  const historyOf = groupByCode(history);
  const scheduleFor = groupByCode(
    scheduleOf(db, { from: first, to: plusDays(today, 31) }),
  );
  const attendance = team(attendanceOf(db, { from: first, to: today }));
  const attendanceFor = groupByCode(attendance);
  const details = new Map(
    all<{ code: string; date: string; fields: string }>(
      "SELECT code,date,fields FROM attendance_paste_details WHERE date>=? AND date<=?",
      first,
      today,
    ).map((row) => [row.code + "|" + row.date, JSON.parse(row.fields)]),
  );
  const coachingsFor = groupByCode(
    all<CoachingRow>(
      "SELECT c.id,c.code,c.date,c.type,c.reasons,c.evidence,c.what_happened,c.what_was_said,c.next_step,c.acknowledged,c.measure,c.target,c.created_at,d.objective,d.went_well,d.could_be_better,d.action_items,d.support,d.expectations,d.topics,COALESCE(d.source,'app') AS source,d.updated_at FROM coachings c LEFT JOIN coaching_details d ON d.coaching_id=c.id ORDER BY c.date DESC,c.id DESC",
    ),
  );
  const followUpsFor = groupByCode(
    all<FollowUp>("SELECT * FROM coaching_followups ORDER BY date,id"),
  );
  const qaFor = groupByCode(
    all<Evaluation>("SELECT * FROM qa_evaluations ORDER BY date,id"),
  );
  const privateNotesFor = groupByCode(
    all<NoteRow>("SELECT * FROM private_notes ORDER BY date DESC,id DESC"),
  );
  const dismissals = all<Dismissal>("SELECT * FROM flag_dismissals");
  // A reminder hides its flag until the date, unless a new fact arrives.
  const reminders = all<Dismissal>(
    "SELECT id,facts,reason,created_at AS dismissed_at FROM item_actions WHERE kind='remind' AND until>?",
    today,
  );
  const overrides = overridesOf(db, cycle.from, cycle.to);
  const departures = departuresOf(db);
  const pauses = pausesOf(db);
  const excusedNow = excusedIn(db, cycle.from);
  const hand = handAgentsOf(db);
  const { wrongShiftMinutes, shiftLengthHours } = schedulePreferences(db);
  const patterns = patternsOf(db);
  // The last day the dated schedule tab has anything for the team.
  const coveredUntil = db
    .prepare("SELECT MAX(date) FROM schedule_days WHERE raw<>''")
    .pluck()
    .get() as string | null;
  const answered = new Set(
    all<{ id: string }>(
      "SELECT id FROM item_actions WHERE id LIKE 'leaver|%'",
    ).map((row) => row.id),
  );
  const mtdFor = groupByCode(
    mtdForCycle(db, cycle)
      ? all<MtdRow>(
          "SELECT code,sync_date,fields FROM attendance_mtd_snapshots WHERE cycle_start=? AND cycle_end=? ORDER BY sync_date",
          cycle.from,
          cycle.to,
        )
      : [],
  );
  const callDays = team(readCallDays(db));
  const callSettings = { ...defaultCallSettings, ...settings };
  const callRows = callPeriodRows(callDays, "", cycle, today);
  const incidentsFor = groupByCode(readIncidents(db));
  const qaConnected = !!config.sources.qa?.enabled;
  const { quietPatterns } = comfortPreferences(db);
  const heard = ({ id }: { id: string }) =>
    !quietPatterns.includes(
      id.startsWith("late-")
        ? "late-weekday"
        : (id as (typeof quietPatterns)[number]),
    );

  const agents = mine.map((agent) => {
    const { code } = agent;
    const calls = compareCalls(agent, mine, callRows, callSettings);
    const incidents = incidentsFor(code).filter((row) =>
      within(row.date, cycle),
    );
    // The owner's leaver record ends the agent's days; history before stays.
    const departure = departures.get(code) ?? null;
    const lastDay = departure?.date ?? "9999-12-31";
    const hireDate = agent.hireDate ?? "";
    const days = attendanceFor(code)
      .filter((row) => row.date <= lastDay)
      .map((row) => {
        const facts = dayFacts(
          row,
          details.get(code + "|" + row.date),
          breakLabel ?? "Exceeded",
        );
        if (facts.date < hireDate) facts.missing = 0;
        return facts;
      });
    const left = departure && departure.date < asOf ? departure : null;
    const found = departure ? null : wfmLeft(days);
    const suggested =
      found && !answered.has(`leaver|${code}|${found.since}`) ? found : null;
    const pause = pauseOn(pauses, code, asOf);
    const excused = excusedNow.get(code) ?? null;
    // No coaching target while away, excused or gone.
    const exempt: "paused" | "excused" | "leaving" | null = pause
      ? "paused"
      : excused !== null
        ? "excused"
        : suggested
          ? "leaving"
          : null;
    const counted = (day: DayFacts) =>
      !pauseOn(pauses, code, day.date) &&
      !(suggested && day.date >= suggested.since) &&
      day.date >= hireDate;
    let ncnsStreak = 0;
    for (const [index, day] of days.entries()) {
      ncnsStreak =
        day.absence === "NCNS"
          ? (index > 0 && days[index - 1].date === plusDays(day.date, -1)
              ? ncnsStreak
              : 0) + 1
          : 0;
      day.ncnsStreak = ncnsStreak;
    }
    const current = days.filter((day) => within(day.date, cycle));
    const dated = scheduleFor(code);
    const lines = historyOf(code);
    const plan = (date: string) =>
      date > lastDay ? null : plannedDay(code, date, dated, lines, config);
    const recordedOn = new Map(days.map((day) => [day.date, day]));
    const isOff = (date: string) =>
      (recordedOn.get(date)?.status ?? plan(date)?.status) === "Off Day";

    // WFM MTD stays visible for comparison only. Effective daily facts drive
    // every operational count, including corrections and waivers.
    const latestMtd = mtdFor(code).at(-1);
    const mtd = latestMtd
      ? (JSON.parse(latestMtd.fields) as Record<string, unknown>)
      : null;
    const late = current.filter(isLate);
    const missing = current.filter(isMissing);
    const counts = {
      source: "daily" as const,
      lateCount: late.length,
      lateMinutes: sum(late, "late"),
      missingMinutes: sum(missing, "missing"),
      missingDays: missing.length,
      breakCount: current.filter((day) => day.breakExceeded).length,
      breakMinutes: sum(current, "breakMinutes"),
      absences: current.filter(
        (day) => day.status === "Absent" && !day.cleared?.absence,
      ).length,
      reportedDays: current.length,
    };

    const coaching = coachingsFor(code);
    const followUps = followUpsFor(code);
    // Only owner-entered coachings (app or outside) count. QA sessions never feed this KPI.
    const done = coaching.filter((row) => within(row.date, cycle)).length;
    const expected = exempt
      ? 0
      : expectedCoachings(
          settings.coachingTarget,
          cycle.elapsed,
          cycle.totalDays,
        );
    const notes = notesOf(db, "code=?", [code]);
    const due: DueFollowUp[] = [
      ...followUps
        .filter((row) => row.state === "open" && row.date <= today)
        .map((row) => {
          const from = coaching.find((c) => c.id === row.coaching_id)!;
          return {
            key: "followup-" + row.id,
            date: row.date,
            detail: agreedText(from.next_step),
          };
        }),
      ...notes
        .filter(
          (note) =>
            !note.done && !!note.followUpDate && note.followUpDate <= today,
        )
        .map((note) => ({
          key: "note-followup-" + note.id,
          date: note.followUpDate!,
          detail: note.nextStep
            ? agreedText(note.nextStep)
            : "From an earlier note",
        })),
    ];

    const qa = qaFor(code);
    const currentQa = qa.filter((row) => within(row.date, cycle));
    const patternsFound = findPatterns(days, current, isOff).filter(heard);
    // Login and logout both well before WFM's shift: the shift is likely wrong.
    const length = (() => {
      const own = patterns
        .filter((row) => row.code === code)
        .flatMap((row) => [...row.pattern.a, ...(row.pattern.b ?? [])]);
      const template = lines.at(-1)
        ? (JSON.parse(lines.at(-1)!.template) as string[])
        : [];
      for (const raw of template) {
        const cell = readCell(raw, config.statusMap);
        if (cell?.start && cell.end) return spanMinutes(cell.start, cell.end);
      }
      const shift = own.find((row) => row?.end);
      if (shift) return spanMinutes(shift.start, shift.end);
      return shiftLengthHours === null ? null : shiftLengthHours * 60;
    })();
    const wrongShifts = current.flatMap((day) => {
      const early = wrongShiftMinutes;
      if (
        early === null ||
        length === null ||
        !day.shift ||
        !day.login ||
        !day.logout ||
        !counted(day) ||
        overrides.get(code + "|" + day.date)?.shift_start
      )
        return [];
      const end = addMinutes(day.shift, length);
      return clockDiff(day.login, day.shift) <= -early &&
        clockDiff(day.logout, end) <= -early
        ? [{ day, end }]
        : [];
    });
    // Until the owner decides, that day's missing time cannot make URGENT.
    const undecided = new Set(
      wrongShifts
        .filter(
          ({ day }) =>
            !dismissals.some(
              (row) => row.id === flagId(code, cycle.from, "shift-" + day.date),
            ),
        )
        .map(({ day }) => day.date),
    );
    const unsure = (day: DayFacts) =>
      undecided.has(day.date) ? { ...day, missing: 0 } : day;
    const flagDays = days.filter(counted).map(unsure);
    const flagCycle = current.filter(counted).map(unsure);
    const dropped = current.filter((day) => !counted(day));
    const flagCounts = {
      ...counts,
      lateCount: counts.lateCount - dropped.filter(isLate).length,
      lateMinutes: counts.lateMinutes - sum(dropped.filter(isLate), "late"),
      missingMinutes:
        counts.missingMinutes -
        sum(dropped.filter(isMissing), "missing") -
        sum(
          current.filter((day) => undecided.has(day.date) && isMissing(day)),
          "missing",
        ),
    };
    // Gone or paused agents raise nothing at all.
    const silent = !!left || !!pause || !!suggested;
    const flagInput = {
      settings,
      today,
      active: agent.active,
      cycle: flagCycle,
      days: flagDays,
      counts: flagCounts,
      coaching: { done, expected },
      followUps: due,
      qa: {
        connected: qaConnected,
        average: average(currentQa),
        latest: qa.at(-1) ?? null,
        evaluations: currentQa,
      },
      patterns: patternsFound,
    };
    const unexplained = (rows: DayFacts[]) =>
      rows.filter(
        (day) =>
          day.correction?.state !== "explained" || !!day.correction.warning,
      );
    const explained = flagCycle.filter(
      (day) => day.correction?.state === "explained" && !day.correction.warning,
    );
    const actionable = silent
      ? []
      : [
          ...wrongShifts.map(({ day, end }) => ({
            kind: "shift-" + day.date,
            severity: "SOON" as const,
            action: "Review" as const,
            reason: "Probably the wrong shift in WFM",
            detail: `${shortDate(day.date)}: worked ${clockTime(day.login)} to ${clockTime(day.logout)}, but WFM has ${clockTime(day.shift)} to ${clockTime(end)}.`,
            facts: [day.date],
            worked: { date: day.date, start: day.login!, end: day.logout! },
          })),
          ...callCandidates(code, calls, callRows, agent.active),
          ...incidentCandidates(
            incidents.filter((row) => !pauseOn(pauses, code, row.date)),
            settings,
          ),
          ...candidateFlags({
            ...flagInput,
            cycle: unexplained(flagCycle),
            days: unexplained(flagDays),
            counts: {
              ...flagCounts,
              lateCount: Math.max(
                0,
                flagCounts.lateCount - explained.filter(isLate).length,
              ),
              lateMinutes: Math.max(
                0,
                flagCounts.lateMinutes - sum(explained, "late"),
              ),
              missingMinutes: Math.max(
                0,
                flagCounts.missingMinutes - sum(explained, "missing"),
              ),
            },
            patterns: findPatterns(
              unexplained(flagDays),
              unexplained(flagCycle),
              isOff,
            ).filter(heard),
          }),
        ];
    const explainedFlags = silent
      ? []
      : candidateFlags(flagInput).filter(
          (flag) => !actionable.some((item) => item.kind === flag.kind),
        );
    const flags: (Flag & { facts: string[] })[] = [
      ...openFlags(code, cycle.from, actionable, [...dismissals, ...reminders]),
      ...openFlags(code, cycle.from, explainedFlags, []).map((flag) => ({
        ...flag,
        state: "explained" as const,
        severity: "LATER" as const,
        reason: `Explained · ${flag.reason}`,
        detail: days
          .filter(
            (day) =>
              day.correction?.state === "explained" &&
              flag.facts.some((fact) => fact.startsWith(day.date)),
          )
          .map((day) => `${day.date}: ${day.correction!.note}`)
          .join(" · "),
      })),
    ];
    // Days cleared by the owner whose source values have since changed.
    for (const row of overrides.values()) {
      if (row.code !== code || silent) continue;
      const checked = (
        [
          ["late", row.late, "m late"],
          ["missing", row.missing, "m missing"],
          ["break", row.brk, "m break"],
          ["status", row.absence, ""],
        ] as const
      ).filter(([, cleared]) => cleared);
      const now = checked.length ? wfmFacts(db, config, code, row.date) : null;
      if (!now) continue;
      const seen = JSON.parse(row.facts) as Partial<typeof now>;
      const differences = checked
        .filter(([key]) => seen[key] !== undefined && seen[key] !== now[key])
        .map(([key, , unit]) => `${seen[key]}${unit} → ${now[key]}${unit}`);
      if (differences.length)
        flags.push({
          id: `${code}|${cycle.from}|changed-${row.date}`,
          code,
          kind: "changed-" + row.date,
          severity: "LATER",
          reason: "This changed after you cleared it",
          detail: `${row.date}: ${differences.join(", ")}`,
          action: "Review",
          token: differences.join("|"),
          facts: [row.date],
        });
    }
    // Asked once, until the owner answers yes or no.
    const notice = (
      kind: string,
      reason: string,
      detail: string,
      action: Flag["action"],
      facts: string[],
    ) =>
      flags.push({
        id: flagId(code, cycle.from, kind),
        code,
        kind,
        severity: "SOON",
        reason,
        detail,
        action,
        href: "/agent/" + encodeURIComponent(code),
        token: facts.join("|"),
        facts,
      });
    if (suggested && !pause)
      notice(
        "leaver",
        `WFM shows ${suggested.label} since ${shortDate(suggested.since)}. Mark as left?`,
        "Flags are paused from that date until you answer.",
        "Review",
        [suggested.since],
      );
    const open = left
      ? checklistOf(db, code).filter((row) => row.state === "open")
      : [];
    if (open.length)
      notice(
        "leaver-checklist",
        `Leaver checklist: ${open.length} open`,
        open.map((row) => row.item).join(" · "),
        "View",
        [],
      );
    for (const flag of flags) {
      flag.parts =
        flag.kind === "late"
          ? ["late"]
          : flag.kind === "missing" || flag.kind === "missing-days"
            ? ["missing"]
            : flag.kind === "breaks"
              ? ["break"]
              : flag.kind === "absence"
                ? ["absence"]
                : flag.kind.startsWith("pattern-")
                  ? ["late", "missing", "break"]
                  : [];
      flag.dates = [
        ...new Set(
          flag.facts
            .map((fact) => fact.slice(0, 10))
            .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)),
        ),
      ];
      // A follow-up is about its due date, not about that day's attendance.
      const provenance = days
        .filter(
          (day) =>
            !flag.kind.includes("followup") &&
            (day.correction || day.effective?.halfLeave) &&
            flag.facts.some((fact) => fact.startsWith(day.date)),
        )
        .map((day) => `${shortDate(day.date)}: ${attendanceLabel(day)}`);
      if (provenance.length) flag.detail += " · " + provenance.join(" · ");
    }

    const calendar = datesBetween(cycle.from, cycle.to).map((date) => ({
      date,
      schedule: plan(date),
      attendance: recordedOn.get(date) ?? null,
    }));
    const cycleTotals = cycles.map((range) => {
      const rows: DayFacts[] = days.filter((day) => within(day.date, range));
      return {
        ...range,
        reported: rows.length,
        lateCount: rows.filter(isLate).length,
        lateMinutes: sum(rows, "late"),
        missingMinutes: sum(rows, "missing"),
        qa: average(qa.filter((row) => within(row.date, range))),
      };
    });

    return {
      ...agent,
      departure,
      left,
      suggestedLeft: suggested,
      pause,
      excused,
      exempt,
      handAdded: hand.get(code)?.merged === 0,
      line:
        lineNow.get(code) ??
        lines.filter((row) => row.changed_on <= today).at(-1)?.line ??
        (hand.get(code)?.line || null),
      lineTemplate: lines.at(-1)
        ? (JSON.parse(lines.at(-1)!.template) as string[])
        : null,
      counts,
      calls,
      incidents,
      calendar,
      next14: datesBetween(today, plusDays(today, 13)).map((date) => ({
        date,
        schedule: plan(date),
      })),
      upcoming: datesBetween(today, plusDays(today, 30)).map((date) => ({
        date,
        schedule: plan(date),
      })),
      recent: datesBetween(plusDays(today, -14), yesterday).map((date) => ({
        date,
        attendance: recordedOn.get(date) ?? null,
        schedule: plan(date),
      })),
      coaching: coaching.map((row) => ({
        ...row,
        outcome: stepOutcome(
          row,
          followUps.find((f) => f.coaching_id === row.id)?.date ?? null,
          days,
        ),
      })),
      coachingDone: done,
      coachingExpected: expected,
      followUps,
      qa,
      qaAverage: average(currentQa),
      priorQaAverage: average(qa.filter((row) => within(row.date, prior))),
      patterns: patternsFound,
      breakStreak: breakStreak(days).length,
      flags,
      cycles: cycleTotals,
      mtd,
      mtdSyncedOn: latestMtd?.sync_date ?? null,
      notes,
      privateNotes: privateNotesFor(code),
      dismissals: dismissals.filter((row) => row.id.startsWith(code + "|")),
    };
  });

  const flags = sortFlags(
    agents
      .flatMap((agent) => agent.flags)
      .filter((flag) => flag.state !== "explained"),
  );
  const unknown = statusMapView(db, config).unmapped;
  for (const label of [
    ...new Set(unknown.map((row) => row.label.toLowerCase())),
  ]) {
    const agent = agents.find((row) => row.active);
    const hidden = [...dismissals, ...reminders].some(
      (row) => row.id === `status-map|${label}`,
    );
    if (agent && !hidden)
      flags.push({
        id: `status-map|${label}`,
        code: agent.code,
        kind: "status-map",
        href: "/settings#status-labels",
        severity: "LATER",
        reason: `Leave/status: ${label}, not mapped yet`,
        detail: "One label to map for the team",
        action: "Map it",
        token: label,
        facts: [label],
      });
  }
  const scheduleCoverage = coveredUntil
    ? {
        until: coveredUntil,
        ended: coveredUntil < today,
        soon: coveredUntil >= today && coveredUntil <= plusDays(today, 14),
      }
    : null;
  return {
    today,
    yesterday,
    cycle,
    prior,
    settings,
    scheduleCoverage,
    agents,
    flags,
    lineHistory: history,
    qaConnected,
    callDays,
    attendanceThrough:
      attendance.reduce(
        (latest, row) => (row.date > latest ? row.date : latest),
        "",
      ) || null,
  };
}
export type DashboardData = ReturnType<typeof dashboardData>;
export type V2Agent = DashboardData["agents"][number];
