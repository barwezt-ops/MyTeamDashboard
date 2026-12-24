import type {
  Agent,
  AttendanceDay,
  DiscrepancyRow,
  Note,
  RosterEvent,
  ScheduleDay,
  SyncRun,
} from "../api/dto.js";
import { localDate } from "../parse/normalize.js";
import type { Window } from "../parse/schedule.js";
import type { Db } from "./db.js";
import { effectiveDay, type RowContext } from "../parse/effectiveDay.js";
import { plannedOver } from "./plan.js";
import { acceptedWfm } from "./followup.js";
import { statusLabels } from "./statusLabels.js";
import { attendancePreferences } from "../v2/attendancePreferences.js";
import { minutes } from "../v2/templates.js";
import { overridesOf } from "./overrides.js";
import {
  attendanceLabel,
  correctionsOf,
  statusLabel,
  workStatus,
} from "./corrections.js";
import { hasTable } from "./tables.js";

const agentFields =
  "code, first_name AS firstName, full_name AS fullName, account, account2, dtl, tl, stl, title, hire_date AS hireDate, last_working_day AS lastWorkingDay, owner_group AS ownerGroup, active";
const discFields =
  "d.id, d.code, d.date, d.rule_id AS ruleId, d.severity, d.missing, d.source, d.state, d.tl_comment AS tlComment, d.created_at AS createdAt, d.updated_at AS updatedAt, a.first_name AS firstName, a.tl, a.account";
const noteFields =
  "id, code, date, what_happened AS whatHappened, what_was_said AS whatWasSaid, next_step AS nextStep, follow_up_date AS followUpDate, done, created_at AS createdAt";
const logFields =
  "id, job, started_at AS startedAt, finished_at AS finishedAt, ok, rows_read AS rowsRead, rows_kept AS rowsKept, warnings, error";
