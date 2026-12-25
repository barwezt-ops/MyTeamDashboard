import { createHash } from "node:crypto";
import { effectiveDay } from "../parse/effectiveDay.js";
import { commentStatus } from "../parse/commentStatus.js";
import { mtdNotPasted, mtdDifferentCycle } from "../api/dto.js";
import type {
  Agent,
  AttendanceDay,
  AttendanceCellWarning,
} from "../api/dto.js";

import type { Config } from "../config.js";
import type { Db } from "../db/db.js";
import {
  readAttendancePasteTabs,
  pasteColumn,
  type PasteRow,
} from "../fetch/attendancePaste.js";
import { clean, codeOf, coachingCycle, parseDate } from "../parse/normalize.js";
import { halfDayStatuses } from "../api/dto.js";
import { parseStatus } from "../parse/status.js";
import { minutes } from "../v2/templates.js";

const dayMs = 86_400_000;
const epoch = Date.UTC(1899, 11, 30);
const order = (a: string, b: string) => a.localeCompare(b, "en");
const text = (value: PasteRow[string]) => clean(String(value ?? ""));
const conversionError =
  /^#(?:REF!|VALUE!|DIV\/0!|N\/A|ERROR!|NAME\?|NUM!|NULL!)$/i;
const isError = (value: PasteRow[string]) =>
  typeof value === "string" && conversionError.test(value.trim());

function pasteDate(value: PasteRow[string], dateOrder: Config["dateOrder"]) {
  if (typeof value !== "number") return parseDate(text(value), { dateOrder });
  if (!Number.isFinite(value) || value < 1 || value > 2_958_465) return null;
  return new Date(epoch + Math.floor(value) * dayMs).toISOString().slice(0, 10);
}

