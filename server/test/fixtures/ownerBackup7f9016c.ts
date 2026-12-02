// Frozen previous-release settings and owner backup. Do not import current schemas.
// Owner-entered settings and records. Thresholds ship empty except the one the
// owner has set: three or more lateness incidents in a cycle.
import { z } from "zod";
import type { Db } from "../../src/db/db.js";
// The fixed choices on owner-entered coaching records.
export const reasons = [
  "attendance",
  "quality",
  "behaviour",
  "recognition",
] as const;
export const coachingTypes = [
  "corrective",
  "recognition",
  "follow-up",
] as const;
export const measures = ["none", "lateness", "missing", "breaks"] as const;
export const followUpStates = ["open", "done", "kept", "not kept"] as const;

export const coachingLists = {
  objective: ["Conformance", "Performance", "Quality", "Behaviour"],
  couldBeBetter: [
    "Punctuality",
    "Missing time",
    "Break exceeding",
    "Break violation (first/last 30 min)",
    "Roaming without break",
    "Absence / NCNS",
    "TE routing errors",
    "Booking errors (provider/age rules)",
    "Call handling",
    "Ownership",
    "Applying past coaching",
  ],
  wentWell: [
    "Acknowledgement and ownership",
    "Open to feedback",
    "Strong KPI/QA results",
    "Accountability",
    "Consistency",
  ],
  actionItems: [
    "Arrive before shift start so you are logged in and ready on time",
    "Let me know in advance if anything may affect your start time",
    "Check the SOP or ask an SME or me before acting when unsure",
    "Zero lateness or missing incidents until the follow-up date",
    "Stay within the allowed lateness grace incidents for the full cycle",
    "Take a break only at the scheduled time",
  ],
  support: [
    "None at this time. Will reach out to me if anything comes up.",
    "Refresher session with L&D",
    "SME session",
    "Shadowing an SME",
  ],
  expectations: [
    "0 late incidents moving forward",
    "No repeat errors moving forward. Work will be spot-checked",
    "Any repeat will be followed up with another coaching session",
    "Any repeat may lead to an action plan",
  ],
};

const count = z.number().int().positive().nullable().default(null);
const fields = z.strictObject({
  excludedFinalStatuses: z
    .array(z.string().trim().min(1).max(200))
    .max(100)
    .default(["Waived"]),
  departmentNames: z
    .record(
      z.string().trim().min(1).max(100),
      z.string().trim().min(1).max(200),
    )
    .default({
      WH: "Women's Health",
      BH: "Behavioral Health",
      PEDS: "Pediatrics",
      IM: "Internal Medicine",
      AC: "Acute Care",
    }),
  cycleStartDay: z.number().int().min(1).max(28).default(21),
  latenessIncidents: z.number().int().positive().nullable().default(3),
  missingMinutes: count,
  missingDays: count,
  missingWindowDays: count,
  breakConsecutive: count,
  /** NCNS/AWOL days per cycle. Empty until the owner decides. */
  absentDays: count,
  qaBelow: z.number().min(0).max(100).nullable().default(null),
  noQaDays: count,
  coachingLists: z
    .strictObject({
      objective: z
        .array(z.string().trim().min(1).max(200))
        .max(100)
        .default(coachingLists.objective),
      couldBeBetter: z
        .array(z.string().trim().min(1).max(200))
        .max(100)
        .default(coachingLists.couldBeBetter),
      wentWell: z
        .array(z.string().trim().min(1).max(200))
        .max(100)
        .default(coachingLists.wentWell),
      actionItems: z
        .array(z.string().trim().min(1).max(10000))
        .max(100)
        .default(coachingLists.actionItems),
      support: z
        .array(z.string().trim().min(1).max(10000))
        .max(100)
        .default(coachingLists.support),
      expectations: z
        .array(z.string().trim().min(1).max(10000))
        .max(100)
        .default(coachingLists.expectations),
    })
    .default(coachingLists),
  followUpDays: z.number().int().min(0).max(365).default(7),
  coachingTarget: z.number().int().min(1).max(31).default(2),
  staffing: z
    .record(z.string().min(1).max(100), z.number().int().nonnegative())
    .default({}),
  reportTemplate: z.string().max(20000).default(""),
  /** The account named in the attendance email's subject. */
  reportAccount: z.string().trim().max(200).default(""),
  /** The attendance email's subject; empty uses the default layout. */
  emailSubject: z.string().trim().max(300).default(""),
  /** The MPR preparation layout; empty uses the default. */
  mprTemplate: z.string().max(20000).default(""),
  /** Hours for automatic attendance reads; empty uses the config file. */
  attendanceHours: z
    .strictObject({
      start: z.number().int().min(0).max(23),
      end: z.number().int().min(0).max(24),
    })
    .refine(
      (hours) => hours.start !== hours.end,
      "Set different attendance start and end hours",
    )
    .nullable()
    .default(null),
  /** Saved Team table views. */
  views: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(40),
        columns: z.array(z.string().max(80)).max(100),
        sort: z.string().max(80),
        descending: z.boolean(),
        line: z.string().max(100),
        flagged: z.boolean(),
        compact: z.boolean(),
      }),
    )
    .max(20)
    .default([]),
});
export const coachingPreferencesSchema = fields.pick({
  coachingLists: true,
  followUpDays: true,
});
export const settingsSchema = fields.refine(
  (s) => (s.missingDays === null) === (s.missingWindowDays === null),
  "Set both missing days and its window",
);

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
  ["coaching_details", "coachingDetails", "coaching_id"],
  ["coaching_preferences", "coachingPreferences", "id"],
  ["coaching_followups", "followups", "id"],
  ["coachings", "coachings", "id"],
  ["private_notes", "privateNotes", "id"],
  ["flag_dismissals", "dismissals", "id"],
  ["owner_settings", "settings", "key"],
  ["line_history", "lineHistory", "id"],
] as const;

export function ownerBackup(db: Db): OwnerBackup {
  return ownerBackupSchema.parse(
    Object.fromEntries(
      tables.map(([table, key, order]) => [
        key,
        db
          .prepare(
            table === "coachings"
              ? "SELECT id,code,date,type,reasons,evidence,what_happened,what_was_said,next_step,acknowledged,measure,target,created_at FROM coachings ORDER BY id"
              : `SELECT * FROM ${table} ORDER BY ${order}`,
          )
          .all(),
      ]),
    ),
  );
}
export function restoreOwner(db: Db, data: OwnerBackup) {
  for (const [table] of tables) db.prepare(`DELETE FROM ${table}`).run();
  for (const [table, key] of [...tables].reverse()) {
    for (const row of data[key]) {
      // Column names come from the strict schema above.
      const columns = Object.keys(row);
      db.prepare(
        `INSERT INTO ${table} (${columns.join(",")}) VALUES (${columns.map((c) => "@" + c).join(",")})`,
      ).run(row);
    }
  }
}
