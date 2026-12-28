// The outbound team is scored on its daily work, not on the phone. No sheet has
// those numbers, so the owner types them once a cycle. Kept in their own tables:
// the previous release refuses unknown keys in the KPI rules.
import { z } from "zod";
import type { Db } from "./db.js";
import { hasTable } from "./tables.js";

const percent = z.number().min(0).max(100);
const amount = z.number().min(0).max(100000);

export const outboundSchema = z.strictObject({
  /** Roster accounts on the outbound side. Empty: any account named outbound. */
  accounts: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
  /** The first cycle these measures count in. Empty: every cycle. */
  from: z.iso.date().nullable().default(null),
  /** What the team does every day, shown on Home. */
  tasks: z.array(z.string().trim().min(1).max(120)).max(30).default([]),
  /** The end-of-day average is measured against the team average. */
  eodWeight: percent.nullable().default(null),
  trackerWeight: percent.nullable().default(null),
  trackerMin: percent.nullable().default(null),
  escalationWeight: percent.nullable().default(null),
  escalationMax: z.number().int().min(0).max(999).nullable().default(null),
});
export type OutboundSettings = z.infer<typeof outboundSchema>;

export const outboundScoreSchema = z.strictObject({
  eod: amount.nullable().default(null),
  tracker: percent.nullable().default(null),
  escalations: z.number().int().min(0).max(999).nullable().default(null),
});
export type OutboundScore = z.infer<typeof outboundScoreSchema>;

export const outboundNumbersSchema = z.strictObject({
  teamAverage: amount.nullable().default(null),
  people: z
    .record(z.string().regex(/^\d{1,20}$/), outboundScoreSchema)
    .default({}),
});
export type OutboundNumbers = z.infer<typeof outboundNumbersSchema>;

const stored = (db: Db, table: string, where: string, ...keys: string[]) => {
  const row = hasTable(db, table)
    ? (db
        .prepare(`SELECT value FROM ${table} WHERE ${where}`)
        .pluck()
        .get(...keys) as string | undefined)
    : undefined;
  return row ? JSON.parse(row) : {};
};

export const outboundSettings = (db: Db) =>
  outboundSchema.parse(stored(db, "outbound_preferences", "id=1"));

export function saveOutbound(db: Db, value: z.input<typeof outboundSchema>) {
  const next = outboundSchema.parse(value);
  db.prepare("INSERT OR REPLACE INTO outbound_preferences VALUES(1,?)").run(
    JSON.stringify(next),
  );
  return next;
}

export const outboundNumbers = (db: Db, cycle: string) =>
  outboundNumbersSchema.parse(
    stored(db, "outbound_numbers", "cycle_from=?", cycle),
  );

/** How the outbound side is scored in one cycle. */
export type OutboundWork = {
  settings: OutboundSettings;
  numbers: OutboundNumbers;
  cycle: string;
};
export const outboundWork = (db: Db, cycle: string): OutboundWork => ({
  settings: outboundSettings(db),
  numbers: outboundNumbers(db, cycle),
  cycle,
});

/** People who are not in the form, such as leavers, keep their numbers. */
export function saveOutboundNumbers(
  db: Db,
  cycle: string,
  value: OutboundNumbers,
) {
  const people = { ...outboundNumbers(db, cycle).people, ...value.people };
  db.prepare("INSERT OR REPLACE INTO outbound_numbers VALUES(?,?)").run(
    cycle,
    JSON.stringify({ ...value, people }),
  );
}
