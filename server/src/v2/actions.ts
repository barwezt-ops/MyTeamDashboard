// What the owner can do to a flag, a discrepancy or a day.
import { randomUUID } from "node:crypto";
import type { Config } from "../config.js";
import type { Db } from "../db/db.js";
import { record, type Change } from "../db/journal.js";
import { overridesOf, type DayOverride } from "../db/overrides.js";
import { agentsOf, attendanceOf, discrepanciesOf } from "../db/repo.js";
import { statusLabels } from "../db/statusLabels.js";
import { commentLabels } from "../parse/commentStatus.js";
import { datesBetween, daysApart, recentCycles } from "./cycle.js";
import { followupPreferences } from "../db/followup.js";
import { readSettings } from "./settings.js";
import { wfmFacts } from "./wfmFacts.js";
import { dashboardData } from "./data.js";
import { shortName } from "./templates.js";
import type { DiscrepancyRow } from "../api/dto.js";

export const parts = ["late", "missing", "break", "absence"] as const;
export type Part = (typeof parts)[number];
export const defaultReasons = [
  "Approved leave",
  "Wrong shift in sheet",
  "System/IT issue",
  "Off queue/meeting",
  "Proof of work given",
  "WFM fixing it",
  "Other",
];
export class Refused extends Error {}

export function reasonChips(db: Db): string[] {
  const row = db
    .prepare("SELECT value FROM review_lists WHERE key='reasons'")
    .pluck()
    .get() as string | undefined;
  return row ? (JSON.parse(row) as string[]) : defaultReasons;
}
export function saveReasonChips(db: Db, reasons: string[]) {
  db.prepare(
    "INSERT OR REPLACE INTO review_lists(key,value) VALUES ('reasons',?)",
  ).run(JSON.stringify(reasons));
}

const blank = (code: string, date: string): DayOverride => ({
  code,
  date,
  late: 0,
  missing: 0,
  brk: 0,
  absence: 0,
  half: "",
  shift_start: "",
  shift_end: "",
  reason: "",
  note: "",
  facts: "{}",
});
const column = {
  late: "late",
  missing: "missing",
  break: "brk",
  absence: "absence",
} as const;

function overrideChange(
  db: Db,
  config: Config,
  code: string,
  date: string,
  patch: Partial<DayOverride>,
  kind: string,
  reason: string,
): Change {
  const before =
    overridesOf(db, date, date).get(code + "|" + date) ?? blank(code, date);
  const facts = wfmFacts(db, config, code, date);
  return {
    table: "day_overrides",
    key: { code, date },
    row: {
      ...before,
      ...patch,
      reason: reason || before.reason,
      facts: facts ? JSON.stringify(facts) : "{}",
    },
    kind,
    code,
    date,
    reason,
  };
}

const ruleParts: Partial<Record<string, Part[]>> = {
  D2: ["absence"],
  D4: ["missing"],
};

export type Target = {
  type: "flag" | "discrepancy" | "day";
  id?: string;
  code: string;
  dates?: string[];
  token?: string;
};
export type ActionInput = {
  action: "clear" | "hide" | "remind" | "keep" | "reopen";
  targets: Target[];
  parts?: Part[];
  reason: string;
  note?: string;
  until?: string;
};