/** `asOf: null` reads the synced roster without any owner departure. */
export function agentsOf(
  db: Db,
  asOf: string | null = localDate("Africa/Cairo"),
): Agent[] {
  const departures = new Map(
    (asOf !== null &&
    db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='owner_departures'",
      )
      .get()
      ? (db
          .prepare(
            "SELECT code,last_working_day AS lastWorkingDay FROM owner_departures",
          )
          .all() as { code: string; lastWorkingDay: string }[])
      : []
    ).map((row) => [row.code, row]),
  );
  return (
    db
      .prepare(
        "SELECT " + agentFields + " FROM agents ORDER BY first_name,code",
      )
      .all() as Agent[]
  ).map((row) => {
    const departure = departures.get(row.code);
    return {
      ...row,
      active:
        Boolean(row.active) && !(departure && departure.lastWorkingDay < asOf!),
      ...(departure ? { lastWorkingDay: departure.lastWorkingDay } : {}),
    };
  });
}
export function saveAgent(db: Db, agent: Agent, now: string) {
  db.prepare(
    `INSERT INTO agents VALUES (@code,@firstName,@fullName,@account,@account2,@dtl,@tl,@stl,@title,@hireDate,@lastWorkingDay,@ownerGroup,@active,@now,@now)
  ON CONFLICT(code) DO UPDATE SET first_name=excluded.first_name,full_name=excluded.full_name,account=excluded.account,account2=excluded.account2,dtl=excluded.dtl,tl=excluded.tl,stl=excluded.stl,title=excluded.title,hire_date=excluded.hire_date,last_working_day=excluded.last_working_day,owner_group=excluded.owner_group,active=excluded.active,last_seen=excluded.last_seen`,
  ).run({ ...agent, active: Number(agent.active), now });
}
export function scheduleOf(db: Db, { from, to }: Window, code?: string) {
  const rows = db
    .prepare(
      "SELECT code,date,raw,status,shift_start AS shiftStart FROM schedule_days WHERE date BETWEEN ? AND ?" +
        (code ? " AND code=?" : "") +
        " ORDER BY date",
    )
    .all(from, to, ...(code ? [code] : [])) as ScheduleDay[];
  const map = statusLabels(db, {});
  const mapped = Object.keys(map).length
    ? rows.map((row) => {
        const label = row.raw.trim().toLowerCase();
        return Object.hasOwn(map, label) ? { ...row, status: map[label] } : row;
      })
    : rows;
  const over = plannedOver(db, { from, to }, code);
  if (!over.length) return withOwnerPlan(db, mapped, { from, to }, code);
  const merged = new Map(mapped.map((row) => [row.code + "|" + row.date, row]));
  for (const row of over) {
    const key = row.code + "|" + row.date;
    const before = merged.get(key);
    // Working from home keeps the hours already planned.
    merged.set(
      key,
      row.raw === "WFH" && !row.shiftStart && before?.shiftStart
        ? {
            ...row,
            shiftStart: before.shiftStart,
            ...(before.shiftEnd ? { shiftEnd: before.shiftEnd } : {}),
          }
        : row,
    );
  }
  return withOwnerPlan(
    db,
    [...merged.values()].sort((a, b) => a.date.localeCompare(b.date)),
    { from, to },
    code,
  );
}
/** The owner's shifts and planned leave beat the schedule sheet. */
function withOwnerPlan(
  db: Db,
  rows: ScheduleDay[],
  { from, to }: Window,
  code?: string,
) {
  const overrides = [...overridesOf(db, from, to).values()].filter(
    (row) => row.shift_start && (!code || row.code === code),
  );
  const leave = (
    hasTable(db, "attendance_corrections")
      ? db
          .prepare(
            "SELECT code,date,label,status FROM attendance_corrections WHERE date BETWEEN ? AND ?",
          )
          .all(from, to)
      : []
  ) as {
    code: string;
    date: string;
    label: string;
    status: ScheduleDay["status"];
  }[];
  const planned = leave.filter(
    (row) => (!code || row.code === code) && !workStatus(row.status),
  );
  if (!overrides.length && !planned.length) return rows;
  const byDay = new Map(rows.map((row) => [row.code + "|" + row.date, row]));
  for (const row of overrides)
    byDay.set(row.code + "|" + row.date, {
      code: row.code,
      date: row.date,
      raw: row.shift_start,
      status: "Scheduled",
      shiftStart: row.shift_start,
      ...(row.shift_end ? { shiftEnd: row.shift_end } : {}),
      source: "you",
    });
  for (const row of planned)
    byDay.set(row.code + "|" + row.date, {
      code: row.code,
      date: row.date,
      raw: statusLabel(row.label),
      status: row.status,
      shiftStart: null,
      source: "you",
    });
  return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
}
export function attendanceOf(db: Db, { from, to }: Window, code?: string) {
  const rows = db
    .prepare(
      "SELECT code,date,raw,status,missing FROM attendance_days WHERE date BETWEEN ? AND ?" +
        (code ? " AND code=?" : "") +
        " ORDER BY date",
    )
    .all(from, to, ...(code ? [code] : [])) as AttendanceDay[];
  if (!rows.length) return rows;
  const corrections = correctionsOf(db);
  const hasContext = db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='attendance_row_context'",
    )
    .get();
  const contexts = new Map(
    (hasContext
      ? (db
          .prepare(
            "SELECT code,date,leave_label AS leave,leave_status AS leaveStatus,wfm_comment AS wfmComment FROM attendance_row_context WHERE date BETWEEN ? AND ?",
          )
          .all(from, to) as (RowContext & { code: string; date: string })[])
      : []
    ).map((row) => [row.code + "|" + row.date, row]),
  );
  const map = statusLabels(db);
  const overrides = new Set(
    (db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='status_label_mappings'",
      )
      .get()
      ? db.prepare("SELECT label FROM status_label_mappings").pluck().all()
      : []) as string[],
  );
  const owner = overridesOf(db, from, to);
  if (!contexts.size && !corrections.size && !overrides.size && !owner.size)
    return rows;
  const details = new Map(
    (
      db
        .prepare(
          "SELECT code,date,fields FROM attendance_paste_details WHERE date BETWEEN ? AND ?",
        )
        .all(from, to) as { code: string; date: string; fields: string }[]
    ).map((row) => [row.code + "|" + row.date, JSON.parse(row.fields)]),
  );
  const comments = new Map(
    (db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='attendance_sheet_comments'",
      )
      .get()
      ? (db
          .prepare(
            "SELECT code,date,note FROM attendance_sheet_comments WHERE date BETWEEN ? AND ?",
          )
          .all(from, to) as { code: string; date: string; note: string }[])
      : []
    ).map((row) => [row.code + "|" + row.date, row]),
  );
  const accepted = acceptedWfm(db);
  return rows.map((row) => {
    const key = row.code + "|" + row.date;
    // Where the owner took WFM's version, the TL comment no longer applies.
    const took = accepted.has(key);
    const found = corrections.get(key);
    const correction = took && found?.source !== "app" ? undefined : found;
    const context = contexts.get(key);
    const mapped = overrides.has(row.raw.trim().toLowerCase())
      ? { ...row, status: map[row.raw.trim().toLowerCase()] }
      : row;
    const own = owner.get(key);
    const cleared = (day: AttendanceDay): AttendanceDay =>
      own && (own.late || own.missing || own.brk || own.absence)
        ? {
            ...day,
            ...(own.missing ? { missing: null } : {}),
            cleared: {
              late: !!own.late,
              missing: !!own.missing,
              break: !!own.brk,
              absence: !!own.absence,
              reason: own.reason,
              wfmMissing: row.missing,
            },
          }
        : day;
    if (!context && !correction && !own?.half) return cleared(mapped);
    const fields = details.get(key) ?? {};
    const comment = took ? undefined : comments.get(key);
    return cleared(
      effectiveDay(
        mapped,
        correction?.source !== "app" &&
          correction?.label &&
          overrides.has(correction.label)
          ? { ...correction, status: map[correction.label] }
          : correction,
        {
          ...context,
          // The owner's half day stands in for the leave column.
          leave: own?.half || (context?.leave ?? ""),
          wfmComment: context?.wfmComment ?? "",
          login: fields.login,
          logout: fields.logout,
          tlComment: comment?.note,
          statusMapped: overrides.has(row.raw.trim().toLowerCase()),
        },
        map,
      ),
    );
  });
}
export function discrepanciesOf(
  db: Db,
  where = "1=1",
  params: (string | number)[] = [],
  today = localDate("Africa/Cairo"),
) {
  const stored = db
    .prepare(
      "SELECT " +
        discFields +
        " FROM discrepancies d JOIN agents a ON a.code=d.code WHERE " +
        where +
        " ORDER BY d.date DESC,d.code,d.rule_id",
    )
    .all(...params) as DiscrepancyRow[];
  const missingSchedule = stored.filter(
    (row) => row.ruleId === "D5" && row.missing === "Not on schedule",
  );
  const token = JSON.stringify(missingSchedule.map((row) => row.code).sort());
  const dismissed = db
    .prepare("SELECT members FROM schedule_review_dismissals WHERE id=1")
    .pluck()
    .get();
  const set = new Set(
    (hasTable(db, "item_actions")
      ? db
          .prepare(
            "SELECT id FROM item_actions WHERE kind<>'remind' OR until>?",
          )
          .pluck()
          .all(today)
      : []) as string[],
  );
  const rows = stored.filter(
    (row) =>
      !missingSchedule.includes(row) &&
      !(row.state === "open" && set.has(row.id)),
  );
  if (missingSchedule.length && token !== dismissed)
    rows.push({
      ...missingSchedule[0],
      firstName: "Team",
      missing: `${missingSchedule.length} agents are not on the schedule tab`,
      members: missingSchedule.map((row) => ({
        code: row.code,
        name: row.firstName,
      })),
    });
  const cutoff = attendancePreferences(db).ignoreMissingUnder;
  const dates = rows.map((row) => row.date).sort();
  const effective = new Map(
    (dates.length
      ? attendanceOf(db, { from: dates[0], to: dates.at(-1)! })
      : []
    ).map((row) => [row.code + "|" + row.date, row]),
  );
  return rows
    .filter(
      (row) =>
        row.state !== "open" ||
        row.ruleId !== "D4" ||
        cutoff === null ||
        (minutes(row.missing) ?? Infinity) >= cutoff,
    )
    .map((row) => {
      if (row.source === "roster") return row;
      const actual = effective.get(row.code + "|" + row.date);
      const correction = actual?.correction;
      return {
        ...row,
        ...(correction?.state === "explained" && !correction.warning
          ? { explanation: correction.note }
          : {}),
        ...(actual ? { attendanceLabel: attendanceLabel(actual) } : {}),
      };
    });
}
export function notesOf(
  db: Db,
  where = "1=1",
  params: (string | number)[] = [],
) {
  return (
    db
      .prepare(
        "SELECT " +
          noteFields +
          " FROM notes WHERE " +
          where +
          " ORDER BY date DESC,id DESC",
      )
      .all(...params) as Note[]
  ).map((row) => ({ ...row, done: Boolean(row.done) }));
}
export function eventsOf(db: Db, since: string) {
  return db
    .prepare(
      "SELECT e.*,a.first_name AS firstName FROM roster_events e JOIN agents a ON a.code=e.code WHERE e.date>=? ORDER BY e.date DESC,e.id DESC",
    )
    .all(since) as RosterEvent[];
}
type LogRow = Omit<SyncRun, "warnings" | "ok"> & {
  warnings: string | null;
  ok: number | null;
};
function parseRun(row: LogRow): SyncRun {
  return {
    ...row,
    warnings: row.warnings ? JSON.parse(row.warnings) : [],
    ok: row.ok === null ? null : !!row.ok,
  };
}
export function recentRuns(db: Db) {
  return (
    db
      .prepare(
        "SELECT " + logFields + " FROM sync_log ORDER BY id DESC LIMIT 50",
      )
      .all() as LogRow[]
  ).map(parseRun);
}
export function lastRun(db: Db, job: string) {
  const row = db
    .prepare(
      "SELECT " +
        logFields +
        " FROM sync_log WHERE job=? ORDER BY id DESC LIMIT 1",
    )
    .get(job) as LogRow | undefined;
  return row ? parseRun(row) : null;
}
export function lastSuccess(db: Db, job: string) {
  const row = db
    .prepare(
      "SELECT finished_at AS time FROM sync_log WHERE job=? AND ok=1 ORDER BY id DESC LIMIT 1",
    )
    .get(job) as { time: string } | undefined;
  return row?.time ?? null;
}