export function pasteTime(value: PasteRow[string]) {
  if (typeof value !== "number") return text(value) || null;
  if (
    !Number.isFinite(value) ||
    !Number.isSafeInteger(Math.round(value * 86400))
  )
    throw new Error("Invalid attendance time or duration.");
  const seconds = Math.abs(Math.round(value * 86400));
  return (
    (value < 0 && seconds ? "-" : "") +
    [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map((part) => String(part).padStart(2, "0"))
      .join(":")
  );
}

function checkedTeamRows(
  rows: PasteRow[],
  agents: Agent[],
  tab: "Attendance" | "MTD",
  dateOrder: Config["dateOrder"],
) {
  const codes = new Set(agents.map((agent) => agent.code));
  const relevant = rows.filter(
    (row) => isError(row.code) || codes.has(codeOf(text(row.code))),
  );
  const warnings: AttendanceCellWarning[] = [];
  let badRows = 0;
  const team = relevant.flatMap((row) => {
    const broken = Object.entries(row).filter(([, value]) => isError(value));
    if (!broken.length) return [row];
    badRows++;
    const rejected =
      isError(row.code) || (tab === "Attendance" && isError(row.date));
    for (const [field, value] of broken)
      warnings.push({
        tab,
        code: isError(row.code) ? null : codeOf(text(row.code)),
        date:
          tab === "Attendance" && !isError(row.date)
            ? pasteDate(row.date, dateOrder)
            : null,
        column: pasteColumn(tab, field),
        error: String(value).trim().toUpperCase(),
        rejected,
      });
    return rejected
      ? []
      : [
          Object.fromEntries(
            Object.entries(row).map(([key, value]) => [
              key,
              isError(value) ? undefined : value,
            ]),
          ),
        ];
  });
  if (badRows * 5 > relevant.length)
    throw new Error(tab + " has formula errors in more than 20% of rows.");
  if (!team.length && tab !== "MTD")
    throw new Error(
      tab === "Attendance"
        ? "Attendance paste looks incomplete"
        : tab + " has no rows matching the team roster.",
    );
  return { rows: team, warnings };
}

export function prepareAttendancePaste(
  attendance: PasteRow[],
  mtd: PasteRow[],
  config: Config,
  agents: Agent[],
) {
  const rosterCodes = new Set(agents.map((agent) => agent.code));
  const unknownCodes = [
    ...new Set(
      attendance
        .filter((row) => !isError(row.code))
        .map((row) => codeOf(text(row.code)))
        .filter((code) => code && !rosterCodes.has(code)),
    ),
  ].sort();
  const records: AttendanceDay[] = [];
  const checkedAttendance = checkedTeamRows(
    attendance,
    agents,
    "Attendance",
    config.dateOrder,
  );
  const checkedMtd = checkedTeamRows(mtd, agents, "MTD", config.dateOrder);
  const warnings = [...checkedAttendance.warnings, ...checkedMtd.warnings];
  const history = new Map<
    string,
    { code: string; date: string; fields: Record<string, unknown> }
  >();
  for (const row of checkedAttendance.rows) {
    const code = codeOf(text(row.code)),
      date = pasteDate(row.date, config.dateOrder);
    if (!date)
      throw new Error(
        `Attendance contains an invalid team date. (code ${code})`,
      );
    const key = code + "|" + date;
    if (history.has(key))
      throw new Error(
        `Attendance contains duplicate team code/date rows. (${code} on ${date})`,
      );
    const raw = text(row.status),
      missing = pasteTime(row.missing);
    records.push({
      code,
      date,
      raw,
      status: parseStatus(raw, config.statusMap).status,
      missing,
    });
    history.set(key, {
      code,
      date,
      fields: {
        name: text(row.name),
        teamLeader: text(row.leader),
        scheduledShift: pasteTime(row.shift),
        login: pasteTime(row.login),
        logout: pasteTime(row.logout),
        lateness: pasteTime(row.lateness),
        breakOver: pasteTime(row.breakOver),
        exceeded: row.exceeded ?? null,
        ncnsStreak: row.ncnsStreak ?? null,
      },
    });
  }
  const mtdTeam = checkedMtd.rows;
  const snapshots = mtdTeam
    .map((row) => {
      const counts = Object.fromEntries(
        Object.entries(row)
          .filter(([key]) => key.startsWith("count:"))
          .sort(([a], [b]) => order(a, b))
          .map(([key, value]) => [key.slice(6), value ?? null]),
      );
      return {
        code: codeOf(text(row.code)),
        fields: {
          name: text(row.name),
          teamLeader: text(row.leader),
          totalMissingHours: pasteTime(row.missing),
          totalOTHours: pasteTime(row.ot),
          lateness: pasteTime(row.lateness),
          latenessIncidents: row.latenessIncidents ?? null,
          totalDeductedDays: row.deductedDays ?? null,
          status: text(row.status),
          mappedStatus:
            text(row.status).toLowerCase() === "active"
              ? "Active"
              : parseStatus(text(row.status), config.statusMap).status,
          counts,
        },
      };
    })
    .sort((a, b) => order(a.code, b.code));
  if (new Set(snapshots.map((row) => row.code)).size !== snapshots.length)
    throw new Error("MTD contains duplicate team codes.");
  records.sort((a, b) => order(a.date, b.date) || order(a.code, b.code));
  const details = records.map((row) => history.get(row.code + "|" + row.date)!);
  const comments = checkedAttendance.rows.map((row) => ({
    code: codeOf(text(row.code)),
    date: pasteDate(row.date, config.dateOrder)!,
    note: text(row.tlComment),
    ...commentStatus(
      text(row.tlComment),
      config.statusMap,
      parseStatus(text(row.status), config.statusMap).status,
      text(row.status),
    ),
  }));
  const dates = [...new Set(records.map((row) => row.date))].sort();
  const mtdCodes = [
    ...new Set(
      mtd
        .filter((row) => !isError(row.code))
        .map((row) => codeOf(text(row.code)))
        .filter(Boolean),
    ),
  ].sort();
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        records,
        details,
        snapshots,
        comments,
        rowContext: checkedAttendance.rows.map((row) => [
          row.leave ?? "",
          row.wfmComment ?? "",
        ]),
        warnings,
        mtdCodes,
      }),
    )
    .digest("hex");
  return {
    unknownCodes,
    records,
    details,
    comments,
    contexts: checkedAttendance.rows.map((row) => ({
      code: codeOf(text(row.code)),
      date: pasteDate(row.date, config.dateOrder)!,
      leave: text(row.leave),
      leaveStatus: parseStatus(text(row.leave), config.statusMap).status,
      wfmComment: text(row.wfmComment),
    })),
    sourceWarnings: [] as string[],
    dates,
    snapshots,
    mtdCodes,
    warnings,
    fingerprint,
    rowsRead: attendance.length,
    otherRows: attendance.length - records.length,
  };
}