export function applyAction(
  db: Db,
  config: Config,
  today: string,
  input: ActionInput,
) {
  const { action, reason } = input;
  const changes: Change[] = [];
  const stamp = new Date().toISOString();
  const data = input.targets.some((target) => target.type === "flag")
    ? dashboardData(db, config, today)
    : null;
  // Team-wide items are only in the top-level list.
  const flags = data
    ? [...data.agents.flatMap((agent) => agent.flags), ...data.flags]
    : [];
  const open = input.targets.some((target) => target.type === "discrepancy")
    ? discrepanciesOf(db, "d.state='open'", [], today)
    : [];
  const hide = (
    id: string,
    code: string,
    facts: string[],
    date = "",
  ): Change => ({
    table: "item_actions",
    key: { id },
    row: {
      id,
      kind: action === "clear" ? "clear" : action,
      facts: JSON.stringify(facts),
      until: action === "remind" ? input.until! : "",
      reason,
      created_at: stamp,
    },
    kind: action === "clear" ? "not-an-issue" : action,
    code,
    date,
    reason,
  });
  const clearDay = (code: string, date: string, wanted: Part[]) => {
    if (!wanted.length) return;
    changes.push(
      overrideChange(
        db,
        config,
        code,
        date,
        {
          ...Object.fromEntries(wanted.map((part) => [column[part], 1])),
          ...(input.note ? { note: input.note } : {}),
        },
        "not-an-issue",
        reason,
      ),
    );
  };

  for (const target of input.targets) {
    if (action === "keep" || action === "reopen") {
      for (const date of target.dates ?? []) {
        const row = overridesOf(db, date, date).get(target.code + "|" + date);
        if (!row) throw new Refused("That day has no owner record any more.");
        changes.push(
          overrideChange(
            db,
            config,
            target.code,
            date,
            action === "reopen"
              ? { late: 0, missing: 0, brk: 0, absence: 0 }
              : {},
            action,
            "",
          ),
        );
      }
      continue;
    }
    if (target.type === "flag") {
      const flag = flags.find((item) => item.id === target.id);
      if (!flag || (target.token && flag.token !== target.token))
        throw new Refused("That flag has changed. Refresh and try again.");
      if (action === "clear") {
        const wanted = input.parts ?? flag.parts ?? [];
        const dates = target.dates ?? flag.dates ?? [];
        if (!wanted.length || !dates.length)
          throw new Refused("This flag has no day to clear. Hide it instead.");
        for (const date of dates) clearDay(flag.code, date, wanted);
      } else if (action === "hide") {
        changes.push({
          table: "flag_dismissals",
          key: { id: flag.id },
          row: {
            id: flag.id,
            facts: JSON.stringify((flag as { facts?: string[] }).facts ?? []),
            reason: reason || "Hidden",
            dismissed_at: stamp,
          },
          kind: "hide",
          code: flag.code,
          reason,
        });
      } else
        changes.push(
          hide(flag.id, flag.code, (flag as { facts?: string[] }).facts ?? []),
        );
    } else if (target.type === "discrepancy") {
      const row = open.find((item: DiscrepancyRow) => item.id === target.id);
      if (!row) throw new Refused("That item is no longer open.");
      if (row.members) {
        if (action !== "hide")
          throw new Refused("The team schedule list can only be hidden.");
        changes.push({
          table: "schedule_review_dismissals",
          key: { id: 1 },
          row: {
            id: 1,
            members: JSON.stringify(row.members.map((m) => m.code).sort()),
          },
          kind: "hide",
          reason,
        });
        continue;
      }
      if (action === "clear")
        clearDay(
          row.code,
          row.date,
          input.parts ?? ruleParts[row.ruleId] ?? [],
        );
      changes.push(hide(row.id, row.code, [], row.date));
    } else {
      if (action !== "clear")
        throw new Refused("A day can only be cleared or corrected.");
      const wanted = input.parts ?? [...parts];
      for (const date of target.dates ?? [])
        clearDay(target.code, date, wanted);
    }
  }
  if (!changes.length) throw new Refused("Nothing to change.");
  return { batch: record(db, changes, stamp), count: input.targets.length };
}

export type DayEdit = {
  codes: string[];
  from: string;
  to: string;
  label?: string;
  half?: string;
  waive: Part[];
  shiftStart?: string;
  shiftEnd?: string;
  reason: string;
  note: string;
};

/** Counts what would change, and applies it as one undoable batch. */
export function editDays(
  db: Db,
  config: Config,
  input: DayEdit,
  preview: boolean,
) {
  const map = statusLabels(db, config.statusMap);
  const label = input.label?.trim().toLowerCase();
  const half = input.half?.trim().toLowerCase();
  if (label && (!Object.hasOwn(map, label) || map[label] === "Unknown"))
    throw new Refused("Choose a known status label.");
  if (half && !/^(1st|2nd) half /.test(half))
    throw new Refused("Choose a half-day label.");
  const dates = datesBetween(input.from, input.to);
  if (!dates.length || dates.length > 62)
    throw new Refused("Choose a range of 1 to 62 days.");
  if (!label && !half && !input.waive.length && !input.shiftStart)
    throw new Refused("Choose what to change.");
  const recorded = new Map(
    attendanceOf(db, { from: input.from, to: input.to }).map((row) => [
      row.code + "|" + row.date,
      row,
    ]),
  );
  const changes: Change[] = [];
  let changed = 0;
  for (const code of input.codes)
    for (const date of dates) {
      const day = recorded.get(code + "|" + date);
      const facts = wfmFacts(db, config, code, date);
      const before = overridesOf(db, date, date).get(code + "|" + date);
      const waive = input.waive.filter(
        (part) =>
          !before?.[column[part]] &&
          (!facts || part === "absence" || !!facts[part]),
      );
      const status = !!label && day?.raw.trim().toLowerCase() !== label;
      const patch: Partial<DayOverride> = {
        ...Object.fromEntries(input.waive.map((part) => [column[part], 1])),
        ...(half ? { half } : {}),
        ...(input.shiftStart
          ? {
              shift_start: input.shiftStart,
              shift_end: input.shiftEnd ?? "",
            }
          : {}),
        ...(input.note ? { note: input.note } : {}),
      };
      const other =
        (!!half && before?.half !== half) ||
        (!!input.shiftStart &&
          (before?.shift_start !== input.shiftStart ||
            before?.shift_end !== (input.shiftEnd ?? "")));
      if (status || other || waive.length) changed++;
      if (label)
        changes.push({
          table: "attendance_corrections",
          key: { code, date },
          row: { code, date, label, status: map[label], note: input.note },
          kind: "correct",
          code,
          date,
          reason: input.reason,
        });
      if (Object.keys(patch).length || input.reason)
        changes.push(
          overrideChange(
            db,
            config,
            code,
            date,
            patch,
            label ? "correct" : "day-edit",
            input.reason,
          ),
        );
    }
  const summary = {
    agents: input.codes.length,
    days: dates.length,
    changes: changed,
  };
  if (preview) return summary;
  return { ...summary, batch: record(db, changes, undefined, randomUUID()) };
}

