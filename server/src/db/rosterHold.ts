// A roster update that was refused because too many people disappeared at once.
// It holds codes only, and goes away with the next accepted roster.
import { z } from "zod";
import type { Db } from "./db.js";
import { hasTable } from "./tables.js";

const schema = z.strictObject({
  at: z.string(),
  codes: z.array(z.string()),
  /** Active people on the team before the update. */
  total: z.number().int(),
  approved: z.boolean(),
});
type Hold = z.infer<typeof schema>;

export function rosterHold(db: Db): Hold | null {
  const row = hasTable(db, "roster_hold")
    ? (db.prepare("SELECT value FROM roster_hold WHERE id=1").pluck().get() as
        string | undefined)
    : undefined;
  return row ? schema.parse(JSON.parse(row)) : null;
}

const store = (db: Db, hold: Hold) =>
  db
    .prepare("INSERT OR REPLACE INTO roster_hold VALUES(1,?)")
    .run(JSON.stringify(hold));

export const holdRoster = (
  db: Db,
  codes: string[],
  total: number,
  at: string,
) => store(db, { at, codes: [...codes].sort(), total, approved: false });

export const clearHold = (db: Db) =>
  db.prepare("DELETE FROM roster_hold").run();

/** False when the list changed since the owner looked at it. */
export function approveRoster(db: Db, codes: string[]) {
  const hold = rosterHold(db);
  if (!hold || JSON.stringify([...codes].sort()) !== JSON.stringify(hold.codes))
    return false;
  store(db, { ...hold, approved: true });
  return true;
}

export type RosterHoldView = {
  total: number;
  people: { code: string; name: string }[];
};
export function rosterHoldView(db: Db): RosterHoldView | null {
  const hold = rosterHold(db);
  if (!hold || hold.approved) return null;
  const name = db.prepare("SELECT full_name FROM agents WHERE code=?").pluck();
  return {
    total: hold.total,
    people: hold.codes.map((code) => ({
      code,
      name: (name.get(code) as string | undefined) ?? code,
    })),
  };
}