export async function loadAttendancePaste(
  config: Config,
  dataDir: string,
  agents: Agent[],
  request = fetch,
) {
  const source = config.sources.attendance.paste;
  if (!source)
    throw new Error("Configure the private attendance paste workbook.");
  const [attendance, mtd] = await readAttendancePasteTabs(
    source.sheetId,
    dataDir,
    ["Attendance", "MTD"],
    false,
    request,
  );
  const main = {
    ...prepareAttendancePaste(attendance.rows, mtd.rows, config, agents),
    sourceWarnings: attendance.warnings,
  };
  if (!source.finishedTab) return main;
  const [finished] = await readAttendancePasteTabs(
    source.sheetId,
    dataDir,
    ["Attendance"],
    false,
    request,
    { Attendance: source.finishedTab },
  );
  return withFinishedTab(main, attendance.rows, finished.rows, config, agents);
}

const dayKey = (row: PasteRow, order: Config["dateOrder"]) =>
  codeOf(text(row.code)) + "|" + pasteDate(row.date, order);

/** Adds the finished cycle's rows. The main tab wins on the same agent and date. */
export function withFinishedTab<T extends Paste>(
  main: T,
  mainRows: PasteRow[],
  finishedRows: PasteRow[],
  config: Config,
  agents: Agent[],
) {
  const have = new Set(mainRows.map((row) => dayKey(row, config.dateOrder)));
  const team = new Set(agents.map((agent) => agent.code));
  const extra = finishedRows.filter(
    (row) =>
      !isError(row.code) &&
      team.has(codeOf(text(row.code))) &&
      !have.has(dayKey(row, config.dateOrder)),
  );
  const none = { ...main, finished: [] as string[] };
  if (!extra.length) return none;
  const old = prepareAttendancePaste(extra, [], config, agents);
  return {
    ...main,
    records: [...main.records, ...old.records],
    details: [...main.details, ...old.details],
    comments: [...main.comments, ...old.comments],
    contexts: [...main.contexts, ...old.contexts],
    warnings: [...main.warnings, ...old.warnings],
    fingerprint: createHash("sha256")
      .update(main.fingerprint + old.fingerprint)
      .digest("hex"),
    finished: old.records.map((row) => row.code + "|" + row.date),
  };
}

/** Which finished-cycle days differ from what was stored at the last read. */
function finishedChanges(db: Db, paste: Paste & { finished?: string[] }) {
  const wanted = new Set(paste.finished ?? []);
  const day = db.prepare(
    "SELECT raw,missing FROM attendance_days WHERE code=? AND date=?",
  );
  const context = db
    .prepare(
      "SELECT wfm_comment FROM attendance_row_context WHERE code=? AND date=?",
    )
    .pluck();
  const answers = new Map(
    paste.contexts.map((row) => [row.code + "|" + row.date, row.wfmComment]),
  );
  return paste.records.flatMap((row) => {
    const key = row.code + "|" + row.date;
    if (!wanted.has(key)) return [];
    const before = day.get(row.code, row.date) as
      { raw: string; missing: string | null } | undefined;
    const same =
      before &&
      before.raw === row.raw &&
      (before.missing ?? "") === (row.missing ?? "") &&
      (context.get(row.code, row.date) ?? "") === (answers.get(key) ?? "");
    return same ? [] : [{ code: row.code, date: row.date }];
  });
}

