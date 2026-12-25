import type { AttendanceDay } from "../api/dto.js";
import type { Config } from "../config.js";
import type { Db } from "../db/db.js";
import { dayFacts } from "./facts.js";

const breakLabel = (config: Config) =>
  config.sources.attendance.paste?.breakExceededLabel ?? "Exceeded";

const detailsOf = (db: Db, code: string, date: string) =>
  JSON.parse(
    (db
      .prepare(
        "SELECT fields FROM attendance_paste_details WHERE code=? AND date=?",
      )
      .pluck()
      .get(code, date) as string | undefined) ?? "{}",
  ) as Record<string, unknown>;

/** The source's own values for a day, to notice when they change later. */
export function wfmFacts(db: Db, config: Config, code: string, date: string) {
  const row = db
    .prepare(
      "SELECT code,date,raw,status,missing FROM attendance_days WHERE code=? AND date=?",
    )
    .get(code, date) as AttendanceDay | undefined;
  if (!row) return null;
  const facts = dayFacts(row, detailsOf(db, code, date), breakLabel(config));
  return {
    status: row.raw,
    late: facts.late ?? 0,
    missing: facts.missing ?? 0,
    break: facts.breakExceeded ? (facts.breakMinutes ?? 0) : 0,
  };
}
