// Leavers, pauses, coaching exceptions and hand-added agents.
import { Router, type Response } from "express";
import { z } from "zod";
import { code, day, endpoint } from "../api/request.js";
import type { Config } from "../config.js";
import type { Db } from "../db/db.js";
import { record, type Change } from "../db/journal.js";
import {
  checklistItems,
  checklistOf,
  departuresOf,
  excusedIn,
  handAgentsOf,
  leaveTypes,
  pauseOn,
  pausesOf,
} from "../db/people.js";
import { agentsOf } from "../db/repo.js";
import { approveRoster, rosterHoldView } from "../db/rosterHold.js";
import { refreshAttendanceRules } from "../rules/index.js";
import { cycleInfo } from "./cycle.js";
import { readSettings } from "./settings.js";
import { fullDate } from "./templates.js";

const text = z.string().trim().min(1).max(200);

export function peopleRoutes(db: Db, config: Config, today: () => string) {
  const router = Router();
  const own = (agent: string) =>
    !!db
      .prepare("SELECT 1 FROM agents WHERE code=? AND owner_group='mine'")
      .get(agent);
  const notFound = (res: Response, what: string) =>
    void res.status(404).json({ error: what + " not found" });
  const cycle = () =>
    cycleInfo(
      today(),
      today(),
      readSettings(db, config.coachingCycleStartDay).cycleStartDay,
    ).from;
  /** Records the change and re-runs the rules in one step. */
  const save = (changes: Change[]) =>
    db.transaction(() => {
      const batch = record(db, changes);
      refreshAttendanceRules(db, today(), config.sources.attendance.enabled);
      return { batch };
    })();

  /** Who vanished from the roster tab, while that update waits for an answer. */
  router.get(
    "/roster-hold",
    endpoint({}, (_input, _req, res) => res.json(rosterHoldView(db))),
  );
  router.post(
    "/roster-hold/approve",
    endpoint(
      { body: z.strictObject({ codes: z.array(code).min(1).max(1000) }) },
      ({ body }, _req, res) => {
        if (!approveRoster(db, body.codes))
          return void res
            .status(409)
            .json({ error: "The roster changed. Refresh and look again." });
        res.sendStatus(204);
      },
    ),
  );
  router.get(
    "/departures",
    endpoint({}, (_input, _req, res) =>
      res.json(
        db
          .prepare(
            "SELECT d.code,a.first_name AS name,d.last_working_day AS lastWorkingDay,d.kind FROM owner_departures d JOIN agents a ON a.code=d.code WHERE a.owner_group='mine' ORDER BY d.last_working_day DESC",
          )
          .all(),
      ),
    ),
  );
  router.put(
    "/departures/:code",
    endpoint(
      {
        params: z.strictObject({ code }),
        body: z.strictObject({
          lastWorkingDay: day,
          kind: z.enum(leaveTypes),
          note: z.string().trim().max(10000).default(""),
        }),
      },
      ({ params, body }, _req, res) => {
        if (!own(params.code)) return notFound(res, "Agent");
        const about = {
          kind: "left",
          code: params.code,
          date: body.lastWorkingDay,
          reason: body.kind,
        };
        res.json(
          save([
            {
              ...about,
              table: "owner_departures",
              key: { code: params.code },
              row: {
                code: params.code,
                last_working_day: body.lastWorkingDay,
                kind: body.kind,
              },
            },
            {
              ...about,
              table: "departure_details",
              key: { code: params.code },
              row: body.note ? { code: params.code, note: body.note } : null,
            },
          ]),
        );
      },
    ),
  );
  router.delete(
    "/departures/:code",
    endpoint({ params: z.strictObject({ code }) }, ({ params }, _req, res) => {
      if (!own(params.code)) return notFound(res, "Agent");
      const about = { kind: "brought-back", code: params.code };
      res.json(
        save([
          {
            ...about,
            table: "owner_departures",
            key: { code: params.code },
            row: null,
          },
          {
            ...about,
            table: "departure_details",
            key: { code: params.code },
            row: null,
          },
        ]),
      );
    }),
  );
  router.post(
    "/departures/:code/still-here",
    endpoint(
      {
        params: z.strictObject({ code }),
        body: z.strictObject({ since: day }),
      },
      ({ params, body }, _req, res) => {
        if (!own(params.code)) return notFound(res, "Agent");
        const id = `leaver|${params.code}|${body.since}`;
        res.json(
          save([
            {
              table: "item_actions",
              key: { id },
              row: {
                id,
                kind: "keep",
                facts: "[]",
                until: "",
                reason: "Still here",
                created_at: new Date().toISOString(),
              },
              kind: "not-left",
              code: params.code,
              date: body.since,
            },
          ]),
        );
      },
    ),
  );
  router.put(
    "/departures/:code/checks",
    endpoint(
      {
        params: z.strictObject({ code }),
        body: z.strictObject({
          item: text,
          state: z.enum(["open", "done", "skipped"]),
        }),
      },
      ({ params, body }, _req, res) => {
        if (!own(params.code)) return notFound(res, "Agent");
        const key = { code: params.code, item: body.item };
        res.json(
          save([
            {
              table: "departure_checks",
              key,
              row: body.state === "open" ? null : { ...key, state: body.state },
              kind: "checklist",
              code: params.code,
              reason: `${body.item}: ${body.state}`,
            },
          ]),
        );
      },
    ),
  );
  router.get(
    "/leaver-checklist",
    endpoint({}, (_input, _req, res) => res.json(checklistItems(db))),
  );
  router.put(
    "/leaver-checklist",
    endpoint(
      { body: z.strictObject({ items: z.array(text).min(1).max(30) }) },
      ({ body }, _req, res) => {
        db.prepare(
          "INSERT INTO review_lists(key,value) VALUES ('leaverChecklist',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        ).run(JSON.stringify([...new Set(body.items)]));
        res.json(checklistItems(db));
      },
    ),
  );

  router.get(
    "/people/:code",
    endpoint({ params: z.strictObject({ code }) }, ({ params }, _req, res) => {
      const raw = agentsOf(db, null).find(
        (row) => row.code === params.code && row.ownerGroup === "mine",
      );
      if (!raw) return notFound(res, "Agent");
      const departure = departuresOf(db).get(params.code) ?? null;
      const added = handAgentsOf(db).get(params.code);
      const pauses = pausesOf(db).filter((row) => row.code === params.code);
      res.json({
        code: params.code,
        today: today(),
        departure,
        stillListed: !!departure && raw.active && added?.merged !== 0,
        checklist: departure ? checklistOf(db, params.code) : [],
        pauses,
        pause: pauseOn(pauses, params.code, today()),
        excused: excusedIn(db, cycle()).get(params.code) ?? null,
        handAdded: added?.merged === 0,
        email: departure && {
          headers: [
            "Code",
            "Name",
            "Account",
            "Line Manager",
            "Position",
            "Last working day",
            "Request type",
          ],
          rows: [
            [
              params.code,
              raw.fullName || raw.firstName,
              raw.account ?? "",
              raw.tl ?? "",
              raw.title ?? "",
              fullDate(departure.date),
              departure.type,
            ],
          ],
        },
      });
    }),
  );
  router.put(
    "/pauses/:code",
    endpoint(
      {
        params: z.strictObject({ code }),
        body: z
          .strictObject({ from: day, to: day.optional(), reason: text })
          .refine((body) => !body.to || body.to >= body.from, {
            message: "The pause ends before it starts",
          }),
      },
      ({ params, body }, _req, res) => {
        if (!own(params.code)) return notFound(res, "Agent");
        res.json(
          save([
            {
              table: "agent_pauses",
              key: { code: params.code, from_date: body.from },
              row: {
                code: params.code,
                from_date: body.from,
                to_date: body.to ?? "",
                reason: body.reason,
              },
              kind: "paused",
              code: params.code,
              date: body.from,
              reason: body.reason,
            },
          ]),
        );
      },
    ),
  );
  router.delete(
    "/pauses/:code/:from",
    endpoint(
      { params: z.strictObject({ code, from: day }) },
      ({ params }, _req, res) => {
        if (!own(params.code)) return notFound(res, "Agent");
        res.json(
          save([
            {
              table: "agent_pauses",
              key: { code: params.code, from_date: params.from },
              row: null,
              kind: "resumed",
              code: params.code,
              date: params.from,
            },
          ]),
        );
      },
    ),
  );
  /** Excuses one agent from the coaching target for the current cycle. */
  router.put(
    "/excused/:code",
    endpoint(
      {
        params: z.strictObject({ code }),
        body: z.strictObject({ reason: z.string().trim().max(200) }),
      },
      ({ params, body }, _req, res) => {
        if (!own(params.code)) return notFound(res, "Agent");
        const key = { code: params.code, cycle_from: cycle() };
        res.json(
          save([
            {
              table: "coaching_excused",
              key,
              row: body.reason ? { ...key, reason: body.reason } : null,
              kind: "excused",
              code: params.code,
              reason: body.reason || "Target restored",
            },
          ]),
        );
      },
    ),
  );
  router.post(
    "/agents",
    endpoint(
      {
        body: z.strictObject({
          code,
          name: text,
          account: z.string().trim().max(200).default(""),
          line: z.string().trim().max(200).default(""),
          hireDate: day.optional(),
        }),
      },
      ({ body }, _req, res) => {
        if (db.prepare("SELECT 1 FROM agents WHERE code=?").get(body.code))
          return void res
            .status(400)
            .json({ error: "That code is already on the roster." });
        const firstName = body.name.split(/\s+/)[0];
        const hireDate = body.hireDate ?? "";
        // The team lead is whoever leads most of the team.
        const tl =
          (db
            .prepare(
              "SELECT tl FROM agents WHERE owner_group='mine' AND tl<>'' GROUP BY tl ORDER BY COUNT(*) DESC,tl LIMIT 1",
            )
            .pluck()
            .get() as string | undefined) ?? "";
        const stamp = new Date().toISOString();
        const about = { kind: "agent-added", code: body.code };
        res.json(
          save([
            {
              ...about,
              table: "owner_agents",
              key: { code: body.code },
              row: {
                code: body.code,
                first_name: firstName,
                full_name: body.name,
                account: body.account,
                line: body.line,
                hire_date: hireDate,
                merged: 0,
              },
            },
            {
              ...about,
              table: "agents",
              key: { code: body.code },
              row: {
                code: body.code,
                first_name: firstName,
                full_name: body.name,
                account: body.account,
                account2: "",
                dtl: "",
                tl,
                stl: "",
                title: "",
                hire_date: hireDate || null,
                last_working_day: null,
                owner_group: "mine",
                active: 1,
                first_seen: stamp,
                last_seen: stamp,
              },
            },
          ]),
        );
      },
    ),
  );
  return router;
}
