// Only the approved breakViolations fields reach this module. Feedback stays local.
import { z } from "zod";
import { createHash } from "node:crypto";
import type { Config } from "../config.js";
import type { Db } from "../db/db.js";
import {
  incidentColumns,
  fetchGoogleMappedTabRows,
} from "../fetch/googleSheets.js";
import { indexOf } from "../parse/columns.js";
import { codeOf, coachingCycle, parseDate } from "../parse/normalize.js";
import { parseStatus } from "../parse/status.js";
import { minutes, clockTime, shortDate, plural } from "./templates.js";
import { readSettings, type V2Settings } from "./settings.js";
import type { Candidate } from "./flags.js";

type Cell = string | number | boolean | undefined;
export type IncidentKind = keyof typeof incidentColumns;
export type Incident = {
  id: string;
  code: string;
  date: string;
  cycle_start: string;
  shift_start?: string | null;
  shift_end?: string | null;
  break_time?: string | null;
  duration_min?: number | null;
  type?: string;
  time?: string | null;
  action: string;
  cascade_state: "not cascaded" | "cascaded" | "disputed";
  feedback_text: string;
  final_status: string;
  synced_at: string;
};
export type KindIncident = Incident & { kind: IncidentKind };
const text = (cell: Cell) => String(cell ?? "").trim();
export function incidentDate(
  cell: Cell,
  dateOrder: Config["dateOrder"] = "MDY",
) {
  if (typeof cell !== "number") return parseDate(text(cell), { dateOrder });
  if (!Number.isFinite(cell) || cell < 1 || cell > 2958465) return null;
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(cell) * 86400000)
    .toISOString()
    .slice(0, 10);
}
export function incidentTime(cell: Cell) {
  if (!text(cell)) return null;
  if (
    typeof cell === "number" &&
    (!Number.isFinite(cell) || cell < 0 || cell >= 1)
  )
    throw new Error("Invalid break source time");
  const result = parseStatus(
    typeof cell === "number"
      ? new Date(Math.round(cell * 86400000)).toISOString().slice(11, 16)
      : text(cell),
    {},
  ).shiftStart;
  if (!result) throw new Error("Invalid break source time");
  return result;
}
export function incidentDuration(cell: Cell) {
  if (!text(cell)) return null;
  const value =
    typeof cell === "number"
      ? Number.isFinite(cell) && cell >= 0
        ? cell * 1440
        : null
      : minutes(text(cell));
  if (value === null || !Number.isSafeInteger(Math.round(value)))
    throw new Error("Invalid break source duration");
  return Math.round(value);
}
export function cascadeState(
  cell: Cell,
): Pick<Incident, "cascade_state" | "feedback_text"> {
  const value = text(cell);
  const state =
    !value || /\bnot\b[^a-z]*(yet\s+)?cascad/i.test(value)
      ? "not cascaded"
      : /cascad/i.test(value)
        ? "cascaded"
        : "disputed";
  return {
    cascade_state: state,
    feedback_text: state === "disputed" ? value : "",
  };
}
export function parseIncidents(
  raw: Cell[][],
  kind: IncidentKind,
  codes: Set<string>,
  cycleDay = 21,
  now = new Date().toISOString(),
  dateOrder: Config["dateOrder"] = "MDY",
) {
  const columns = incidentColumns[kind];
  for (const [column, name] of Object.entries(columns)) {
    if (text(raw[0]?.[indexOf(column)]).toLowerCase() !== name.toLowerCase())
      throw new Error("BREAK_SOURCE_HEADER_MISMATCH:" + column);
  }
  const rows = raw
    .slice(1)
    .map((row, index) => ({ row, number: index + 2 }))
    .filter(({ row }) =>
      Object.keys(columns).some((column) => text(row[indexOf(column)])),
    );
  const warnings: string[] = [];
  let refused = 0;
  const refuse = (number: number) => {
    refused++;
    warnings.push("BREAK_SOURCE_ROW_REFUSED:" + kind + ":" + number);
  };
  const unknown = new Set<string>();
  const records: Incident[] = [];
  const occurrences = new Map<string, number>();
  for (const { row, number } of rows) {
    if (/^No (?:break|roaming) incidents for your team$/i.test(text(row[0])))
      continue;
    const code = codeOf(text(row[0])),
      date = incidentDate(row[2], dateOrder);
    if (!/^\d+$/.test(code) || !date) {
      refuse(number);
      continue;
    }
    if (!codes.has(code)) {
      unknown.add(code);
      continue;
    }
    const common = {
      code,
      date,
      cycle_start: coachingCycle(date, cycleDay).from,
      synced_at: now,
    };
    let fields: Omit<
      Incident,
      "id" | "code" | "date" | "cycle_start" | "synced_at"
    >;
    try {
      fields =
        kind === "breaks"
          ? {
              shift_start: incidentTime(row[3]),
              shift_end: incidentTime(row[4]),
              break_time: incidentTime(row[5]),
              duration_min: incidentDuration(row[6]),
              type: text(row[7]),
              action: text(row[8]),
              ...cascadeState(row[9]),
              final_status: text(row[10]),
            }
          : {
              time: incidentTime(row[3]),
              action: text(row[4]),
              ...cascadeState(row[5]),
              final_status: text(row[6]),
            };
    } catch {
      refuse(number);
      continue;
    }
    const facts = {
      kind,
      code,
      date,
      ...(kind === "breaks"
        ? {
            shift_start: fields.shift_start,
            shift_end: fields.shift_end,
            break_time: fields.break_time,
            type: fields.type,
            duration_min: fields.duration_min,
          }
        : { time: fields.time }),
    };
    const base = createHash("sha256")
      .update(JSON.stringify(facts))
      .digest("hex");
    // ponytail: the feed has no ID; retain exact duplicates with an occurrence suffix.
    const occurrence = occurrences.get(base) ?? 0;
    occurrences.set(base, occurrence + 1);
    records.push({ ...common, ...fields, id: base + "-" + occurrence });
  }
  if (refused * 5 > rows.length)
    throw new Error("BREAK_SOURCE_REFUSED_OVER_20_PERCENT:" + kind);
  if (unknown.size)
    warnings.push(
      "BREAK_SOURCE_UNKNOWN_CODES:" + [...unknown].sort().join(","),
    );
  if (!records.length)
    warnings.push(
      "INFO:No " + kind + " incidents imported; stored cycles unchanged",
    );
  return { records, warnings, rowsRead: rows.length };
}
const tableOf = (kind: IncidentKind) =>
  kind === "breaks" ? "break_incidents" : "roaming_incidents";