/** Warnings of the latest successful run, which describes the stored data. */
export function lastWarnings(db: Db, job: string): string[] {
  const row = db
    .prepare(
      "SELECT warnings FROM sync_log WHERE job=? AND ok=1 ORDER BY id DESC LIMIT 1",
    )
    .get(job) as { warnings: string | null } | undefined;
  return row?.warnings ? JSON.parse(row.warnings) : [];
}

export function lastDailyStart(db: Db) {
  const row = db
    .prepare(
      `
      SELECT started_at AS time FROM sync_log WHERE job = 'daily' AND ok = 1
      UNION ALL
      SELECT previous.started_at AS time FROM sync_log AS rules
      JOIN sync_log AS previous ON previous.id = (
        SELECT MAX(id) FROM sync_log WHERE id < rules.id AND job <> 'backup'
      )
      WHERE rules.job = 'rules' AND rules.ok = 1 AND previous.ok = 1
        AND previous.job IN ('schedule', 'attendance')
        AND rules.id < COALESCE((SELECT MIN(id) FROM sync_log WHERE job = 'daily'), rules.id + 1)
      ORDER BY time DESC LIMIT 1
      `,
    )
    .get() as { time: string } | undefined;
  return row?.time;
}

export function lastDashboardSyncAt(db: Db) {
  // Daily and all runs finish with rules after schedule or attendance.
  const row = db
    .prepare(
      `
    SELECT MAX(finished_at) AS time FROM sync_log AS run
    WHERE ok=1 AND (
      job='roster' OR (job='rules' AND (
        SELECT ok=1 AND job IN ('schedule', 'attendance')
        FROM sync_log
        WHERE id < run.id AND job <> 'backup'
        ORDER BY id DESC LIMIT 1
      ))
    )
  `,
    )
    .get() as { time: string | null };
  return row.time;
}
