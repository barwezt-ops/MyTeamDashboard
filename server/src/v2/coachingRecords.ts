// Owner records only; no sync job writes to this table.
import type { Db } from "../db/db.js";
import type { CoachingInput } from "./settings.js";

export function coachingColumns(body: CoachingInput) {
  const template =
    body.couldBeBetter !== undefined && body.couldBeBetter !== null;
  return {
    coaching: {
      code: body.code,
      date: body.date,
      type: body.type,
      reasons: JSON.stringify(body.reasons),
      evidence: JSON.stringify(body.evidence),
      what_happened: template
        ? body.couldBeBetter ||
          (body.source === "outside" ? "Logged outside the app" : "")
        : body.whatHappened,
      what_was_said: template
        ? (body.wentWell || "") +
          (body.support ? " \u00b7 Support: " + body.support : "")
        : body.whatWasSaid,
      next_step: template
        ? body.actionItems?.join("; ") || "\u2014"
        : body.nextStep,
      acknowledged: Number(body.acknowledged),
      measure: body.measure,
      target: body.target,
    },
    details: {
      objective: body.objective ?? null,
      went_well: body.wentWell ?? null,
      could_be_better: body.couldBeBetter ?? null,
      action_items: body.actionItems ? JSON.stringify(body.actionItems) : null,
      support: body.support ?? null,
      expectations: body.expectations ?? null,
      topics: body.topics ? JSON.stringify(body.topics) : null,
      source: body.source,
    },
  };
}
export class CoachingOutcomeError extends Error {}

export function saveCoaching(db: Db, body: CoachingInput, id?: number) {
  return db.transaction(() => {
    const follow = id
      ? (db
          .prepare(
            "SELECT id,date,state FROM coaching_followups WHERE coaching_id=?",
          )
          .get(id) as { id: number; date: string; state: string } | undefined)
      : undefined;
    if (follow && follow.state !== "open" && follow.date !== body.followUpDate)
      throw new CoachingOutcomeError("This follow-up already has an outcome");
    const { coaching, details } = coachingColumns(body);
    const stamp = new Date().toISOString();
    let saved = id;
    if (id) {
      db.prepare(
        "UPDATE coachings SET " +
          Object.keys(coaching)
            .map((k) => k + "=@" + k)
            .join(",") +
          " WHERE id=@id",
      ).run({ ...coaching, id });
    } else {
      const row = { ...coaching, created_at: stamp };
      saved = Number(
        db
          .prepare(
            "INSERT INTO coachings (" +
              Object.keys(row).join(",") +
              ") VALUES (" +
              Object.keys(row)
                .map((k) => "@" + k)
                .join(",") +
              ")",
          )
          .run(row).lastInsertRowid,
      );
    }
    // A legacy row has no details and is always app-entered, even when edited.
    const existing = id
      ? (db
          .prepare("SELECT source FROM coaching_details WHERE coaching_id=?")
          .get(id) as { source: string } | undefined)
      : undefined;
    const row = {
      ...details,
      source: id ? (existing?.source ?? "app") : details.source,
      coaching_id: saved!,
      updated_at: id ? stamp : null,
    };
    const columns = Object.keys(row);
    db.prepare(
      "INSERT INTO coaching_details (" +
        columns.join(",") +
        ") VALUES (" +
        columns.map((k) => "@" + k).join(",") +
        ") ON CONFLICT(coaching_id) DO UPDATE SET " +
        columns
          .filter((k) => k !== "coaching_id")
          .map((k) => k + "=excluded." + k)
          .join(","),
    ).run(row);
    if (!body.followUpDate)
      db.prepare("DELETE FROM coaching_followups WHERE coaching_id=?").run(
        saved!,
      );
    else if (follow)
      db.prepare("UPDATE coaching_followups SET code=?,date=? WHERE id=?").run(
        body.code,
        body.followUpDate,
        follow.id,
      );
    else
      db.prepare(
        "INSERT INTO coaching_followups(coaching_id,code,date) VALUES (?,?,?)",
      ).run(saved!, body.code, body.followUpDate);
    return saved!;
  })();
}

/** App records are edit-only; outside rows may be undone with their details and follow-ups. */
export function undoOutsideCoaching(db: Db, id: number) {
  return db.transaction(() => {
    const row = db
      .prepare("SELECT source FROM coaching_details WHERE coaching_id=?")
      .get(id) as { source: string } | undefined;
    if (row?.source !== "outside") return false;
    db.prepare("DELETE FROM coaching_details WHERE coaching_id=?").run(id);
    db.prepare("DELETE FROM coaching_followups WHERE coaching_id=?").run(id);
    db.prepare("DELETE FROM coachings WHERE id=?").run(id);
    return true;
  })();
}
