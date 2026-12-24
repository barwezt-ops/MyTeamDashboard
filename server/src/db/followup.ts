// Settings and owner records for WFM follow-up and closing a cycle.
import { z } from "zod";
import type { Db } from "./db.js";
import { hasTable } from "./tables.js";

const template = z.string().trim().min(1).max(500);
export const followupSchema = z.strictObject({
  /** How long the "Closing cycle" card shows in a new cycle. */
  closingDays: z.number().int().min(1).max(31).default(7),
  /** Start date of the cycle whose closing card the owner dismissed. */
  closedCycle: z.string().max(10).default(""),
  statusTemplate: template.default(
    "Please update status to {status} - submitted and approved through POP",
  ),
  waiveTemplate: template.default(
    "Please waive {what} for this day - approved",
  ),
  shiftTemplate: template.default("Please update the shift to {shift}"),
});
export type FollowupPreferences = z.infer<typeof followupSchema>;

export function followupPreferences(db: Db): FollowupPreferences {
  const row = hasTable(db, "followup_preferences")
    ? (db
        .prepare("SELECT value FROM followup_preferences WHERE id=1")
        .pluck()
        .get() as string | undefined)
    : undefined;
  return followupSchema.parse(row ? JSON.parse(row) : {});
}

export function saveFollowup(db: Db, change: Partial<FollowupPreferences>) {
  const next = followupSchema.parse({ ...followupPreferences(db), ...change });
  db.prepare(
    "INSERT INTO followup_preferences VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value",
  ).run(JSON.stringify(next));
  return next;
}

/** Days where the owner accepted WFM's version over the TL comment. */
export const acceptedWfm = (db: Db) =>
  new Set(
    hasTable(db, "wfm_requests")
      ? (db
          .prepare(
            "SELECT code||'|'||date FROM wfm_requests WHERE closed='accepted'",
          )
          .pluck()
          .all() as string[])
      : [],
  );
