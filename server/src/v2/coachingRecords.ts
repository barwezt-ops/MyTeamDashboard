// Owner records only; no sync job writes to this table.
import type { Db } from "../db/db.js";
import type { CoachingInput } from "./settings.js";

export function coachingColumns(body: CoachingInput) {
  const template =
    body.couldBeBetter !== undefined && body.couldBeBetter !== null;
  return {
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
    objective: body.objective ?? null,
    went_well: body.wentWell ?? null,
    could_be_better: body.couldBeBetter ?? null,
    action_items: body.actionItems ? JSON.stringify(body.actionItems) : null,
    support: body.support ?? null,
    expectations: body.expectations ?? null,
    topics: body.topics ? JSON.stringify(body.topics) : null,
    source: body.source,
  };
}
export function saveCoaching(db: Db, body: CoachingInput, id?: number) {
  return db.transaction(() => {
    const values = coachingColumns(body);
    const stamp = new Date().toISOString();
    let saved = id;
    if (id) {
      const { source: _source, ...updated } = values;
      void _source;
      db.prepare(
        "UPDATE coachings SET " +
          Object.keys(updated)
            .map((k) => k + "=@" + k)
            .join(",") +
          ",updated_at=@updated_at WHERE id=@id",
      ).run({ ...updated, updated_at: stamp, id });
    } else {
      const row = { ...values, created_at: stamp };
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
    const follow = db
      .prepare("SELECT id FROM coaching_followups WHERE coaching_id=?")
      .get(saved!) as { id: number } | undefined;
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

/** App records are edit-only; outside rows may be undone with their follow-ups. */
export function undoOutsideCoaching(db: Db, id: number) {
  return db.transaction(() => {
    const row = db
      .prepare("SELECT source FROM coachings WHERE id=?")
      .get(id) as { source: string } | undefined;
    if (row?.source !== "outside") return false;
    db.prepare("DELETE FROM coaching_followups WHERE coaching_id=?").run(id);
    db.prepare("DELETE FROM coachings WHERE id=?").run(id);
    return true;
  })();
}
