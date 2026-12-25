// Owner-entered settings and records. Thresholds ship empty except the one the
// owner has set: three or more lateness incidents in a cycle.
import { callPreferencesSchema, appendCallChoices } from "./callPreferences.js";
import { z } from "zod";
import {
  attendancePreferencesSchema,
  attendancePreferences,
} from "./attendancePreferences.js";
import type { Db } from "../db/db.js";
import { schedulePreferences, schedulePreferencesSchema } from "../db/plan.js";
import { coachingTypes, followUpStates, measures, reasons } from "./choices.js";

import { coachingLists } from "./coachingTemplate.js";

const count = z.number().int().positive().nullable().default(null);
const fields = z.strictObject({
  ...callPreferencesSchema.shape,
  ...attendancePreferencesSchema.shape,
  ...schedulePreferencesSchema.shape,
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
export type V2Settings = z.infer<typeof settingsSchema>;
/**
 * A change to some settings. Omitted fields keep their saved value, and the
 * merged result is validated by `settingsSchema`.
 */
export const settingsPatch = z.record(z.string(), z.unknown());

export function readSettings(db: Db, cycleStartDay = 21): V2Settings {
  const row = db
    .prepare("SELECT value FROM owner_settings WHERE key='v2'")
    .get() as { value: string } | undefined;
  const preferences = db
    .prepare("SELECT value FROM coaching_preferences WHERE id=1")
    .get() as { value: string } | undefined;
  const calls = db
    .prepare("SELECT value FROM call_preferences WHERE id=1")
    .get() as { value: string } | undefined;
  const result = settingsSchema.parse({
    ...(row ? JSON.parse(row.value) : { cycleStartDay }),
    ...(preferences ? JSON.parse(preferences.value) : {}),
    ...(calls ? JSON.parse(calls.value) : {}),
    ...attendancePreferences(db),
    ...schedulePreferences(db),
  });
  // A saved call-preferences row marks the one-time list addition. Later owner edits stay intact.
  if (!calls) result.coachingLists = appendCallChoices(result.coachingLists);
  return result;
}
export function saveSettings(db: Db, settings: V2Settings) {
  const validated = settingsSchema.parse(settings);
  const {
    coachingLists,
    followUpDays,
    ignoreMissingUnder,
    wrongShiftMinutes,
    shiftLengthHours,
    callTargets,
    callMinDays,
    callMinCalls,
    breakAllowanceMin,
    ...legacy
  } = validated;
  db.transaction(() => {
    db.prepare(
      "INSERT INTO attendance_preferences VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value",
    ).run(JSON.stringify({ ignoreMissingUnder }));
    db.prepare(
      "INSERT INTO schedule_preferences VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value",
    ).run(JSON.stringify({ wrongShiftMinutes, shiftLengthHours }));
    db.prepare(
      "INSERT INTO owner_settings(key,value) VALUES ('v2',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    ).run(JSON.stringify(legacy));
    db.prepare(
      "INSERT INTO coaching_preferences(id,value) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value",
    ).run(JSON.stringify({ coachingLists, followUpDays }));
    db.prepare(
      "INSERT INTO call_preferences(id,value) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value",
    ).run(
      JSON.stringify({
        callTargets,
        callMinDays,
        callMinCalls,
        breakAllowanceMin,
      }),
    );
  })();
  return validated;
}

export { reasons, coachingTypes, measures, followUpStates };

const unique = (values: string[]) => new Set(values).size === values.length;
export const coachingSchema = z
  .strictObject({
    code: z.string().min(1).max(100),
    date: z.iso.date(),
    type: z.enum(coachingTypes),
    reasons: z
      .array(z.enum(reasons))
      .min(1)
      .refine(unique, "Duplicate reasons"),
    evidence: z
      .array(z.string().max(300))
      .max(100)
      .refine(unique, "Duplicate evidence"),
    objective: z.string().max(200).nullable().optional(),
    wentWell: z.string().max(10000).nullable().optional(),
    couldBeBetter: z.string().max(10000).nullable().optional(),
    actionItems: z
      .array(z.string().trim().min(1).max(10000))
      .max(100)
      .nullable()
      .optional(),
    support: z.string().max(10000).nullable().optional(),
    expectations: z.string().max(10000).nullable().optional(),
    topics: z
      .array(z.string().trim().min(1).max(200))
      .max(100)
      .nullable()
      .optional(),
    source: z.enum(["app", "outside"]).default("app"),
    whatHappened: z.string().trim().min(1).max(10000),
    whatWasSaid: z.string().max(10000),
    nextStep: z.string().trim().min(1).max(10000),
    followUpDate: z.iso.date().nullable(),
    acknowledged: z.boolean(),
    measure: z.enum(measures).default("none"),
    target: z.number().int().nonnegative().nullable().default(null),
  })
  .refine(
    (s) =>
      s.measure === "none" || (s.followUpDate !== null && s.target !== null),
    "A measurable step needs a target and follow-up date",
  )
  .refine(
    (s) => s.followUpDate === null || s.followUpDate >= s.date,
    "The follow-up date cannot be before the coaching date",
  );
export type CoachingInput = z.infer<typeof coachingSchema>;

export const privateNoteSchema = z.strictObject({
  date: z.iso.date(),
  body: z.string().trim().min(1).max(10000),
  tags: z
    .array(z.string().trim().min(1).max(40))
    .max(10)
    .refine(unique, "Duplicate tags"),
});
export type PrivateNoteInput = z.infer<typeof privateNoteSchema>;