const names = (db: Db) =>
  new Map(
    agentsOf(db, null)
      .filter((agent) => agent.ownerGroup === "mine")
      .map((agent) => [agent.code, shortName(agent)]),
  );

/** TL comments the app could not act on by itself. */
export function unreadComments(db: Db, config: Config) {
  const map = statusLabels(db, config.statusMap);
  const people = names(db);
  const ignored = new Set(
    db
      .prepare("SELECT id FROM item_actions WHERE id LIKE 'unread|%'")
      .pluck()
      .all() as string[],
  );
  const overrides = overridesOf(db, "1000-01-01", "9999-12-31");
  return attendanceOf(db, { from: "1000-01-01", to: "9999-12-31" })
    .filter((row) => {
      const key = row.code + "|" + row.date;
      const own = overrides.get(key);
      return (
        !!row.correction?.warning &&
        row.correction.source === "sheet" &&
        people.has(row.code) &&
        !ignored.has("unread|" + key) &&
        !(own && (own.late || own.missing || own.brk))
      );
    })
    .map((row) => ({
      code: row.code,
      date: row.date,
      name: people.get(row.code)!,
      comment: row.correction!.note,
      kind: /waive/i.test(row.correction!.warning!)
        ? ("waiver" as const)
        : ("status" as const),
      labels: commentLabels(row.correction!.note, map),
    }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

export function resolveUnread(
  db: Db,
  config: Config,
  input: {
    code: string;
    date: string;
    label?: string;
    waive?: Part;
    ignore?: boolean;
  },
) {
  const item = unreadComments(db, config).find(
    (row) => row.code === input.code && row.date === input.date,
  );
  if (!item) throw new Refused("That comment is no longer on the list.");
  const { code, date } = input;
  if (input.ignore)
    return record(db, [
      {
        table: "item_actions",
        key: { id: `unread|${code}|${date}` },
        row: {
          id: `unread|${code}|${date}`,
          kind: "hide",
          facts: "[]",
          until: "",
          reason: "Ignored",
          created_at: new Date().toISOString(),
        },
        kind: "ignore-comment",
        code,
        date,
      },
    ]);
  if (input.waive)
    return record(db, [
      overrideChange(
        db,
        config,
        code,
        date,
        { [column[input.waive]]: 1 },
        "waive",
        "",
      ),
    ]);
  const map = statusLabels(db, config.statusMap);
  if (!input.label || !item.labels.includes(input.label))
    throw new Refused("Choose one of the listed meanings.");
  return record(db, [
    {
      table: "attendance_corrections",
      key: { code, date },
      row: {
        code,
        date,
        label: input.label,
        status: map[input.label],
        note: item.comment,
      },
      kind: "correct",
      code,
      date,
    },
  ]);
}

export function openItems(db: Db, today: string) {
  return discrepanciesOf(
    db,
    "d.state='open' AND a.owner_group='mine'",
    [],
    today,
  ).filter((row) => !row.explanation);
}

/**
 * What still belongs on the owner's list: this cycle, the last one until it is
 * closed, and only people who are still on the team. Nothing is deleted; the
 * rest stays under "All cycles".
 */
export function stillCurrent(db: Db, config: Config, today: string) {
  const { cycleStartDay } = readSettings(db, config.coachingCycleStartDay);
  const [cycle, prior] = recentCycles(today, cycleStartDay, 2);
  const { closingDays, closedCycle } = followupPreferences(db);
  const closing =
    daysApart(cycle.from, today) < closingDays && closedCycle !== cycle.from;
  const from = closing ? prior.from : cycle.from;
  const active = new Set(
    agentsOf(db, today)
      .filter((agent) => agent.active)
      .map((agent) => agent.code),
  );
  return (row: { code: string; date: string; members?: unknown }) =>
    !!row.members || (row.date >= from && active.has(row.code));
}

/** Everything open from before a date, hidden in one undoable step. */
export function clearBefore(
  db: Db,
  today: string,
  date: string,
  preview: boolean,
) {
  const rows = openItems(db, today).filter(
    (row) => row.date < date && !row.members,
  );
  if (preview || !rows.length) return { count: rows.length };
  const stamp = new Date().toISOString();
  const batch = record(
    db,
    rows.map((row) => ({
      table: "item_actions" as const,
      key: { id: row.id },
      row: {
        id: row.id,
        kind: "hide",
        facts: "[]",
        until: "",
        reason: `Cleared everything before ${date}`,
        created_at: stamp,
      },
      kind: "hide",
      code: row.code,
      date: row.date,
      reason: `Cleared everything before ${date}`,
    })),
    stamp,
  );
  return { count: rows.length, batch };
}

const kindNames: Record<string, string> = {
  "not-an-issue": "Not an issue",
  hide: "Hidden",
  remind: "Remind me later",
  correct: "Correction",
  "day-edit": "Day edited",
  waive: "Waiver",
  keep: "Kept after change",
  reopen: "Reopened",
  dismiss: "Dismissed",
  "ignore-comment": "Comment ignored",
  left: "Marked as left",
  "brought-back": "Brought back",
  excluded: "Attendance exclusion",
  "schedule-list": "Schedule list hidden",
  mapping: "Status mapping",
  "correction-undone": "Correction removed",
  paused: "Paused",
  resumed: "Pause removed",
  excused: "Excused from coaching",
  "agent-added": "Agent added",
  checklist: "Leaver checklist",
  "not-left": "Still here",
  schedule: "Schedule change",
  "wfm-sent": "Sent to WFM",
  "wfm-again": "Asked WFM again",
  "wfm-accept": "Accepted WFM's version",
  "wfm-dismiss": "WFM request dismissed",
  pattern: "Schedule pattern",
};

/** One line per change. Notes and comment text are never included. */
function describe(row: Record<string, unknown> | null) {
  if (!row) return "None";
  const bits = [
    row.label && `status ${row.label}`,
    row.late && "late cleared",
    row.missing && "missing time cleared",
    row.brk && "break cleared",
    row.absence && "absence cleared",
    row.half && `half day ${row.half}`,
    row.shift_start && `shift ${row.shift_start} to ${row.shift_end || "?"}`,
    row.kind === "remind" && `until ${row.until}`,
    row.last_working_day && `left ${row.last_working_day}`,
  ].filter(Boolean);
  return bits.join(", ") || "Recorded";
}

export function activity(db: Db, filter: { code?: string; kind?: string }) {
  const people = names(db);
  const rows = db
    .prepare(
      "SELECT id,batch,at,kind,code,date,reason,before,after,undone_at AS undoneAt FROM activity_log ORDER BY id DESC LIMIT 2000",
    )
    .all() as {
    batch: string;
    at: string;
    kind: string;
    code: string;
    date: string;
    reason: string;
    before: string | null;
    after: string | null;
    undoneAt: string | null;
  }[];
  const batches = new Map<string, typeof rows>();
  for (const row of rows)
    (batches.get(row.batch) ?? batches.set(row.batch, []).get(row.batch)!).push(
      row,
    );
  const all = [...batches].map(([batch, entries]) => {
    const first = entries.at(-1)!;
    const codes = [...new Set(entries.map((row) => row.code).filter(Boolean))];
    const dates = [
      ...new Set(entries.map((row) => row.date).filter(Boolean)),
    ].sort();
    const parse = (value: string | null) =>
      value ? (JSON.parse(value) as Record<string, unknown>) : null;
    return {
      batch,
      at: first.at,
      kind: first.kind,
      action: kindNames[first.kind] ?? first.kind,
      codes,
      agent:
        codes.length > 1
          ? `${codes.length} agents`
          : codes.length
            ? (people.get(codes[0]) ?? codes[0])
            : "Team",
      date:
        dates.length > 1 ? `${dates[0]} to ${dates.at(-1)}` : (dates[0] ?? ""),
      before: describe(parse(first.before)),
      after: describe(parse(first.after)),
      reason: first.reason,
      changes: entries.length,
      undone: entries.every((row) => row.undoneAt),
    };
  });
  return {
    agents: [...people].map(([code, name]) => ({ code, name })),
    kinds: [...new Set(all.map((row) => row.kind))].map((kind) => ({
      kind,
      name: kindNames[kind] ?? kind,
    })),
    rows: all.filter(
      (row) =>
        (!filter.code || row.codes.includes(filter.code)) &&
        (!filter.kind || row.kind === filter.kind),
    ),
  };
}