type Paste = ReturnType<typeof prepareAttendancePaste>;
export function storeAttendancePaste(
  db: Db,
  paste: Paste,
  today: string,
  now: string,
  cycleStartDay: number,
) {
  return db.transaction(() => {
    const existing = db
      .prepare(
        "SELECT fingerprint, team_code_count FROM attendance_paste_state WHERE id=1",
      )
      .get() as
      { fingerprint: string; team_code_count: number | null } | undefined;
    const teamCodeCount = new Set(paste.records.map((row) => row.code)).size;
    if (teamCodeCount * 2 < (existing?.team_code_count ?? 0))
      throw new Error("Attendance paste looks incomplete");
    const changed = existing?.fingerprint !== paste.fingerprint;
    const finished = (paste as Paste & { finished?: string[] }).finished;
    if (finished)
      db.prepare(
        "INSERT INTO finished_changes VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value",
      ).run(JSON.stringify({ at: now, rows: finishedChanges(db, paste) }));
    if (changed) {
      const record = db.prepare(
        "INSERT OR REPLACE INTO attendance_days VALUES (@code,@date,@raw,@status,@missing,@now)",
      );
      const detail = db.prepare(
        "INSERT OR REPLACE INTO attendance_paste_details VALUES (?,?,?)",
      );
      for (const row of paste.records) record.run({ ...row, now });
      for (const row of paste.details)
        detail.run(row.code, row.date, JSON.stringify(row.fields));
      const context = db.prepare(
        "INSERT OR REPLACE INTO attendance_row_context VALUES (@code,@date,@leave,@leaveStatus,@wfmComment)",
      );
      for (const row of paste.contexts) context.run(row);
      const removeComment = db.prepare(
        "DELETE FROM attendance_sheet_comments WHERE code=? AND date=?",
      );
      const comment = db.prepare(
        "INSERT INTO attendance_sheet_comments VALUES (@code,@date,@note,@label,@status,@explained)",
      );
      // When a TL comment was first read, and what WFM showed then.
      const seen = db.prepare(
        "INSERT OR IGNORE INTO wfm_seen VALUES (?,?,?,?)",
      );
      const raw = new Map(
        paste.records.map((row) => [row.code + "|" + row.date, row.raw]),
      );
      for (const row of paste.comments) {
        if (row.note)
          seen.run(
            row.code,
            row.date,
            today,
            raw.get(row.code + "|" + row.date) ?? "",
          );
        removeComment.run(row.code, row.date);
        // 0 = unapplied, 1 = explained, 2 = explained because several other labels remain.
        if (row.note)
          comment.run({
            ...row,
            explained: row.ambiguous ? 2 : Number(row.explained),
          });
      }
      db.prepare(
        "INSERT INTO attendance_paste_state (id,fingerprint,last_changed_at,team_code_count) VALUES (1,?,?,?) ON CONFLICT(id) DO UPDATE SET fingerprint=excluded.fingerprint,last_changed_at=excluded.last_changed_at,team_code_count=excluded.team_code_count",
      ).run(paste.fingerprint, now, teamCodeCount);
    } else if (existing.team_code_count === null) {
      db.prepare(
        "UPDATE attendance_paste_state SET team_code_count=? WHERE id=1",
      ).run(teamCodeCount);
    }
    const cycle = coachingCycle(paste.dates.at(-1)!, cycleStartDay);
    const dailyCodes = new Set(
      (
        db
          .prepare(
            "SELECT DISTINCT code FROM attendance_days WHERE date BETWEEN ? AND ?",
          )
          .all(cycle.from, cycle.to) as { code: string }[]
      ).map((row) => row.code),
    );
    const mismatched = mtdDailyMismatch(
      db,
      paste,
      cycleStartDay,
      new Set(paste.snapshots.map((row) => row.code)),
    );
    const differentCycle =
      paste.mtdCodes.some((code) => !dailyCodes.has(code)) ||
      (paste.snapshots.length > 0 &&
        mismatched.length * 2 > paste.snapshots.length);
    const snapshots = differentCycle ? [] : paste.snapshots;
    db.prepare(
      "UPDATE attendance_paste_state SET diagnostics=? WHERE id=1",
    ).run(
      JSON.stringify({
        cycleStart: cycle.from,
        cycleEnd: cycle.to,
        mtdAvailable: snapshots.length > 0,
        mtdMessage: differentCycle
          ? mtdDifferentCycle
          : snapshots.length
            ? null
            : mtdNotPasted,
        warnings: paste.warnings,
        sourceWarnings: paste.sourceWarnings,
        latestCodes: [
          ...new Set(
            paste.records
              .filter((row) => paste.dates.includes(row.date))
              .map((row) => row.code),
          ),
        ],
        latestDate: paste.dates.at(-1),
      }),
    );
    if (differentCycle)
      db.prepare(
        "DELETE FROM attendance_mtd_snapshots WHERE cycle_start=? AND cycle_end=?",
      ).run(cycle.from, cycle.to);
    const already = db
      .prepare(
        "SELECT 1 FROM attendance_mtd_snapshots WHERE sync_date=? LIMIT 1",
      )
      .get(today);
    if (changed || !already) {
      db.prepare("DELETE FROM attendance_mtd_snapshots WHERE sync_date=?").run(
        today,
      );
      const snapshot = db.prepare(
        "INSERT INTO attendance_mtd_snapshots VALUES (?,?,?,?,?)",
      );
      for (const row of snapshots)
        snapshot.run(
          today,
          row.code,
          cycle.from,
          cycle.to,
          JSON.stringify(row.fields),
        );
    }
    return changed;
  })();
}

