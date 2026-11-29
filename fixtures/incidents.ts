// Synthetic incidents only. Never place source IDs or real feedback here.
import type { Db } from "../server/src/db/db.js";
import {
  parseIncidents,
  storeIncidents,
  type IncidentKind,
} from "../server/src/v2/incidents.js";
import { incidentColumns } from "../server/src/fetch/googleSheets.js";
import { indexOf } from "../server/src/parse/columns.js";
export function incidentHeader(
  kind: IncidentKind,
): (string | number | boolean)[] {
  const row: string[] = [];
  for (const [column, name] of Object.entries(incidentColumns[kind]))
    row[indexOf(column)] = name;
  return row;
}
export const demoBreak = (
  date = "2026-11-22",
  feedback = "Cascaded",
  status = "",
) => [
  "99101",
  "Demo Agent",
  date,
  "3:00 PM",
  "12:00 AM",
  "3:19 PM",
  "0:18:00",
  "first 30 minutes",
  "Verbal Warning",
  feedback,
  status,
];
export const demoRoaming = (
  date = "2026-11-24",
  feedback = "",
  status = "",
) => [
  "99101",
  "Demo Agent",
  date,
  "6:19 PM",
  "Verbal Warning",
  feedback,
  status,
];
export function seedIncidents(db: Db) {
  const codes = new Set(["99101"]);
  storeIncidents(
    db,
    "breaks",
    parseIncidents(
      [
        incidentHeader("breaks"),
        demoBreak(),
        demoBreak("2026-11-23"),
        demoBreak("2026-11-24", "", "Waived"),
        demoBreak("2026-11-25", "Demo dispute awaiting review"),
      ],
      "breaks",
      codes,
      21,
      "2026-11-26T10:00:00Z",
    ).records,
  );
  storeIncidents(
    db,
    "roaming",
    parseIncidents(
      [incidentHeader("roaming"), demoRoaming()],
      "roaming",
      codes,
      21,
      "2026-11-26T10:00:00Z",
    ).records,
  );
  db.prepare(
    "INSERT INTO sync_log(job,started_at,finished_at,ok,rows_read,rows_kept,warnings) VALUES('breakViolations',?,?,1,5,5,'[]')",
  ).run("2026-11-26T10:00:00Z", "2026-11-26T10:00:00Z");
}
