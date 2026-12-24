import type { Db } from "./db.js";

/** The preview CLI can read an older database, so optional tables are checked. */
export const hasTable = (db: Db, name: string) =>
  !!db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
    .get(name);