/**
 * Compare WFM with WFM (before TL corrections), including MTD-only agents.
 */
export function mtdDailyMismatch(
  db: Db,
  paste: Paste,
  cycleStartDay: number,
  codes: Set<string>,
) {
  if (!paste.snapshots.length) return [];
  const cycle = coachingCycle(paste.dates.at(-1)!, cycleStartDay);
  const daily = new Map<
    string,
    { late: number; missing: number; incidents: number }
  >();
  for (const row of db
    .prepare(
      "SELECT d.code,d.missing,p.fields FROM attendance_days d LEFT JOIN attendance_paste_details p ON p.code=d.code AND p.date=d.date WHERE d.date BETWEEN ? AND ?",
    )
    .all(cycle.from, cycle.to) as {
    code: string;
    missing: string | null;
    fields: string | null;
  }[]) {
    const total = daily.get(row.code) ?? { late: 0, missing: 0, incidents: 0 };
    const late = minutes(JSON.parse(row.fields ?? "{}").lateness) ?? 0;
    total.late += late;
    total.missing += minutes(row.missing) ?? 0;
    total.incidents += Number(late > 0);
    daily.set(row.code, total);
  }
  return paste.snapshots.flatMap(({ code, fields }) => {
    // A blank MTD cell means none. Text that is not a duration is skipped.
    const total = daily.get(code);
    const differs = (value: unknown, actual: number) => {
      const reported = value === null ? 0 : minutes(value);
      return reported !== null && Math.abs(reported - actual) >= 1;
    };
    return codes.has(code) &&
      (!total ||
        differs(fields.lateness, total.late) ||
        differs(fields.totalMissingHours, total.missing) ||
        (fields.latenessIncidents !== null &&
          Number(fields.latenessIncidents) !== total.incidents))
      ? [code]
      : [];
  });
}

export function attendancePasteStale(db: Db, now: Date) {
  const last = db
    .prepare(
      "SELECT last_changed_at AS lastChangedAt FROM attendance_paste_state WHERE id=1",
    )
    .get() as { lastChangedAt: string } | undefined;
  return !!last && now.getTime() - Date.parse(last.lastChangedAt) > dayMs;
}

export function effectivePasteRecords(paste: Paste, config: Config) {
  const comments = new Map(
    paste.comments.map((row) => [row.code + "|" + row.date, row]),
  );
  const contexts = new Map(
    paste.contexts.map((row) => [row.code + "|" + row.date, row]),
  );
  const details = new Map(
    paste.details.map((row) => [row.code + "|" + row.date, row.fields]),
  );
  return paste.records.map((row) => {
    const key = row.code + "|" + row.date,
      comment = comments.get(key),
      fields = details.get(key);
    return effectiveDay(
      row,
      comment?.note
        ? {
            source: "sheet",
            note: comment.note,
            label: comment.label,
            status: comment.status,
            ...(comment.ambiguous
              ? { warning: "names more than one status, not corrected" }
              : {}),
          }
        : undefined,
      {
        ...contexts.get(key)!,
        login: fields?.login as string | null,
        logout: fields?.logout as string | null,
        tlComment: comment?.note,
      },
      config.statusMap,
    );
  });
}

