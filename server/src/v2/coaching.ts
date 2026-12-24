// The Coaching hub: pace, who needs it, prep facts, follow-ups, history and
// the fairness counts.
import { callAutoFacts } from "./callWording.js";
import {
  countedIncident,
  incidentLine,
  incidentEvidenceId,
} from "./incidents.js";
import type { DashboardData, V2Agent } from "./data.js";
import {
  isLate,
  isMissing,
  isDisqualifyingAbsence,
  sum,
  waiverLabels,
  type DayFacts,
} from "./facts.js";
import { needsAttention } from "./grid.js";
import { coachingTotals } from "./home.js";
import { outcomeText } from "./profile.js";
import type { reasons } from "./choices.js";
import * as say from "./templates.js";
import { attendanceLabel } from "../db/corrections.js";

import { coachingLists } from "./coachingTemplate.js";

type Reason = (typeof reasons)[number];

/** Open questions for the conversation. They are prompts, not scripts. */
export const prompts: Record<Reason, string[]> = {
  attendance: [
    "Looking at these dates together, what do you notice?",
    "What would make the start of the shift easier to keep to?",
    "What will you do on the next shift, and how will we both know?",
  ],
  quality: [
    "Which part of a recent call are you happy with?",
    "Which step in the evaluation form is least clear to you?",
    "What is one thing you want to try on the next calls?",
  ],
  behaviour: [
    "How do you understand the expectation we are discussing?",
    "What made it hard to meet on those occasions?",
    "What do you commit to, and by when?",
  ],
  recognition: [
    "What are you most pleased with this cycle?",
    "What helps you keep it up?",
    "Is there something you would like to share with the team?",
  ],
};

function history(data: DashboardData) {
  return data.agents
    .flatMap((agent) =>
      agent.coaching.map((row) => {
        const followUp = agent.followUps.find((f) => f.coaching_id === row.id);
        return {
          id: row.id,
          code: agent.code,
          name: say.shortName(agent),
          fullName: agent.fullName || agent.firstName,
          account: agent.account,
          date: row.date,
          type: row.type,
          source: row.source,
          updatedAt: row.updated_at,
          objective: row.objective,
          wentWell: row.went_well,
          couldBeBetter: row.could_be_better,
          actionItems:
            row.action_items === null
              ? null
              : (JSON.parse(row.action_items) as string[]),
          support: row.support,
          expectations: row.expectations,
          topics:
            row.topics === null ? [] : (JSON.parse(row.topics) as string[]),
          evidence: JSON.parse(row.evidence) as string[],
          measure: row.measure,
          target: row.target,
          reasons: JSON.parse(row.reasons) as Reason[],
          whatHappened: row.what_happened,
          whatWasSaid: row.what_was_said,
          nextStep: row.next_step,
          acknowledged: !!row.acknowledged,
          followUpDate: followUp?.date ?? null,
          step: outcomeText(
            row.measure,
            row.outcome,
            followUp?.date ?? null,
            followUp?.state ?? null,
          ),
        };
      }),
    )
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
}

function followUps(data: DashboardData) {
  const { today } = data;
  const when = (date: string) =>
    date < today ? "overdue" : date === today ? "today" : "upcoming";
  const rows = data.agents.flatMap((agent) => {
    if (agent.left) return [];
    const name = say.shortName(agent);
    return [
      ...agent.followUps.map((row) => {
        const coaching = agent.coaching.find((c) => c.id === row.coaching_id)!;
        return {
          key: "followup-" + row.id,
          coachingId: row.coaching_id,
          kind: "coaching" as const,
          id: row.id,
          code: agent.code,
          name,
          date: row.date,
          state: row.state as string,
          group: row.state === "open" ? when(row.date) : "closed",
          agreed: coaching.next_step,
          from: coaching.date,
          measured: outcomeText(
            coaching.measure,
            coaching.outcome,
            row.date,
            "open",
          ),
        };
      }),
      ...agent.notes.flatMap((note) =>
        note.followUpDate && !note.done
          ? [
              {
                key: "note-" + note.id,
                coachingId: null,
                kind: "note" as const,
                id: note.id,
                code: agent.code,
                name,
                date: note.followUpDate,
                state: "open",
                group: when(note.followUpDate),
                agreed: note.nextStep || note.whatHappened,
                from: note.date,
                measured: null,
              },
            ]
          : [],
      ),
    ];
  });
  return rows.sort(
    (a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name),
  );
}

