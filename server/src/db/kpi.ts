// The company's KPI rules and the owner's monthly reviews. Rules ship empty and
// only the owner sets them; the app never pays or deducts anything.
import { z } from "zod";
import type { Db } from "./db.js";
import { hasTable } from "./tables.js";

export const kpiMetrics = ["aht", "asa", "acw", "hold", "miss"] as const;
export type KpiMetric = (typeof kpiMetrics)[number];

const percent = z.number().min(0).max(100);
const count = z.number().int().min(1).max(99);
const note = z.string().trim().max(200).default("");
const minutes = z.number().int().min(1).max(10000);
const unique = <T>(key: (row: T) => unknown) => ({
  check: (rows: T[]) => new Set(rows.map(key)).size === rows.length,
  message: "Two rows have the same value",
});
const once = <T extends z.ZodType>(
  row: T,
  key: (row: z.output<T>) => unknown,
) =>
  z
    .array(row)
    .max(30)
    .refine(unique(key).check, unique(key).message)
    .default([]);

export const kpiRuleSchema = z.strictObject({
  name: z.string().trim().min(1).max(60),
  /** Roster accounts these rules cover. */
  accounts: z.array(z.string().trim().min(1).max(100)).min(1).max(20),
  /** Share of the KPI that quality makes up. */
  qualityWeight: percent.nullable().default(null),
  /** "A QA average from X% pays Y% of the quality share." Below all pays 0. */
  qaTiers: once(
    z.strictObject({ from: percent, pays: percent }),
    (r) => r.from,
  ),
  /** Phone targets: seconds, or a percentage for missed calls. */
  targets: once(
    z.strictObject({
      metric: z.enum(kpiMetrics),
      max: z.number().positive().max(100000),
      weight: percent.nullable().default(null),
    }),
    (r) => r.metric,
  ),
  /** "The Nth lateness takes X% off." 100 is the full KPI. */
  lateness: once(z.strictObject({ count, cut: percent, note }), (r) => r.count),
  breakGrace: minutes.nullable().default(null),
  /** "Breaks over by M minutes in the cycle take X% off." */
  breaks: once(
    z.strictObject({ minutes, cut: percent, note }),
    (r) => r.minutes,
  ),
  /** Unplanned leave days at which the full KPI is lost. */
  leaveLoss: count.nullable().default(null),
  /** More leave days than this, and the KPI is paid for days worked only. */
  prorateAfter: z.number().int().min(0).max(99).nullable().default(null),
  prorateDays: z.number().int().min(1).max(31).nullable().default(null),
  /** Leave whose WFM label contains one of these words is not counted. */
  ignoreLeave: z.array(z.string().trim().min(2).max(60)).max(20).default([]),
  /** Anything the app cannot check, shown under the table. */
  note: z.string().trim().max(500).default(""),
});
export type KpiRule = z.infer<typeof kpiRuleSchema>;

export const kpiSchema = z.strictObject({
  rules: z
    .array(kpiRuleSchema)
    .max(20)
    .refine((rules) => {
      const accounts = rules.flatMap((rule) =>
        rule.accounts.map((name) => name.toLowerCase()),
      );
      return new Set(accounts).size === accounts.length;
    }, "An account can only have one set of rules")
    .default([]),
});
export type KpiPreferences = z.infer<typeof kpiSchema>;

export function kpiPreferences(db: Db): KpiPreferences {
  const row = hasTable(db, "kpi_preferences")
    ? (db
        .prepare("SELECT value FROM kpi_preferences WHERE id=1")
        .pluck()
        .get() as string | undefined)
    : undefined;
  return kpiSchema.parse(row ? JSON.parse(row) : {});
}

export function saveKpi(db: Db, value: z.input<typeof kpiSchema>) {
  const next = kpiSchema.parse(value);
  db.prepare("INSERT OR REPLACE INTO kpi_preferences VALUES(1,?)").run(
    JSON.stringify(next),
  );
  return next;
}

export const mprSchema = z.strictObject({
  kpi: z.string().trim().max(60).default(""),
  quality: z.string().trim().max(60).default(""),
  performance: z.string().trim().max(60).default(""),
  /** One expectation per line. */
  points: z.string().trim().max(5000).default(""),
  /** The day the meeting was held, once it was. */
  doneOn: z.iso.date().nullable().default(null),
});
export type MprRecord = z.infer<typeof mprSchema>;

/** Reviews by "code|cycle start". */
export const mprRecords = (db: Db) =>
  new Map(
    (hasTable(db, "mpr_records")
      ? (db.prepare("SELECT code,cycle_from,value FROM mpr_records").all() as {
          code: string;
          cycle_from: string;
          value: string;
        }[])
      : []
    ).map((row) => [
      row.code + "|" + row.cycle_from,
      mprSchema.parse(JSON.parse(row.value)),
    ]),
  );

export const saveMpr = (
  db: Db,
  code: string,
  cycle: string,
  value: MprRecord,
) =>
  db
    .prepare(
      "INSERT OR REPLACE INTO mpr_records(code,cycle_from,value) VALUES(?,?,?)",
    )
    .run(code, cycle, JSON.stringify(value));
