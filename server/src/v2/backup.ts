// Owner-entered records, plus the line history that cannot be fetched again.
import { schedulePreferencesSchema } from "../db/plan.js";
import { followupSchema } from "../db/followup.js";
import { comfortSchema } from "../db/comfort.js";
import { kpiSchema, mprSchema } from "../db/kpi.js";
import { outboundNumbersSchema, outboundSchema } from "../db/outbound.js";
import { callPreferencesSchema } from "./callPreferences.js";
import { z } from "zod";
import { statuses } from "../api/dto.js";
import { attendancePreferencesSchema } from "./attendancePreferences.js";
import type { Db } from "../db/db.js";
import {
  coachingTypes,
  followUpStates,
  measures,
  settingsSchema,
  coachingPreferencesSchema,
} from "./settings.js";

const text = z.string().max(100000),
  id = z.number().int().positive(),
  stamp = z.iso.datetime();
const json = (check: (value: unknown) => boolean, message: string) =>
  text.refine((s) => {
    try {
      return check(JSON.parse(s));
    } catch {
      return false;
    }
  }, message);
const arrayJson = json(Array.isArray, "Invalid JSON array");
const stringsJson = json(
  (value) =>
    Array.isArray(value) && value.every((item) => typeof item === "string"),
  "Invalid string array",
);
export const ownerBackupSchema = z
  .strictObject({
    coachings: z.array(
      z.strictObject({
        id,
        code: text,
        date: z.iso.date(),
        type: z.enum(coachingTypes),
        reasons: arrayJson,
        evidence: arrayJson,
        what_happened: text,
        what_was_said: text,
        next_step: text,
        acknowledged: z.union([z.literal(0), z.literal(1)]),
        measure: z.enum(measures),
        target: z.number().nonnegative().nullable(),
        created_at: stamp,
      }),
    ),
    coachingDetails: z
      .array(
        z.strictObject({
          coaching_id: id,
          objective: text.nullable().default(null),
          went_well: text.nullable().default(null),
          could_be_better: text.nullable().default(null),
          action_items: stringsJson.nullable().default(null),
          support: text.nullable().default(null),
          expectations: text.nullable().default(null),
          topics: stringsJson.nullable().default(null),
          source: z.enum(["app", "outside"]).default("app"),
          updated_at: stamp.nullable().default(null),
        }),
      )
      .default([]),
    callPreferences: z
      .array(
        z.strictObject({
          id: z.literal(1),
          value: json(
            (value) => callPreferencesSchema.safeParse(value).success,
            "Invalid call preferences",
          ),
        }),
      )
      .max(1)
      .default([]),
    // Keys added in V3 are optional: restoring an older file leaves those
    // records as they are.
    dayCorrections: z
      .array(
        z.strictObject({
          code: text,
          date: z.iso.date(),
          label: text,
          status: z.enum(statuses),
        }),
      )
      .optional(),
    dayOverrides: z
      .array(
        z.strictObject({
          code: text,
          date: z.iso.date(),
          late: z.number().int(),
          missing: z.number().int(),
          brk: z.number().int(),
          absence: z.number().int(),
          half: text,
          shift_start: text,
          shift_end: text,
          reason: text,
          facts: text,
        }),
      )
      .optional(),
    itemActions: z
      .array(
        z.strictObject({
          id: text,
          kind: text,
          facts: arrayJson,
          until: text,
          reason: text,
          created_at: stamp,
        }),
      )
      .optional(),
    reviewLists: z
      .array(z.strictObject({ key: text, value: arrayJson }))
      .optional(),
    wfmRequests: z
      .array(
        z.strictObject({
          code: text,
          date: z.iso.date(),
          requested: text,
          asked_on: z.iso.date(),
          // WFM's own words stay on this PC, so this is restored empty.
          prior_answer: z.literal("").optional(),
          closed: text,
        }),
      )
      .optional(),
    kpiPreferences: z
      .array(
        z.strictObject({
          id: z.literal(1),
          value: json(
            (value) => kpiSchema.safeParse(value).success,
            "Invalid KPI rules",
          ),
        }),
      )
      .optional(),
    mprRecords: z
      .array(
        z.strictObject({
          code: text,
          cycle_from: z.iso.date(),
          value: json(
            (value) => mprSchema.safeParse(value).success,
            "Invalid monthly review",
          ),
        }),
      )
      .optional(),
    outboundPreferences: z
      .array(
        z.strictObject({
          id: z.literal(1),
          value: json(
            (value) => outboundSchema.safeParse(value).success,
            "Invalid outbound settings",
          ),
        }),
      )
      .optional(),
    outboundNumbers: z
      .array(
        z.strictObject({
          cycle_from: z.iso.date(),
          value: json(
            (value) => outboundNumbersSchema.safeParse(value).success,
            "Invalid outbound numbers",
          ),
        }),
      )
      .optional(),
    comfortPreferences: z
      .array(
        z.strictObject({
          id: z.literal(1),
          value: json(
            (value) => comfortSchema.safeParse(value).success,
            "Invalid preferences",
          ),
        }),
      )
      .optional(),
    followupPreferences: z
      .array(
        z.strictObject({
          id: z.literal(1),
          value: json(
            (value) => followupSchema.safeParse(value).success,
            "Invalid follow-up preferences",
          ),
        }),
      )
      .optional(),
    schedulePatterns: z
      .array(
        z.strictObject({
          code: text,
          start_date: z.iso.date(),
          pattern: json(
            (value) => !!value && typeof value === "object",
            "Invalid pattern",
          ),
        }),
      )
      .optional(),
    scheduleChanges: z
      .array(
        z.strictObject({
          code: text,
          date: z.iso.date(),
          raw: text,
          status: text,
          shift_start: text,
          shift_end: text,
        }),
      )
      .optional(),
    schedulePreferences: z
      .array(
        z.strictObject({
          id: z.literal(1),
          value: json(
            (value) => schedulePreferencesSchema.safeParse(value).success,
            "Invalid schedule preferences",
          ),
        }),
      )
      .optional(),
    departureChecks: z
      .array(
        z.strictObject({
          code: text,
          item: text,
          state: z.enum(["done", "skipped"]),
        }),
      )
      .optional(),
    agentPauses: z
      .array(
        z.strictObject({
          code: text,
          from_date: z.iso.date(),
          to_date: text,
          reason: text,
        }),
      )
      .optional(),
    coachingExcused: z
      .array(
        z.strictObject({ code: text, cycle_from: z.iso.date(), reason: text }),
      )
      .optional(),
    ownerAgents: z
      .array(
        z.strictObject({
          code: text,
          first_name: text,
          full_name: text,
          account: text,
          line: text,
          hire_date: text,
          merged: z.number().int(),
        }),
      )
      .optional(),
    attendancePreferences: z
      .array(
        z.strictObject({
          id: z.literal(1),
          value: json(
            (value) => attendancePreferencesSchema.safeParse(value).success,
            "Invalid attendance preferences",
          ),
        }),
      )
      .max(1)
      .optional(),
    statusLabels: z
      .array(
        z.strictObject({
          label: z.string().min(1).max(200),
          status: z.enum(statuses),
        }),
      )
      .optional(),
    ownerDepartures: z
      .array(
        z.strictObject({
          code: text,
          last_working_day: z.iso.date(),
          kind: z.enum([
            "Resigned",
            "Resigned on the spot",
            "Terminated",
            "No-show termination",
            "Moved to another team",
            "Other",
          ]),
        }),
      )
      .optional(),
    attendanceExclusions: z.array(z.strictObject({ code: text })).optional(),
    scheduleReviewDismissals: z
      .array(z.strictObject({ id: z.literal(1), members: stringsJson }))
      .max(1)
      .optional(),
    coachingPreferences: z
      .array(
        z.strictObject({
          id: z.literal(1),
          value: json(
            (value) => coachingPreferencesSchema.safeParse(value).success,
            "Invalid coaching preferences",
          ),
        }),
      )
      .max(1)
      .default([]),
    followups: z.array(
      z.strictObject({
        id,
        coaching_id: id,
        code: text,
        date: z.iso.date(),
        state: z.enum(followUpStates),
      }),
    ),
    privateNotes: z.array(
      z.strictObject({
        id,
        code: text,
        date: z.iso.date(),
        body: text,
        tags: arrayJson,
        created_at: stamp,
        updated_at: stamp,
      }),
    ),
    dismissals: z.array(
      z.strictObject({
        id: text,
        facts: arrayJson,
        reason: text,
        dismissed_at: stamp,
      }),
    ),
    settings: z.array(
      z.strictObject({
        key: z.literal("v2"),
        value: json(
          (value) => settingsSchema.safeParse(value).success,
          "Invalid settings",
        ),
      }),
    ),
    lineHistory: z.array(
      z.strictObject({
        id,
        code: text,
        changed_at: stamp,
        changed_on: z.iso.date(),
        line: text,
        account: text,
        template: arrayJson,
      }),
    ),
  })
  .superRefine((v, ctx) => {
    for (const rows of [
      v.coachings,
      v.followups,
      v.privateNotes,
      v.dismissals,
      v.lineHistory,
    ])
      if (new Set(rows.map((r) => r.id)).size !== rows.length)
        ctx.addIssue({ code: "custom", message: "Duplicate owner records" });
    if (
      new Set(v.coachingDetails.map((row) => row.coaching_id)).size !==
      v.coachingDetails.length
    )
      ctx.addIssue({ code: "custom", message: "Duplicate coaching details" });
    if (
      v.coachingDetails.some(
        (row) =>
          !v.coachings.some((coaching) => coaching.id === row.coaching_id),
      )
    )
      ctx.addIssue({
        code: "custom",
        message: "Coaching details coaching is missing",
      });
    if (v.settings.length > 1)
      ctx.addIssue({ code: "custom", message: "Duplicate settings" });
    if (
      v.followups.some(
        (f) =>
          !v.coachings.some((c) => c.id === f.coaching_id && c.code === f.code),
      )
    )
      ctx.addIssue({
        code: "custom",
        message: "Follow-up coaching is missing",
      });
  });