export function storeIncidents(db: Db, kind: IncidentKind, rows: Incident[]) {
  const table = tableOf(kind);
  db.transaction(() => {
    for (const cycle of new Set(rows.map((row) => row.cycle_start)))
      db.prepare("DELETE FROM " + table + " WHERE cycle_start=?").run(cycle);
    for (const row of rows) {
      const columns = Object.keys(row);
      db.prepare(
        "INSERT INTO " +
          table +
          " (" +
          columns.join(",") +
          ") VALUES (" +
          columns.map((column) => "@" + column).join(",") +
          ")",
      ).run(row);
    }
  })();
}
export function readIncidents(db: Db): KindIncident[] {
  return (["breaks", "roaming"] as const).flatMap((kind) =>
    (
      db
        .prepare("SELECT * FROM " + tableOf(kind) + " ORDER BY date DESC,id")
        .all() as Incident[]
    ).map((row) => ({ ...row, kind })),
  );
}
export const countedIncident = (
  row: Incident,
  settings: Pick<V2Settings, "excludedFinalStatuses">,
) =>
  !settings.excludedFinalStatuses.some(
    (value) => value.toLowerCase() === row.final_status.trim().toLowerCase(),
  );
// Does not include feedback_text: this sentence is safe for copy/export and evidence.
export function incidentLine(
  row: KindIncident,
  settings: Pick<V2Settings, "excludedFinalStatuses">,
) {
  return [
    shortDate(row.date),
    row.kind === "breaks"
      ? "break" + (row.break_time ? " at " + clockTime(row.break_time) : "")
      : "roaming" + (row.time ? " at " + clockTime(row.time) : ""),
    row.kind === "breaks" ? row.type : "",
    row.kind === "breaks" &&
    row.duration_min !== null &&
    row.duration_min !== undefined
      ? row.duration_min + "m"
      : "",
    row.action,
    row.cascade_state === "not cascaded"
      ? "Not cascaded"
      : row.cascade_state === "cascaded"
        ? "Cascaded"
        : "Disputed",
    row.final_status
      ? countedIncident(row, settings)
        ? row.final_status
        : "not counted · " + row.final_status
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
export const incidentEvidenceId = (row: KindIncident) =>
  row.code + "|incident|" + row.kind + "|" + row.id;
export function incidentCandidates(
  rows: KindIncident[],
  settings: V2Settings,
): Candidate[] {
  const counted = rows.filter((row) => countedIncident(row, settings));
  const flags: Candidate[] = counted
    .filter((row) => row.cascade_state === "not cascaded")
    .map((row) => ({
      kind: "cascade-" + row.kind + "-" + row.id,
      severity: "URGENT",
      action: "Review",
      reason: `${row.kind === "breaks" ? "Break" : "Roaming"} violation not cascaded yet`,
      detail: incidentLine(row, settings).replace(
        / · Not cascaded(?= ·|$)/,
        "",
      ),
      clause: `has a ${row.kind === "breaks" ? "break" : "roaming"} violation from ${shortDate(row.date)} not cascaded yet`,
      facts: [incidentEvidenceId(row)],
    }));
  const kinds = new Set(
    counted.map((row) =>
      row.kind === "breaks" ? row.type || "break" : "roaming",
    ),
  );
  for (const kind of kinds) {
    const matches = counted.filter(
      (row) =>
        (row.kind === "breaks" ? row.type || "break" : "roaming") === kind,
    );
    if (matches.length >= 2) {
      const text =
        kind === "roaming"
          ? plural(matches.length, "roaming incident") + " this cycle"
          : matches.length +
            " breaks" +
            (kind === "break"
              ? ""
              : " " +
                (kind.toLowerCase().startsWith("first ") ? "in the " : "") +
                kind.toLowerCase()) +
            " this cycle";
      flags.push({
        kind: "incident-pattern-" + kind,
        severity: "LATER",
        action: "View",
        reason: text,
        detail: text,
        facts: matches.map(incidentEvidenceId),
      });
    }
  }
  return flags;
}
export async function syncIncidents(
  db: Db,
  config: Config,
  dataDir: string,
  now: Date,
  request = fetch,
) {
  const source = config.sources.breakViolations;
  if (!source?.enabled) return { rowsRead: 0, rowsKept: 0, warnings: [] };
  const codes = new Set(
    db
      .prepare("SELECT code FROM agents WHERE owner_group='mine'")
      .pluck()
      .all() as string[],
  );
  const settings = readSettings(db, config.coachingCycleStartDay);
  const pulls: ({ kind: IncidentKind } & ReturnType<typeof parseIncidents>)[] =
    [];
  for (const kind of ["breaks", "roaming"] as const) {
    const raw = await fetchGoogleMappedTabRows(
      source.sheetId,
      kind === "breaks" ? source.breaksGid : source.roamingGid,
      1,
      Object.values(incidentColumns[kind]),
      dataDir,
      request,
      kind,
    );
    pulls.push({
      kind,
      ...parseIncidents(
        raw,
        kind,
        codes,
        settings.cycleStartDay,
        now.toISOString(),
        config.dateOrder,
      ),
    });
  }
  // Validate both tabs before replacing anything.
  db.transaction(() => {
    for (const pull of pulls) storeIncidents(db, pull.kind, pull.records);
  })();
  return {
    rowsRead: pulls.reduce((n, pull) => n + pull.rowsRead, 0),
    rowsKept: pulls.reduce((n, pull) => n + pull.records.length, 0),
    warnings: pulls.flatMap((pull) => pull.warnings),
  };
}

// Explicit columns keep local feedback out of every backup/export payload.
const commonBackup = {
  id: z.string().min(1),
  code: z.string().min(1),
  date: z.iso.date(),
  cycle_start: z.iso.date(),
  action: z.string(),
  cascade_state: z.enum(["not cascaded", "cascaded", "disputed"]),
  final_status: z.string(),
  synced_at: z.iso.datetime(),
};
const breakBackup = z.strictObject({
  ...commonBackup,
  shift_start: z.string().nullable(),
  shift_end: z.string().nullable(),
  break_time: z.string().nullable(),
  duration_min: z.number().int().nonnegative().nullable(),
  type: z.string(),
});
const roamingBackup = z.strictObject({
  ...commonBackup,
  time: z.string().nullable(),
});
export const incidentBackupSchema = z.strictObject({
  breaks: z.array(breakBackup),
  roaming: z.array(roamingBackup),
});
export type IncidentBackup = z.infer<typeof incidentBackupSchema>;
export function incidentBackup(db: Db): IncidentBackup {
  return incidentBackupSchema.parse(
    Object.fromEntries(
      (["breaks", "roaming"] as const).map((kind) => [
        kind,
        db
          .prepare(
            "SELECT " +
              Object.keys(
                (kind === "breaks" ? breakBackup : roamingBackup).shape,
              ).join(",") +
              " FROM " +
              tableOf(kind) +
              " ORDER BY date,id",
          )
          .all(),
      ]),
    ),
  );
}
export function restoreIncidents(db: Db, data: IncidentBackup) {
  for (const kind of ["breaks", "roaming"] as const)
    for (const row of data[kind]) {
      const columns = Object.keys(row);
      db.prepare(
        "INSERT INTO " +
          tableOf(kind) +
          " (" +
          columns.join(",") +
          ") VALUES (" +
          columns.map((key) => "@" + key).join(",") +
          ") ON CONFLICT(id) DO UPDATE SET " +
          columns
            .filter((key) => key !== "id")
            .map((key) => key + "=excluded." + key)
            .join(","),
      ).run(row);
    }
}
