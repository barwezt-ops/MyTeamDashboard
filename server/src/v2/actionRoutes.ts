import { Router, type Response } from "express";
import { z } from "zod";
import { code, day, endpoint } from "../api/request.js";
import type { Config } from "../config.js";
import type { Db } from "../db/db.js";
import { ChangedSince, undo } from "../db/journal.js";
import { refreshAttendanceRules } from "../rules/index.js";
import {
  activity,
  applyAction,
  clearBefore,
  editDays,
  parts,
  reasonChips,
  Refused,
  resolveUnread,
  saveReasonChips,
  unreadComments,
} from "./actions.js";

const text = z.string().trim().max(200);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export function actionRoutes(db: Db, config: Config, today: () => string) {
  const router = Router();
  const own = (agent: string) =>
    !!db
      .prepare("SELECT 1 FROM agents WHERE code=? AND owner_group='mine'")
      .get(agent);
  const team = (codes: string[]) => {
    if (!codes.every(own)) throw new Refused("That agent is not in your team.");
  };
  const refresh = () =>
    refreshAttendanceRules(db, today(), config.sources.attendance.enabled);
  /** Runs a change in one transaction and reports a refusal plainly. */
  const change = <T>(res: Response, run: () => T) => {
    try {
      res.json(db.transaction(run)());
    } catch (error) {
      if (error instanceof Refused || error instanceof ChangedSince)
        return void res
          .status(error instanceof Refused ? 400 : 409)
          .json({ error: error.message });
      throw error;
    }
  };

  router.post(
    "/actions",
    endpoint(
      {
        body: z
          .strictObject({
            action: z.enum(["clear", "hide", "remind", "keep", "reopen"]),
            targets: z
              .array(
                z.strictObject({
                  type: z.enum(["flag", "discrepancy", "day"]),
                  id: text.optional(),
                  code,
                  dates: z.array(day).max(62).optional(),
                  token: text.optional(),
                }),
              )
              .min(1)
              .max(500),
            parts: z.array(z.enum(parts)).max(4).optional(),
            reason: text.default(""),
            note: z.string().trim().max(10000).optional(),
            until: day.optional(),
          })
          .refine((body) => body.action !== "remind" || !!body.until, {
            message: "Choose when to be reminded",
          }),
      },
      ({ body }, _req, res) =>
        change(res, () => {
          team(body.targets.map((target) => target.code));
          const result = applyAction(db, config, today(), body);
          refresh();
          return result;
        }),
    ),
  );
  router.post(
    "/days",
    endpoint(
      {
        body: z
          .strictObject({
            codes: z.array(code).min(1).max(100),
            from: day,
            to: day,
            label: text.optional(),
            half: text.optional(),
            waive: z.array(z.enum(parts)).max(4).default([]),
            shiftStart: clock.optional(),
            shiftEnd: clock.optional(),
            reason: text.default(""),
            note: z.string().trim().max(10000).default(""),
            preview: z.boolean().default(false),
          })
          .refine((body) => !body.shiftStart === !body.shiftEnd, {
            message: "Give both the shift start and end",
          }),
      },
      ({ body }, _req, res) => {
        const { preview, ...edit } = body;
        change(res, () => {
          team(edit.codes);
          const result = editDays(db, config, edit, preview);
          if (!preview) refresh();
          return result;
        });
      },
    ),
  );
  router.post(
    "/activity/undo",
    endpoint(
      { body: z.strictObject({ batch: z.uuid() }) },
      ({ body }, _req, res) =>
        change(res, () => {
          const count = undo(db, body.batch);
          if (!count) throw new Refused("Already undone.");
          refresh();
          return { count };
        }),
    ),
  );
  router.get(
    "/activity",
    endpoint(
      {
        query: z.strictObject({ code: code.optional(), kind: text.optional() }),
      },
      ({ query }, _req, res) => res.json(activity(db, query)),
    ),
  );
  router.get(
    "/unread",
    endpoint({}, (_input, _req, res) => res.json(unreadComments(db, config))),
  );
  router.post(
    "/unread",
    endpoint(
      {
        body: z.strictObject({
          code,
          date: day,
          label: text.optional(),
          waive: z.enum(parts).optional(),
          ignore: z.boolean().optional(),
        }),
      },
      ({ body }, _req, res) =>
        change(res, () => {
          team([body.code]);
          const batch = resolveUnread(db, config, body);
          refresh();
          return { batch };
        }),
    ),
  );
  router.post(
    "/clear-before",
    endpoint(
      { body: z.strictObject({ date: day, preview: z.boolean() }) },
      ({ body }, _req, res) =>
        change(res, () => clearBefore(db, today(), body.date, body.preview)),
    ),
  );
  router.get(
    "/reasons",
    endpoint({}, (_input, _req, res) => res.json(reasonChips(db))),
  );
  router.put(
    "/reasons",
    endpoint(
      {
        body: z.strictObject({
          reasons: z.array(text.min(1)).min(1).max(30),
        }),
      },
      ({ body }, _req, res) => {
        saveReasonChips(db, [...new Set(body.reasons)]);
        res.json(reasonChips(db));
      },
    ),
  );
  return router;
}
