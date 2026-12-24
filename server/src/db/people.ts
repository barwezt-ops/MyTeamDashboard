// Owner records about who is on the team: leavers, pauses and hand-added agents.
import type { Db } from "./db.js";
import { hasTable } from "./tables.js";

export const leaveTypes = [
  "Resigned",
  "Resigned on the spot",
  "Terminated",
  "No-show termination",
  "Moved to another team",
  "Other",
] as const;
export const pauseReasons = [
  "Long sick",
  "Maternity",
  "On hold",
  "On loan",
] as const;
export const defaultChecklist = [
  "Leaver email sent",
  "IT ticket to close accounts",
  "Client-side accounts closed",
  "Assets returned",
  "Removed from TEAM tab",
  "Removed from schedule",
  "Backfill requested",
];

export type Departure = {
  code: string;
  date: string;
  type: string;
  note: string;
};
export type Pause = {
  code: string;
  from: string;
  to: string;
  reason: string;
};
export type HandAgent = {
  code: string;
  firstName: string;
  line: string;
  hireDate: string;
  merged: number;
};

const rows = <T>(db: Db, table: string, sql: string) =>
  hasTable(db, table) ? (db.prepare(sql).all() as T[]) : [];

export function departuresOf(db: Db) {
  const notes = new Map(
    rows<{ code: string; note: string }>(
      db,
      "departure_details",
      "SELECT code,note FROM departure_details",
    ).map((row) => [row.code, row.note]),
  );
  return new Map(
    rows<Omit<Departure, "note">>(
      db,
      "owner_departures",
      "SELECT code,last_working_day AS date,kind AS type FROM owner_departures",
    ).map((row) => [row.code, { ...row, note: notes.get(row.code) ?? "" }]),
  );
}

export const pausesOf = (db: Db) =>
  rows<Pause>(
    db,
    "agent_pauses",
    'SELECT code,from_date AS "from",to_date AS "to",reason FROM agent_pauses ORDER BY from_date',
  );

export const pauseOn = (pauses: Pause[], code: string, date: string) =>
  pauses.find(
    (row) =>
      row.code === code && row.from <= date && (!row.to || date <= row.to),
  ) ?? null;

export const excusedIn = (db: Db, cycleFrom: string) =>
  new Map(
    rows<{ code: string; cycle_from: string; reason: string }>(
      db,
      "coaching_excused",
      "SELECT code,cycle_from,reason FROM coaching_excused",
    )
      .filter((row) => row.cycle_from === cycleFrom)
      .map((row) => [row.code, row.reason]),
  );

export const handAgentsOf = (db: Db) =>
  new Map(
    rows<HandAgent>(
      db,
      "owner_agents",
      "SELECT code,first_name AS firstName,line,hire_date AS hireDate,merged FROM owner_agents",
    ).map((row) => [row.code, row]),
  );

export function checklistItems(db: Db) {
  const saved = hasTable(db, "review_lists")
    ? (db
        .prepare("SELECT value FROM review_lists WHERE key='leaverChecklist'")
        .pluck()
        .get() as string | undefined)
    : undefined;
  return saved ? (JSON.parse(saved) as string[]) : defaultChecklist;
}

export function checklistOf(db: Db, code: string) {
  const state = new Map(
    hasTable(db, "departure_checks")
      ? (
          db
            .prepare("SELECT item,state FROM departure_checks WHERE code=?")
            .all(code) as { item: string; state: "done" | "skipped" }[]
        ).map((row) => [row.item, row.state])
      : [],
  );
  return checklistItems(db).map((item) => ({
    item,
    state: state.get(item) ?? ("open" as const),
  }));
}

const gone = /\b(terminat\w*|dropped|resign\w*)\b/i;

/** WFM's own words for someone who has left, from the last recorded days. */
export function wfmLeft(days: { date: string; raw: string }[]) {
  let found: { since: string; label: string } | null = null;
  for (let i = days.length - 1; i >= 0; i--) {
    const match = gone.exec(days[i].raw);
    if (!match) break;
    found = { since: days[i].date, label: days[i].raw.trim() };
  }
  return found;
}

/**
 * Days the owner's records take out of flags and discrepancies: after the last
 * working day, before the hire date, while paused, or once WFM says they left.
 */
export function offDays(db: Db) {
  const departures = departuresOf(db);
  const pauses = pausesOf(db);
  const hired = new Map(
    (
      db.prepare("SELECT code,hire_date AS date FROM agents").all() as {
        code: string;
        date: string | null;
      }[]
    ).map((row) => [row.code, row.date]),
  );
  const notLeft = new Set(
    hasTable(db, "item_actions")
      ? (db
          .prepare("SELECT id FROM item_actions WHERE id LIKE 'leaver|%'")
          .pluck()
          .all() as string[])
      : [],
  );
  const recorded = new Map<string, { date: string; raw: string }[]>();
  for (const row of db
    .prepare("SELECT code,date,raw FROM attendance_days ORDER BY date")
    .all() as { code: string; date: string; raw: string }[]) {
    const list = recorded.get(row.code);
    if (list) list.push(row);
    else recorded.set(row.code, [row]);
  }
  const suggested = new Map<string, string>();
  for (const [code, days] of recorded) {
    const left = wfmLeft(days);
    if (
      left &&
      !departures.has(code) &&
      !notLeft.has(`leaver|${code}|${left.since}`)
    )
      suggested.set(code, left.since);
  }
  return (code: string, date: string) => {
    const left = departures.get(code);
    const since = suggested.get(code);
    const hireDate = hired.get(code);
    return (
      (!!left && date > left.date) ||
      (!!since && date >= since) ||
      (!!hireDate && date < hireDate) ||
      !!pauseOn(pauses, code, date)
    );
  };
}
