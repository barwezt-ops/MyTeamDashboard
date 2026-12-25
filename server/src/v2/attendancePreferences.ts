import { z } from "zod";
import type { Db } from "../db/db.js";
export const attendancePreferencesSchema = z.strictObject({
  ignoreMissingUnder: z.number().int().nonnegative().nullable().default(null),
});
export function attendancePreferences(db: Db) {
  const row = db
    .prepare("SELECT value FROM attendance_preferences WHERE id=1")
    .get() as { value: string } | undefined;
  return attendancePreferencesSchema.parse(row ? JSON.parse(row.value) : {});
}