export type OwnerBackup = z.infer<typeof ownerBackupSchema>;

// Delete order respects the follow-up foreign key. Insert order is the reverse.
const tables = [
  ["wfm_requests", "wfmRequests", "code,date"],
  ["kpi_preferences", "kpiPreferences", "id"],
  ["mpr_records", "mprRecords", "code,cycle_from"],
  ["outbound_preferences", "outboundPreferences", "id"],
  ["outbound_numbers", "outboundNumbers", "cycle_from"],
  ["comfort_preferences", "comfortPreferences", "id"],
  ["followup_preferences", "followupPreferences", "id"],
  ["schedule_patterns", "schedulePatterns", "code,start_date"],
  ["schedule_changes", "scheduleChanges", "code,date"],
  ["schedule_preferences", "schedulePreferences", "id"],
  ["departure_checks", "departureChecks", "code,item"],
  ["agent_pauses", "agentPauses", "code,from_date"],
  ["coaching_excused", "coachingExcused", "code,cycle_from"],
  ["owner_agents", "ownerAgents", "code"],
  ["day_overrides", "dayOverrides", "code"],
  ["item_actions", "itemActions", "id"],
  ["review_lists", "reviewLists", "key"],
  ["attendance_corrections", "dayCorrections", "code"],
  ["attendance_preferences", "attendancePreferences", "id"],
  ["status_label_mappings", "statusLabels", "label"],
  ["owner_departures", "ownerDepartures", "code"],
  ["attendance_exclusions", "attendanceExclusions", "code"],
  ["schedule_review_dismissals", "scheduleReviewDismissals", "id"],
  ["coaching_details", "coachingDetails", "coaching_id"],
  ["call_preferences", "callPreferences", "id"],
  ["coaching_preferences", "coachingPreferences", "id"],
  ["coaching_followups", "followups", "id"],
  ["coachings", "coachings", "id"],
  ["private_notes", "privateNotes", "id"],
  ["flag_dismissals", "dismissals", "id"],
  ["owner_settings", "settings", "key"],
  ["line_history", "lineHistory", "id"],
] as const;

