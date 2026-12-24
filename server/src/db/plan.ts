// The owner's schedule, and the shift WFM put on each attendance row. For each
// agent and day the first that exists wins: the owner's change, the attendance
// row's shift, the dated schedule tab, then the weekly template.
import { z } from "zod";
import type { ScheduleDay, Status } from "../api/dto.js";
import { parseDate, plusDays, weekday } from "../parse/normalize.js";
import { parseStatus } from "../parse/status.js";
import type { Db } from "./db.js";
import { hasTable } from "./tables.js";

export type ShiftTimes = { start: string; end: string } | null;
/** Sunday first. `b` alternates with `a`, each for the given number of weeks. */
export type Pattern = {
  a: ShiftTimes[];
  b?: ShiftTimes[];
  aWeeks: number;
  bWeeks: number;
};
export type Window = { from: string; to: string };

export const schedulePreferencesSchema = z.strictObject({
  /** Minutes both login and logout are early before the shift looks wrong. */
  wrongShiftMinutes: z.number().int().positive().nullable().default(45),
  /** Used only when nothing gives a shift an end. Empty until the owner sets it. */
  shiftLengthHours: z.number().positive().max(16).nullable().default(null),
});

export function schedulePreferences(db: Db) {
  const row = hasTable(db, "schedule_preferences")
    ? (db
        .prepare("SELECT value FROM schedule_preferences WHERE id=1")
        .pluck()
        .get() as string | undefined)
    : undefined;
  return schedulePreferencesSchema.parse(row ? JSON.parse(row) : {});
}

/** The pattern's shift on one date. Weeks start on Sunday. */
export function patternDay(start: string, pattern: Pattern, date: string) {
  if (date < start) return undefined;
  const firstSunday = plusDays(start, -weekday(start));
  const days = Math.round(
    (Date.parse(date) - Date.parse(firstSunday)) / 86_400_000,
  );
  const week = Math.floor(days / 7);
  const second =
    !!pattern.b && week % (pattern.aWeeks + pattern.bWeeks) >= pattern.aWeeks;
  return (second ? pattern.b! : pattern.a)[weekday(date)] ?? null;
}

type PatternRow = { code: string; start_date: string; pattern: string };

export const patternsOf = (db: Db) =>
  hasTable(db, "schedule_patterns")
    ? (
        db
          .prepare(
            "SELECT code,start_date,pattern FROM schedule_patterns ORDER BY code,start_date",
          )
          .all() as PatternRow[]
      ).map((row) => ({
        code: row.code,
        start: row.start_date,
        pattern: JSON.parse(row.pattern) as Pattern,
      }))
    : [];

const scheduled = (
  code: string,
  date: string,
  shift: ShiftTimes,
  source: "pattern",
): ScheduleDay =>
  shift
    ? {
        code,
        date,
        raw: shift.start,
        status: "Scheduled",
        shiftStart: shift.start,
        shiftEnd: shift.end,
        source,
      }
    : {
        code,
        date,
        raw: "OFF",
        status: "Off Day",
        shiftStart: null,
        source,
      };

/** Rows that sit on top of the dated schedule tab, lowest priority first. */
export function plannedOver(db: Db, { from, to }: Window, code?: string) {
  const rows: ScheduleDay[] = [];
  const only = code ? " AND code=?" : "";
  const args = code ? [code] : [];
  if (hasTable(db, "attendance_paste_details"))
    for (const row of db
      .prepare(
        "SELECT code,date,fields FROM attendance_paste_details WHERE date BETWEEN ? AND ?" +
          only,
      )
      .all(from, to, ...args) as {
      code: string;
      date: string;
      fields: string;
    }[]) {
      const shift = String(
        (JSON.parse(row.fields) as Record<string, unknown>).scheduledShift ??
          "",
      );
      const parsed = parseStatus(shift, {});
      if (parsed.shiftStart)
        rows.push({
          code: row.code,
          date: row.date,
          raw: parsed.shiftStart,
          ...parsed,
          source: "attendance",
        });
    }
  const patterns = patternsOf(db).filter((row) => !code || row.code === code);
  for (const [index, row] of patterns.entries()) {
    // A later pattern for the same agent takes over from its start date.
    const next = patterns[index + 1];
    const last = next?.code === row.code ? plusDays(next.start, -1) : to;
    // A wide-open window still ends about a year past the pattern's start.
    const first = row.start > from ? row.start : from;
    const limit = plusDays(first, 400);
    const end = [last, to, limit].sort()[0];
    for (let date = first; date <= end; date = plusDays(date, 1))
      rows.push(
        scheduled(
          row.code,
          date,
          patternDay(row.start, row.pattern, date) ?? null,
          "pattern",
        ),
      );
  }
  if (hasTable(db, "schedule_changes"))
    for (const row of db
      .prepare(
        "SELECT code,date,raw,status,shift_start,shift_end FROM schedule_changes WHERE date BETWEEN ? AND ?" +
          only,
      )
      .all(from, to, ...args) as {
      code: string;
      date: string;
      raw: string;
      status: Status;
      shift_start: string;
      shift_end: string;
    }[])
      rows.push({
        code: row.code,
        date: row.date,
        raw: row.raw,
        status: row.status,
        shiftStart: row.shift_start || null,
        ...(row.shift_end ? { shiftEnd: row.shift_end } : {}),
        source: "you",
      });
  return rows;
}

