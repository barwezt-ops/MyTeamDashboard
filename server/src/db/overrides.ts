// The owner's per-day overrides, applied when days are read.
import type { Db } from "./db.js";
import { hasTable } from "./tables.js";

export type DayOverride = {
  code: string;
  date: string;
  late: number;
  missing: number;
  brk: number;
  absence: number;
  half: string;
  shift_start: string;
  shift_end: string;
  reason: string;
  note: string;
  facts: string;
};

/** Parts of a recorded day the owner said are not an issue. */
export type Cleared = {
  late: boolean;
  missing: boolean;
  break: boolean;
  absence: boolean;
  reason: string;
  /** The source's value, kept visible. */
  wfmMissing: string | null;
};

export function overridesOf(db: Db, from: string, to: string) {
  return new Map(
    (hasTable(db, "day_overrides")
      ? (db
          .prepare("SELECT * FROM day_overrides WHERE date BETWEEN ? AND ?")
          .all(from, to) as DayOverride[])
      : []
    ).map((row) => [row.code + "|" + row.date, row]),
  );
}
