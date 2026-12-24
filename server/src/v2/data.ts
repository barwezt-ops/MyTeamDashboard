// Composes the V2 read model from synced data and owner records. It covers the
// owner's team only.
import { statusLabels } from "../db/statusLabels.js";
import { statusMapView } from "./statusMap.js";
import { overridesOf } from "../db/overrides.js";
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
  openFlags,
  sortFlags,
  type Dismissal,
  type DueFollowUp,
} from "./flags.js";
import { stepOutcome } from "./outcomes.js";
import { breakStreak, findPatterns } from "./patterns.js";
import { plannedDay, type LineHistory } from "./sources.js";
import { readIncidents, incidentCandidates } from "./incidents.js";
import { readSettings } from "./settings.js";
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

  const history = team(
    all<LineHistory>("SELECT * FROM line_history ORDER BY id"),
  );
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

  const agents = mine.map((agent) => {
    const { code } = agent;
    const calls = compareCalls(agent, mine, callRows, callSettings);
    const incidents = incidentsFor(code).filter((row) =>
      within(row.date, cycle),
    );
    const days = attendanceFor(code).map((row) =>
      dayFacts(
        row,
        details.get(code + "|" + row.date),
        breakLabel ?? "Exceeded",
      ),
    );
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
    const plan = (date: string) => plannedDay(code, date, dated, lines, config);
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
    const expected = expectedCoachings(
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
            detail: `Agreed: ${from.next_step}`,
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
            ? `Agreed: ${note.nextStep}`
            : "From an earlier note",
        })),
    ];

    const qa = qaFor(code);
    const currentQa = qa.filter((row) => within(row.date, cycle));
    const patterns = findPatterns(days, current, isOff);
    const flagInput = {
      settings,
      today,
      active: agent.active,
      cycle: current,
      days,
      counts,
      coaching: { done, expected },
      followUps: due,
      qa: {
        connected: qaConnected,
        average: average(currentQa),
        latest: qa.at(-1) ?? null,
        evaluations: currentQa,
      },
      patterns,
    };
    const unexplained = (rows: DayFacts[]) =>
      rows.filter(
        (day) =>
          day.correction?.state !== "explained" || !!day.correction.warning,
      );
    const explained = current.filter(
      (day) => day.correction?.state === "explained" && !day.correction.warning,
    );
    const actionable = [
      ...callCandidates(code, calls, callRows, agent.active),
      ...incidentCandidates(incidents, settings),
      ...candidateFlags({
        ...flagInput,
        cycle: unexplained(current),
        days: unexplained(days),
        counts: {
          ...counts,
          lateCount: Math.max(
            0,
            counts.lateCount - explained.filter(isLate).length,
          ),
          lateMinutes: Math.max(0, counts.lateMinutes - sum(explained, "late")),
          missingMinutes: Math.max(
            0,
            counts.missingMinutes - sum(explained, "missing"),
          ),
        },
        patterns: findPatterns(unexplained(days), unexplained(current), isOff),
      }),
    ];
    const explainedFlags = candidateFlags(flagInput).filter(
      (flag) => !actionable.some((item) => item.kind === flag.kind),
    );
    const flags = [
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
      if (row.code !== code) continue;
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
      const provenance = days
        .filter(
          (day) =>
            (day.correction || day.effective?.halfLeave) &&
            flag.facts.some((fact) => fact.startsWith(day.date)),
        )
        .map((day) => `${day.date}: ${attendanceLabel(day)}`);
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
      line: lines.filter((row) => row.changed_on <= today).at(-1)?.line ?? null,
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
      patterns,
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
  return {
    today,
    yesterday,
    cycle,
    prior,
    settings,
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
