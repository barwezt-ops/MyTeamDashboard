import Database from "better-sqlite3";
import { readFileSync, mkdirSync, mkdtempSync, rmdirSync } from "node:fs";
import { resolve } from "node:path";

export type Db = Database.Database;
function migrateD5(db: Db) {
  // Keep the oldest date and the newest nonempty comment when folding daily D5 rows.
  db.exec(`
    CREATE TEMP TABLE d5_migration AS
    SELECT code || '|D5' AS id, code,
      MIN(date) OVER (PARTITION BY code) AS date, rule_id, severity, missing, source, state,
      FIRST_VALUE(tl_comment) OVER (
        PARTITION BY code ORDER BY (TRIM(tl_comment) <> '') DESC, updated_at DESC, date DESC, id DESC
      ) AS tl_comment,
      auto_cleared, MIN(created_at) OVER (PARTITION BY code) AS created_at, updated_at,
      ROW_NUMBER() OVER (PARTITION BY code ORDER BY date DESC, updated_at DESC, id DESC) AS position
    FROM discrepancies WHERE rule_id='D5';
    DELETE FROM discrepancies WHERE rule_id='D5';
    INSERT INTO discrepancies (
      id, code, date, rule_id, severity, missing, source, state, tl_comment, auto_cleared, created_at, updated_at
    ) SELECT id, code, date, rule_id, severity, missing, source, state, tl_comment, auto_cleared, created_at, updated_at
    FROM d5_migration WHERE position=1;
    DROP TABLE d5_migration;
  `);
}
export function openExistingDbReadOnly(directory: string): Db {
  if (directory === ":memory:")
    throw new Error(
      "Use the DATA_DIR of an existing dashboard for the dry run",
    );
  return new Database(resolve(directory, "dashboard.db"), {
    readonly: true,
    fileMustExist: true,
  });
}

export function openDb(directory: string): Db {
  if (directory !== ":memory:") {
    try {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      rmdirSync(mkdtempSync(resolve(directory, ".write-check-")));
    } catch {
      throw new Error(
        "DATA_DIR is not writable. Set DATA_DIR to a writable directory.",
      );
    }
  }
  const db = new Database(
    directory === ":memory:" ? directory : resolve(directory, "dashboard.db"),
  );
  try {
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    const version = db.pragma("user_version", { simple: true });
    if (version !== 0 && version !== 1 && version !== 2)
      throw new Error("Unsupported database schema version");
    // The paste tables are additive. Keep v2 readable by the prior Windows release on rollback.
    db.transaction(() => {
      if (version === 1) migrateD5(db);
      const rosterSql = db
        .prepare(
          "SELECT sql FROM sqlite_master WHERE type='table' AND name='roster_events'",
        )
        .pluck()
        .get() as string | undefined;
      if (rosterSql && !rosterSql.includes("'department'")) {
        db.exec(
          "ALTER TABLE roster_events RENAME TO roster_events_before_departments",
        );
        db.exec(rosterSql.replace("'rejoined'", "'rejoined','department'"));
        db.exec(
          "INSERT INTO roster_events SELECT * FROM roster_events_before_departments; DROP TABLE roster_events_before_departments",
        );
      }
      db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
      if (
        !db
          .prepare(
            "SELECT 1 FROM pragma_table_info('attendance_paste_state') WHERE name='team_code_count'",
          )
          .get()
      )
        db.exec(
          "ALTER TABLE attendance_paste_state ADD COLUMN team_code_count INTEGER",
        );
      if (
        !db
          .prepare(
            "SELECT 1 FROM pragma_table_info('attendance_paste_state') WHERE name='diagnostics'",
          )
          .get()
      )
        db.exec(
          "ALTER TABLE attendance_paste_state ADD COLUMN diagnostics TEXT NOT NULL DEFAULT '{}'",
        );
      if (
        !db
          .prepare(
            "SELECT 1 FROM pragma_table_info('qa_evaluations') WHERE name='autofail'",
          )
          .get()
      )
        db.exec(
          "ALTER TABLE qa_evaluations ADD COLUMN autofail INTEGER NOT NULL DEFAULT 0",
        );
      if (
        !db
          .prepare(
            "SELECT 1 FROM pragma_table_info('qa_evaluations') WHERE name='account'",
          )
          .get()
      )
        db.exec(
          "ALTER TABLE qa_evaluations ADD COLUMN account TEXT NOT NULL DEFAULT ''",
        );
      for (const [name, definition] of Object.entries({
        objective: "TEXT",
        went_well: "TEXT",
        could_be_better: "TEXT",
        action_items: "TEXT",
        support: "TEXT",
        expectations: "TEXT",
        topics: "TEXT",
        source:
          "TEXT NOT NULL DEFAULT 'app' CHECK(source IN ('app','outside'))",
        updated_at: "TEXT",
      })) {
        if (
          !db
            .prepare(
              "SELECT 1 FROM pragma_table_info('coachings') WHERE name=?",
            )
            .get(name)
        )
          db.exec(
            "ALTER TABLE coachings ADD COLUMN " + name + " " + definition,
          );
      }
      if (version !== 2) db.pragma("user_version = 2");
    })();
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
