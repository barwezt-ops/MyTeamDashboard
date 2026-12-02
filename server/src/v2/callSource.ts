// Calls_raw is the only approved phone-data tab; never expand past A-T.
import { z } from "zod";
import type { Config } from "../config.js";
import type { Db } from "../db/db.js";
import { fetchGoogleMappedTabRows } from "../fetch/googleSheets.js";
import { codeOf } from "../parse/normalize.js";
import { incidentDate } from "./incidents.js";

export const callHeaders = [
  "Code",
  "Date",
  "Queue calls",
  "Callbacks",
  "Missed callbacks",
  "Outbound",
  "Total calls",
  "Missed calls",
  "Ring offers",
  "Talk sec",
  "Wrap sec",
  "ACW sec",
  "Handle sec",
  "Break sec",
  "Other sec",
  "Logon sec",
  "Available sec",
  "Ring sec",
  "Chat sec",
  "Flag",
];
export const callNumbers = [
  "queue_calls",
  "callbacks",
  "missed_callbacks",
  "outbound",
  "total_calls",
  "missed_calls",
  "ring_offers",
  "talk_sec",
  "wrap_sec",
  "acw_sec",
  "handle_sec",
  "break_sec",
  "other_sec",
  "logon_sec",
  "available_sec",
  "ring_sec",
  "chat_sec",
] as const;
export const callDaySchema = z.strictObject({
  code: z.string().regex(/^\d+$/),
  date: z.iso.date(),
  ...(Object.fromEntries(
    callNumbers.map((key) => [key, z.number().finite().nonnegative()]),
  ) as Record<(typeof callNumbers)[number], z.ZodNumber>),
  flag: z.string().max(100),
  synced_at: z.iso.datetime(),
});
export type CallDay = {
  code: string;
  date: string;
  flag: string;
  synced_at: string;
} & Record<(typeof callNumbers)[number], number>;
type Cell = string | number | boolean | undefined;
const text = (cell: Cell) => String(cell ?? "").trim();
export function parseCallDays(
  raw: Cell[][],
  codes: Set<string>,
  at = new Date().toISOString(),
  dateOrder: Config["dateOrder"] = "MDY",
) {
  callHeaders.forEach((name, i) => {
    if (text(raw[0]?.[i]).toLowerCase() !== name.toLowerCase())
      throw new Error(
        "CALL_SOURCE_HEADER_MISMATCH:" + String.fromCharCode(65 + i),
      );
  });
  const rows = raw
    .slice(1)
    .map((row, i) => ({ row, number: i + 2 }))
    .filter(
      ({ row }) =>
        row.slice(0, 20).some((c) => text(c)) &&
        text(row[0]) !== "No call data for your team",
    );
  const records: CallDay[] = [],
    warnings: string[] = [];
  const seen = new Set<string>();
  let refused = 0;
  for (const { row, number } of rows) {
    const code = codeOf(text(row[0]));
    if (!/^\d+$/.test(code)) {
      refused++;
      warnings.push("CALL_SOURCE_ROW_REFUSED:" + number);
      continue;
    }
    if (!codes.has(code)) {
      warnings.push("CALL_SOURCE_UNKNOWN_CODE:" + code);
      continue;
    }
    const dateCell = text(row[1]);
    const date = incidentDate(
      /^\d+(?:\.\d+)?$/.test(dateCell) ? Number(dateCell) : dateCell,
      dateOrder,
    );
    const values = callNumbers.map((_, i) => {
      const value = row[i + 2];
      return typeof value === "boolean" ||
        (text(value) && !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text(value)))
        ? NaN
        : Number(text(value));
    });
    if (
      !date ||
      values.some((n) => !Number.isFinite(n) || n < 0) ||
      text(row[19]).length > 100
    ) {
      refused++;
      warnings.push("CALL_SOURCE_ROW_REFUSED:" + number);
      continue;
    }
    const key = code + ":" + date;
    if (seen.has(key)) {
      warnings.push("CALL_SOURCE_DUPLICATE_DAY:" + key);
      continue;
    }
    seen.add(key);
    records.push({
      code,
      date,
      ...Object.fromEntries(callNumbers.map((key, i) => [key, values[i]])),
      flag: text(row[19]),
      synced_at: at,
    } as CallDay);
  }
  if (refused > rows.length * 0.2)
    throw new Error(
      "CALL_SOURCE_TOO_MANY_REFUSED:" +
        refused +
        "/" +
        rows.length +
        ":" +
        warnings
          .filter((w) => w.startsWith("CALL_SOURCE_ROW_REFUSED"))
          .join(","),
    );
  return { records, warnings, rowsRead: rows.length };
}
export function readCallDays(db: Db): CallDay[] {
  return db
    .prepare("SELECT * FROM call_days ORDER BY date DESC,code")
    .all() as CallDay[];
}
export function storeCallDays(db: Db, records: CallDay[]) {
  if (!records.length) return;
  db.transaction(() => {
    const remove = db.prepare("DELETE FROM call_days WHERE date=?");
    const columns = ["code", "date", ...callNumbers, "flag", "synced_at"];
    const insert = db.prepare(
      `INSERT INTO call_days (${columns.join(",")}) VALUES (${columns.map((key) => "@" + key).join(",")})`,
    );
    for (const date of new Set(records.map((row) => row.date)))
      remove.run(date);
    for (const row of records) insert.run(row);
  })();
}
export async function syncCallStats(
  db: Db,
  config: Config,
  dataDir: string,
  now = new Date(),
  request = fetch,
) {
  const source = config.sources.callStats;
  if (!source?.enabled) return { rowsRead: 0, rowsKept: 0, warnings: [] };
  const raw = await fetchGoogleMappedTabRows(
    source.sheetId,
    source.gid,
    1,
    callHeaders,
    dataDir,
    request,
    undefined,
    true,
  );
  const codes = new Set(
    db
      .prepare("SELECT code FROM agents WHERE owner_group='mine'")
      .pluck()
      .all() as string[],
  );
  const report = parseCallDays(raw, codes, now.toISOString(), config.dateOrder);
  storeCallDays(db, report.records);
  return {
    rowsRead: report.rowsRead,
    rowsKept: report.records.length,
    warnings: report.warnings,
  };
}