const clock = (value: string) => parseStatus(value.trim(), {}).shiftStart;

/** One schedule cell: a time, a time range, off, or a status label. */
export function readCell(raw: string, map: Record<string, Status>) {
  const text = raw.trim();
  const [first, second, extra] = text.split(/\s*(?:[–—-]|\bto\b)\s*/i);
  const start = clock(first ?? "");
  const end = second === undefined ? "" : clock(second);
  if (start && end !== null && extra === undefined)
    return { raw: start, status: "Scheduled" as Status, start, end };
  if (/^off$/i.test(text))
    return { raw: "OFF", status: "Off Day" as Status, start: "", end: "" };
  if (/^wfh$/i.test(text))
    return { raw: "WFH", status: "Scheduled" as Status, start: "", end: "" };
  const { status, shiftStart } = parseStatus(text, map);
  return status === "Unknown" || shiftStart
    ? null
    : { raw: text, status, start: "", end: "" };
}

export type PastedCell = {
  code: string;
  date: string;
  text: string;
  value: ReturnType<typeof readCell>;
};

/**
 * A block copied from a sheet: the agent code, then one column per day from
 * `from`. Nothing is saved here; problems are listed for the preview.
 */
export function readBlock(
  text: string,
  from: string,
  codes: Set<string>,
  map: Record<string, Status>,
) {
  const cells: PastedCell[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const [first, ...rest] = line.includes("\t")
      ? line.split("\t")
      : line.split(/\s*[,;]\s*|\s{2,}/);
    const code = first.trim();
    const row = `Line ${index + 1}`;
    if (!codes.has(code)) {
      // A header row of day names or dates is not a problem.
      if (!/^(code|agent)/i.test(code) && !parseDate(code, {}))
        problems.push(
          `${row}: ${code || "(blank)"} is not a code on your team`,
        );
      continue;
    }
    if (seen.has(code)) {
      problems.push(`${row}: ${code} appears twice`);
      continue;
    }
    seen.add(code);
    // Columns between the code and the days, such as a name, are skipped.
    let offset = 0;
    while (
      offset < rest.length &&
      rest[offset].trim() &&
      !readCell(rest[offset], map)
    )
      offset++;
    if (offset > 3 || offset === rest.length) offset = 0;
    for (const [day, value] of rest.slice(offset).entries()) {
      if (!value.trim()) continue;
      const date = plusDays(from, day);
      const parsed = readCell(value, map);
      cells.push({ code, date, text: value.trim(), value: parsed });
      if (!parsed)
        problems.push(`${row}: could not read "${value.trim()}" for ${date}`);
    }
  }
  return { cells, problems };
}

const toMinutes = (time: string) =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
/** `a` minus `b` across midnight, between -12 and +12 hours. */
export const clockDiff = (a: string, b: string) =>
  ((((toMinutes(a) - toMinutes(b) + 720) % 1440) + 1440) % 1440) - 720;
export const spanMinutes = (start: string, end: string) =>
  (toMinutes(end) - toMinutes(start) + 1440) % 1440;
export const addMinutes = (time: string, minutes: number) => {
  const total = (((toMinutes(time) + minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};