export function attendancePastePreview(
  paste: Paste,
  config: Config,
  today: string,
) {
  const statusCounts: Record<string, number> = {};
  const rawStatusMap: Record<string, string> = {};
  const mtdStatusCounts: Record<string, number> = {};
  for (const row of effectivePasteRecords(paste, config)) {
    statusCounts[row.status] = (statusCounts[row.status] ?? 0) + 1;
    if (row.raw && row.status !== "Unknown") rawStatusMap[row.raw] = row.status;
  }
  for (const { fields } of paste.snapshots)
    mtdStatusCounts[fields.mappedStatus] =
      (mtdStatusCounts[fields.mappedStatus] ?? 0) + 1;
  return {
    layout: "long" as const,
    dataRows: paste.rowsRead,
    matchedRows: paste.records.length,
    otherRows: paste.otherRows,
    unmatchedTeamRows: 0,
    invalidDateRows: 0,
    records: paste.records.length,
    dateRange: { from: paste.dates[0], to: paste.dates.at(-1)! },
    sampleStatuses: [
      ...new Set(effectivePasteRecords(paste, config).map((row) => row.status)),
    ],
    statusCounts,
    rawStatusMap,
    halfDayStatuses: halfDayStatuses.filter((status) => statusCounts[status]),
    mtdRows: paste.snapshots.length,
    mtdStatusCounts,
    cycle: coachingCycle(paste.dates.at(-1)!, config.coachingCycleStartDay),
    currentCycle: coachingCycle(today, config.coachingCycleStartDay),
    warnings: [
      ...paste.sourceWarnings,
      ...(paste.unknownCodes.length
        ? [
            paste.unknownCodes.length +
              " codes in the attendance paste aren't on your roster yet — run Sync all (" +
              paste.unknownCodes.join(", ") +
              ")",
          ]
        : []),
      ...(!paste.snapshots.length ? [mtdNotPasted] : []),
      ...(paste.warnings.length
        ? [
            `Formula errors: ${paste.warnings.length} mapped cells (see Settings)`,
          ]
        : []),
    ],
  };
}

export function pasteDiagnostics(db: Db) {
  const row = db
    .prepare("SELECT diagnostics FROM attendance_paste_state WHERE id=1")
    .get() as { diagnostics: string } | undefined;
  return row
    ? (JSON.parse(row.diagnostics) as {
        cycleStart: string;
        cycleEnd: string;
        mtdAvailable: boolean;
        mtdMessage?: string | null;
        warnings: AttendanceCellWarning[];
        sourceWarnings?: string[];
        latestCodes?: string[];
        latestDate?: string;
      })
    : null;
}
export function mtdMessageForCycle(
  db: Db,
  cycle: { from: string; to: string },
) {
  const diagnostics = pasteDiagnostics(db);
  return diagnostics?.cycleStart === cycle.from &&
    diagnostics.cycleEnd === cycle.to
    ? (diagnostics.mtdMessage ??
        (!diagnostics.mtdAvailable ? mtdNotPasted : undefined))
    : undefined;
}
export function mtdForCycle(db: Db, cycle: { from: string; to: string }) {
  const diagnostics = pasteDiagnostics(db);
  if (
    diagnostics?.cycleStart === cycle.from &&
    diagnostics.cycleEnd === cycle.to &&
    !diagnostics.mtdAvailable
  )
    return null;
  return (
    (db
      .prepare(
        "SELECT MAX(d.sync_date) FROM attendance_mtd_snapshots d JOIN agents a ON a.code=d.code WHERE a.owner_group='mine' AND d.cycle_start=? AND d.cycle_end=?",
      )
      .pluck()
      .get(cycle.from, cycle.to) as string | null) ?? null
  );
}
