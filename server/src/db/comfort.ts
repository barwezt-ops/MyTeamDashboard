// Small owner preferences, and what the last attendance read found.
import { z } from "zod";
import type { Db } from "./db.js";
import { hasTable } from "./tables.js";

export const patternKinds = [
  "late-weekday",
  "missing-after-off",
  "break-streak",
] as const;

const minutes = z.number().int().min(0).max(1440);
const step = z
  .strictObject({
    count: z.number().int().min(1).max(99),
    from: minutes,
    /** Empty means "and over". */
    to: minutes.nullable(),
    result: z.string().trim().min(1).max(200),
  })
  .refine((s) => s.to === null || s.to >= s.from, "The range ends too early");

export const comfortSchema = z.strictObject({
  /** The company's lateness steps. Ships empty; information only. */
  ladder: z.array(step).max(50).default([]),
  /** Pattern types the owner switched off. */
  quietPatterns: z.array(z.enum(patternKinds)).max(10).default([]),
});
export type ComfortPreferences = z.infer<typeof comfortSchema>;
export type LadderStep = ComfortPreferences["ladder"][number];

function read(db: Db, table: "comfort_preferences" | "sync_changes") {
  const value = hasTable(db, table)
    ? (db.prepare(`SELECT value FROM ${table} WHERE id=1`).pluck().get() as
        string | undefined)
    : undefined;
  return value ? (JSON.parse(value) as unknown) : null;
}
const write = (
  db: Db,
  table: "comfort_preferences" | "sync_changes",
  value: unknown,
) =>
  db
    .prepare(
      `INSERT INTO ${table} VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value`,
    )
    .run(JSON.stringify(value));

export const comfortPreferences = (db: Db): ComfortPreferences =>
  comfortSchema.parse(read(db, "comfort_preferences") ?? {});

export function saveComfort(db: Db, change: Partial<ComfortPreferences>) {
  const next = comfortSchema.parse({ ...comfortPreferences(db), ...change });
  write(db, "comfort_preferences", next);
  return next;
}

export type ChangedItem = { code: string; name: string; reason: string };
export type Changes = {
  new: ChangedItem[];
  cleared: ChangedItem[];
  changed: ChangedItem[];
};
export type PasteRead = {
  agents: number;
  from: string;
  to: string;
  mtdAgents: number;
  errorCells: number;
};
export type SyncSummary = { read?: PasteRead; changes?: Changes };

export const syncSummary = (db: Db) =>
  (read(db, "sync_changes") as SyncSummary | null) ?? {};
export const saveSyncSummary = (db: Db, change: SyncSummary) =>
  write(db, "sync_changes", { ...syncSummary(db), ...change });
