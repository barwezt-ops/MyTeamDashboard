// Every owner change goes through here, so it is listed and can be undone.
import { randomUUID } from "node:crypto";
import type { Db } from "./db.js";

const keys = {
  attendance_corrections: ["code", "date"],
  day_overrides: ["code", "date"],
  item_actions: ["id"],
  flag_dismissals: ["id"],
  owner_departures: ["code"],
  attendance_exclusions: ["code"],
  schedule_review_dismissals: ["id"],
  status_label_mappings: ["label"],
  departure_details: ["code"],
  departure_checks: ["code", "item"],
  agent_pauses: ["code", "from_date"],
  coaching_excused: ["code", "cycle_from"],
  owner_agents: ["code"],
  agents: ["code"],
  schedule_patterns: ["code", "start_date"],
  schedule_changes: ["code", "date"],
  wfm_requests: ["code", "date"],
} as const;
export type JournalTable = keyof typeof keys;
type Row = Record<string, string | number | null>;

export type Change = {
  table: JournalTable;
  key: Row;
  /** The row to store, or null to remove it. */
  row: Row | null;
  kind: string;
  code?: string;
  date?: string;
  reason?: string;
};

export class ChangedSince extends Error {}

const where = (table: JournalTable) =>
  keys[table].map((column) => `${column}=@${column}`).join(" AND ");
const read = (db: Db, table: JournalTable, key: Row) =>
  (db.prepare(`SELECT * FROM ${table} WHERE ${where(table)}`).get(key) as
    Row | undefined) ?? null;
function write(db: Db, table: JournalTable, key: Row, row: Row | null) {
  if (!row) {
    db.prepare(`DELETE FROM ${table} WHERE ${where(table)}`).run(key);
    return;
  }
  const columns = Object.keys(row);
  db.prepare(
    `INSERT OR REPLACE INTO ${table} (${columns.join(",")}) VALUES (${columns.map((c) => "@" + c).join(",")})`,
  ).run(row);
}

export function record(
  db: Db,
  changes: Change[],
  at = new Date().toISOString(),
  batch: string = randomUUID(),
) {
  db.transaction(() => {
    const log = db.prepare(
      "INSERT INTO activity_log(batch,at,kind,code,date,reason,table_name,row_key,before,after) VALUES (?,?,?,?,?,?,?,?,?,?)",
    );
    for (const change of changes) {
      const before = read(db, change.table, change.key);
      write(db, change.table, change.key, change.row);
      const after = read(db, change.table, change.key);
      if (JSON.stringify(before) === JSON.stringify(after)) continue;
      log.run(
        batch,
        at,
        change.kind,
        change.code ?? "",
        change.date ?? "",
        change.reason ?? "",
        change.table,
        JSON.stringify(change.key),
        before && JSON.stringify(before),
        after && JSON.stringify(after),
      );
    }
  })();
  return batch;
}

type Entry = {
  id: number;
  table_name: JournalTable;
  row_key: string;
  before: string | null;
  after: string | null;
};

/** Puts back what a batch replaced. A later change to the same row wins. */
export function undo(db: Db, batch: string, at = new Date().toISOString()) {
  return db.transaction(() => {
    const entries = db
      .prepare(
        "SELECT id,table_name,row_key,before,after FROM activity_log WHERE batch=? AND undone_at IS NULL ORDER BY id DESC",
      )
      .all(batch) as Entry[];
    for (const entry of entries) {
      const key = JSON.parse(entry.row_key) as Row;
      const current = read(db, entry.table_name, key);
      if ((current && JSON.stringify(current)) !== entry.after)
        throw new ChangedSince(
          "This was changed again later. Undo the newer change first.",
        );
      write(
        db,
        entry.table_name,
        key,
        entry.before ? (JSON.parse(entry.before) as Row) : null,
      );
      db.prepare("UPDATE activity_log SET undone_at=? WHERE id=?").run(
        at,
        entry.id,
      );
    }
    return entries.length;
  })();
}
