// The WFM follow-up list and its reply templates. Nothing is sent from here;
// the screen only prepares text to copy.
import { Router, type Response } from "express";
import { z } from "zod";
import { code, day, endpoint } from "../api/request.js";
import type { Config } from "../config.js";
import type { Db } from "../db/db.js";
import {
  followupPreferences,
  followupSchema,
  saveFollowup,
} from "../db/followup.js";
import { record, type Change } from "../db/journal.js";
import { agentsOf } from "../db/repo.js";
import { refreshAttendanceRules } from "../rules/index.js";
import { recentCycles } from "./cycle.js";
import { readSettings } from "./settings.js";
import { shortName } from "./templates.js";
import { wfmRequests } from "./wfm.js";

const requested = z
  .string()
  .max(200)
  .regex(
    /^(status:[^:]+|waive:(late|missing|break)(,(late|missing|break))*|shift:([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d)$/,
  );

export function wfmRoutes(db: Db, config: Config, today: () => string) {
  const router = Router();
  const own = (agent: string) =>
    !!db
      .prepare("SELECT 1 FROM agents WHERE code=? AND owner_group='mine'")
      .get(agent);
  const notFound = (res: Response) =>
    void res.status(404).json({ error: "Agent not found" });
  const answerNow = (agent: string, date: string) =>
    (db
      .prepare(
        "SELECT wfm_comment FROM attendance_row_context WHERE code=? AND date=?",
      )
      .pluck()
      .get(agent, date) as string | undefined) ?? "";
  /** What changed on the finished-cycle tab at the last read. */
  const finishedRead = () => {
    const stored = db
      .prepare("SELECT value FROM finished_changes WHERE id=1")
      .pluck()
      .get() as string | undefined;
    const value = stored
      ? (JSON.parse(stored) as {
          at: string;
          rows: { code: string; date: string }[];
        })
      : null;
    const names = new Map(
      agentsOf(db)
        .filter((agent) => agent.ownerGroup === "mine")
        .map((agent) => [agent.code, shortName(agent)]),
    );
    return {
      configured: !!config.sources.attendance.paste?.finishedTab,
      at: value?.at ?? null,
      days: (value?.rows ?? [])
        .filter((row) => names.has(row.code))
        .map((row) => ({ name: names.get(row.code)!, date: row.date })),
    };
  };
  const save = (change: Change) =>
    db.transaction(() => {
      const batch = record(db, [change]);
      refreshAttendanceRules(db, today(), config.sources.attendance.enabled);
      return { batch };
    })();
  const stored = (agent: string, date: string) =>
    db
      .prepare(
        "SELECT requested,asked_on FROM wfm_requests WHERE code=? AND date=?",
      )
      .get(agent, date) as { requested: string; asked_on: string } | undefined;

  router.get(
    "/wfm",
    endpoint({}, (_input, _req, res) =>
      res.json({
        today: today(),
        cycles: recentCycles(
          today(),
          readSettings(db, config.coachingCycleStartDay).cycleStartDay,
          6,
        ),
        rows: wfmRequests(db, config, today()),
        preferences: followupPreferences(db),
        finished: finishedRead(),
      }),
    ),
  );
  router.post(
    "/wfm",
    endpoint(
      { body: z.strictObject({ code, date: day, requested }) },
      ({ body }, _req, res) => {
        if (!own(body.code)) return notFound(res);
        res.json(
          save({
            table: "wfm_requests",
            key: { code: body.code, date: body.date },
            row: {
              code: body.code,
              date: body.date,
              requested: body.requested,
              asked_on: today(),
              prior_answer: answerNow(body.code, body.date),
              closed: "",
            },
            kind: "wfm-sent",
            code: body.code,
            date: body.date,
          }),
        );
      },
    ),
  );
  router.post(
    "/wfm/:code/:date",
    endpoint(
      {
        params: z.strictObject({ code, date: day }),
        body: z.strictObject({
          action: z.enum(["accept", "again", "dismiss"]),
        }),
      },
      ({ params, body }, _req, res) => {
        if (!own(params.code)) return notFound(res);
        const before = stored(params.code, params.date);
        const again = body.action === "again";
        res.json(
          save({
            table: "wfm_requests",
            key: { code: params.code, date: params.date },
            row: {
              code: params.code,
              date: params.date,
              requested: before?.requested ?? "",
              asked_on: again ? today() : (before?.asked_on ?? today()),
              prior_answer: again ? answerNow(params.code, params.date) : "",
              closed: again
                ? ""
                : body.action === "accept"
                  ? "accepted"
                  : "dismissed",
            },
            kind: "wfm-" + body.action,
            code: params.code,
            date: params.date,
          }),
        );
      },
    ),
  );
  router.put(
    "/followup-preferences",
    endpoint({ body: followupSchema.partial() }, ({ body }, _req, res) =>
      res.json(saveFollowup(db, body)),
    ),
  );
  return router;
}