// Free-text notes stay on this PC, so these tables are read without them.
const columns: Partial<Record<string, string>> = {
  wfm_requests: "code,date,requested,asked_on,closed",
  coachings:
    "id,code,date,type,reasons,evidence,what_happened,what_was_said,next_step,acknowledged,measure,target,created_at",
  attendance_corrections: "code,date,label,status",
  day_overrides:
    "code,date,late,missing,brk,absence,half,shift_start,shift_end,reason,facts",
};

export function ownerBackup(db: Db): OwnerBackup {
  return ownerBackupSchema.parse(
    Object.fromEntries(
      tables.map(([table, key, order]) => [
        key,
        db
          .prepare(
            `SELECT ${columns[table] ?? "*"} FROM ${table} ORDER BY ${order}`,
          )
          .all(),
      ]),
    ),
  );
}
export function restoreOwner(db: Db, data: OwnerBackup) {
  // Notes are not in the file, so keep the ones already on this PC.
  const notes = ["attendance_corrections", "day_overrides"].map((table) => ({
    table,
    rows: db
      .prepare(`SELECT code,date,note FROM ${table} WHERE note<>''`)
      .all() as { code: string; date: string; note: string }[],
  }));
  for (const [table, key] of tables)
    if (data[key]) db.prepare(`DELETE FROM ${table}`).run();
  for (const [table, key] of [...tables].reverse()) {
    for (const row of data[key] ?? []) {
      // Column names come from the strict schema above.
      const names = Object.keys(row);
      const values = names.map((c) => "@" + c);
      if (table === "attendance_corrections") {
        names.push("note");
        values.push("''");
      }
      db.prepare(
        `INSERT INTO ${table} (${names.join(",")}) VALUES (${values.join(",")})`,
      ).run(row);
    }
  }
  // Hand-added agents must still be on the roster after a restore.
  db.prepare(
    `INSERT OR IGNORE INTO agents(code,first_name,full_name,account,account2,dtl,tl,stl,title,hire_date,owner_group,active)
     SELECT code,first_name,full_name,account,'','','','','',NULLIF(hire_date,''),'mine',1 FROM owner_agents WHERE merged=0`,
  ).run();
  for (const { table, rows } of notes) {
    const keep = db.prepare(
      `UPDATE ${table} SET note=@note WHERE code=@code AND date=@date`,
    );
    for (const row of rows) keep.run(row);
  }
}