export function coachingView(data: DashboardData) {
  const totals = coachingTotals(data);
  const target = data.settings.coachingTarget;
  // Today still counts as a day to get coaching done.
  const daysToFinish = data.cycle.daysLeft + (data.cycle.elapsed ? 1 : 0);
  const agents = data.agents
    .filter((agent) => agent.active)
    .map((agent) => ({
      code: agent.code,
      name: say.shortName(agent),
      done: agent.coachingDone,
      suggestedTopics: coachingFacts(data, agent).suggestedTopics,
      flags: needsAttention(agent),
      exempt: agent.exempt,
      behind:
        !agent.exempt &&
        agent.coachingDone < target &&
        agent.coachingDone < agent.coachingExpected,
      last: agent.coaching[0]?.date ?? null,
    }))
    // Needs it most: open flags, then fewest this cycle, then longest ago.
    .sort(
      (a, b) =>
        b.flags - a.flags ||
        a.done - b.done ||
        (a.last ?? "").localeCompare(b.last ?? "") ||
        a.name.localeCompare(b.name),
    );
  const rows = history(data);
  const fairness = data.agents
    .filter((agent) => agent.active)
    .map((agent) => {
      const count = (list: typeof rows) => ({
        coachings: list.length,
        outside: list.filter((row) => row.source === "outside").length,
        corrective: list.filter((row) => row.type === "corrective").length,
        recognition: list.filter((row) => row.type === "recognition").length,
        followUp: list.filter((row) => row.type === "follow-up").length,
      });
      const own = rows.filter((row) => row.code === agent.code);
      const inCycle = (date: string) =>
        date >= data.cycle.from && date <= data.cycle.to;
      const notes = [...agent.privateNotes, ...agent.notes];
      return {
        code: agent.code,
        name: say.shortName(agent),
        cycle: {
          ...count(own.filter((row) => inCycle(row.date))),
          notes: notes.filter((note) => inCycle(note.date)).length,
        },
        all: { ...count(own), notes: notes.length },
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    choices: data.agents.map((agent) => ({
      code: agent.code,
      name: say.shortName(agent),
    })),
    settings: data.settings,
    today: data.today,
    cycle: { from: data.cycle.from, to: data.cycle.to },
    totals,
    daysToFinish,
    pace: say.coachingPace(totals.done, totals.total, daysToFinish),
    summary: `${totals.done} of ${totals.total} done this cycle. ${say.coachingStanding(totals)}${totals.excused ? ` ${totals.excused} excused.` : ""}`,
    agents,
    followUps: followUps(data),
    history: rows,
    fairness,
  };
}
export type CoachingView = ReturnType<typeof coachingView>;

const dayLines = (days: DayFacts[], describe: (day: DayFacts) => string) =>
  days.map(
    (day) =>
      `${say.shortDate(day.date)}: ${describe(day)}${day.correction ? ` · ${attendanceLabel(day)}` : ""}`,
  );

/** Facts pulled together for one conversation. */
export function prepView(data: DashboardData, code: string) {
  const agent: V2Agent | undefined = data.agents.find(
    (row) => row.code === code,
  );
  if (!agent) return null;
  const days = agent.calendar.flatMap((day) =>
    day.attendance ? [day.attendance] : [],
  );
  const late = days.filter(isLate);
  const missing = days.filter(isMissing);
  const absent = days.filter(isDisqualifyingAbsence);
  const breaks = days.filter((day) => day.breakExceeded);
  const section = (title: string, summary: string, lines: string[]) => ({
    title,
    summary,
    lines,
  });
  const qaScores = agent.qa.slice(-5);
  const last = agent.coaching[0];
  const lastFollowUp =
    last && agent.followUps.find((row) => row.coaching_id === last.id);
  const sections = [
    section(
      "Corrections and explanations",
      "Original WFM status retained. Notes stay local.",
      days
        .filter((day) => day.correction)
        .map(
          (day) =>
            `${say.shortDate(day.date)}: ${attendanceLabel(day)} · ${[...waiverLabels(day), day.correction!.note].join(" · ")}`,
        ),
    ),
    section(
      "Lateness this cycle",
      late.length
        ? `${say.plural(agent.counts.lateCount, "incident")}, ${say.spokenMinutes(agent.counts.lateMinutes)} in total.`
        : "No lateness recorded.",
      dayLines(late, (day) => say.spokenMinutes(day.late!)),
    ),
    section(
      "Missing time",
      missing.length
        ? `${say.duration(agent.counts.missingMinutes)} across ${say.plural(missing.length, "day")}.`
        : "No missing time recorded.",
      dayLines(missing, (day) => say.duration(day.missing)),
    ),
    section(
      "Absences",
      absent.length
        ? `${say.plural(absent.length, "day")} recorded.`
        : "No absence recorded.",
      dayLines(absent, (day) => day.absence ?? day.status),
    ),
    section(
      "Break exceeds",
      breaks.length
        ? [
            `Exceeded on ${say.plural(breaks.length, "day")}`,
            say.overInTotal(sum(breaks, "breakMinutes")),
          ]
            .filter(Boolean)
            .join(", ") + "."
        : "No exceeded break recorded.",
      dayLines(breaks, (day) =>
        day.breakMinutes
          ? `${say.breakOver(day.breakMinutes)} over`
          : "exceeded",
      ),
    ),
    ...(["breaks", "roaming"] as const).map((kind) => {
      const rows = agent.incidents.filter((row) => row.kind === kind);
      return section(
        kind === "breaks" ? "Break violations" : "Roaming",
        say.plural(
          rows.filter((row) => countedIncident(row, data.settings)).length,
          "counted incident",
        ) + " this cycle.",
        rows.map((row) => incidentLine(row, data.settings)),
      );
    }),
    section(
      "Quality",
      agent.qaAverage !== null
        ? `Cycle average ${agent.qaAverage.toFixed(1)}%${
            agent.priorQaAverage === null
              ? "."
              : `, last cycle ${agent.priorQaAverage.toFixed(1)}%.`
          }`
        : data.qaConnected
          ? "No evaluation this cycle."
          : "QA is not connected.",
      qaScores.map((row) => `${say.shortDate(row.date)}: ${row.score}%`),
    ),
    section(
      "Last coaching",
      last
        ? `${say.shortDate(last.date)}. Agreed: ${last.next_step}`
        : "No earlier coaching recorded.",
      last
        ? [
            outcomeText(
              last.measure,
              last.outcome,
              lastFollowUp?.date ?? null,
              lastFollowUp?.state ?? null,
            ),
          ].map((step) => `${say.sentenceCase(step.result)}. ${step.text}`)
        : [],
    ),
    section(
      "Patterns",
      agent.patterns.length
        ? `${say.plural(agent.patterns.length, "pattern")} in the recorded days.`
        : "No repeating pattern in the recorded days.",
      agent.patterns.map((pattern) => pattern.text),
    ),
  ];
  const evidence = [
    ...agent.incidents.map((row) => ({
      id: incidentEvidenceId(row),
      label: incidentLine(row, data.settings),
    })),
    ...agent.flags
      .filter((flag) => flag.kind !== "pace")
      .map((flag) => ({
        id: flag.id,
        label: `${flag.severity}: ${flag.reason}`,
      })),
    ...days
      .filter(
        (day) =>
          isLate(day) || isMissing(day) || day.breakExceeded || day.absence,
      )
      .reverse()
      .map((day) => ({
        id: `${code}|${day.date}`,
        label: `${say.shortDate(day.date)}: ${[
          isLate(day) ? `late ${say.duration(day.late)}` : "",
          isMissing(day) ? `missing ${say.duration(day.missing)}` : "",
          day.breakExceeded ? say.breakIncident(day.breakMinutes) : "",
          day.absence ?? "",
        ]
          .filter(Boolean)
          .join(", ")}`,
      })),
  ];
  return {
    code,
    name: agent.fullName || agent.firstName,
    choices: data.agents.map((agent) => ({
      code: agent.code,
      name: say.shortName(agent),
    })),
    settings: data.settings,
    today: data.today,
    cycle: { from: data.cycle.from, to: data.cycle.to },
    done: agent.coachingDone,
    target: data.settings.coachingTarget,
    lateMinutes: Math.round(sum(late, "late")),
    sections,
    evidence,
    // Reasons the record suggests come first. All four are always available.
    suggested: [
      late.length || missing.length || absent.length || breaks.length
        ? "attendance"
        : "recognition",
    ] as Reason[],
    prompts,
    ...coachingFacts(data, agent),
    previous: last
      ? {
          id: last.id,
          date: last.date,
          actionItems:
            last.action_items === null
              ? last.next_step
              : (JSON.parse(last.action_items) as string[]).join("; "),
          outcome: outcomeText(
            last.measure,
            last.outcome,
            lastFollowUp?.date ?? null,
            lastFollowUp?.state ?? null,
          ),
        }
      : null,
  };
}
export type PrepView = NonNullable<ReturnType<typeof prepView>>;

/** Uses the same effective calendar and counted incident filter as prepView. */
export function coachingFacts(data: DashboardData, agent: V2Agent) {
  const days = agent.calendar.flatMap((day) =>
    day.attendance ? [day.attendance] : [],
  );
  const late = days.filter(isLate),
    missing = days.filter(isMissing);
  const breaks = days.filter((day) => day.breakExceeded);
  const incidents = (kind: "breaks" | "roaming") =>
    agent.incidents.filter(
      (row) => row.kind === kind && countedIncident(row, data.settings),
    );
  const violations = incidents("breaks"),
    roaming = incidents("roaming");
  const absent = days.filter(isDisqualifyingAbsence);
  const absences = new Map<string, number>();
  for (const day of absent) {
    const label = day.absence ?? (day.raw.trim() || day.status);
    absences.set(label, (absences.get(label) ?? 0) + 1);
  }
  const clock = (n: number) =>
    Math.floor(Math.round(n) / 60) +
    ":" +
    String(Math.round(n) % 60).padStart(2, "0");
  const dates = (rows: { date: string }[]) =>
    rows
      .map((row) => row.date)
      .sort()
      .map(say.shortDate)
      .join(", ");
  const topics = coachingLists.couldBeBetter;
  const facts: Record<string, string> = {
    ...callAutoFacts(
      agent.calls.metrics,
      agent.calls.queue.aht,
      agent.calls.peerLabel,
      agent.calls.enough,
    ),
    [topics[0]]: late.length
      ? "Punctuality. " +
        say.plural(late.length, "late incident") +
        " (" +
        clock(sum(late, "late")) +
        " total lateness) this cycle."
      : "Punctuality.",
    [topics[1]]: missing.length
      ? "Missing time. " +
        clock(sum(missing, "missing")) +
        " total missing this cycle."
      : "Missing time.",
    [topics[2]]: breaks.length
      ? "Break exceeding. Exceeded on " +
        say.plural(breaks.length, "day") +
        (breaks.every((day) => day.breakMinutes !== null)
          ? " (" +
            Math.round(sum(breaks, "breakMinutes")) +
            " min over in total)"
          : "") +
        " this cycle."
      : "Break exceeding.",
    [topics[3]]: violations.length
      ? (violations.length === 1 ? "Break violation. " : "Break violations. ") +
        violations.length +
        " this cycle: " +
        dates(violations) +
        "."
      : topics[3] + ".",
    [topics[4]]: roaming.length
      ? "Roaming without break. " +
        roaming.length +
        " this cycle: " +
        dates(roaming) +
        "."
      : "Roaming without break.",
    [topics[5]]: absent.length
      ? "Absence. " +
        [...absences].map(([label, n]) => n + " " + label).join(", ") +
        " this cycle."
      : "Absence / NCNS.",
  };
  const qaFact =
    agent.qaAverage === null
      ? null
      : "QA average " +
        agent.qaAverage.toFixed(1) +
        "% this cycle" +
        (agent.priorQaAverage === null
          ? "."
          : " (last cycle " + agent.priorQaAverage.toFixed(1) + "%).");
  return {
    facts,
    qaFact,
    suggestedTopics: [
      ...[
        late.length,
        missing.length,
        breaks.length,
        violations.length,
        roaming.length,
        absent.length,
      ].flatMap((n, i) => (n ? [topics[i]] : [])),
      ...(agent.calls.verdicts.missed === "Needs coaching"
        ? ["Missed calls"]
        : []),
      ...(agent.calls.verdicts.handle === "Needs coaching"
        ? ["Handle time (AHT)"]
        : []),
    ],
  };
}
