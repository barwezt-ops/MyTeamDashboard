// The schedule editor. Everything here is the owner's own plan on this PC; no
// sheet is written to.
import { rosterLine } from "../parse/master.js";
import { Router } from "express";
import { z } from "zod";
import { code, day, endpoint } from "../api/request.js";
import type { Config } from "../config.js";
import type { Db } from "../db/db.js";
import { record, type Change } from "../db/journal.js";
import { patternsOf, readBlock, type readCell } from "../db/plan.js";
import { agentsOf, scheduleOf } from "../db/repo.js";
import { statusLabels } from "../db/statusLabels.js";
import { plusDays } from "../parse/normalize.js";
import { refreshAttendanceRules } from "../rules/index.js";
import { datesBetween } from "./cycle.js";
import { noLine, planState, working } from "./queues.js";
import { plannedDay, type LineHistory } from "./sources.js";
import { shortName } from "./templates.js";

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const shift = z.strictObject({ start: clock, end: clock }).nullable();
const week = z.array(shift).length(7);

type Cell = NonNullable<ReturnType<typeof readCell>>;

export function scheduleRoutes(db: Db, config: Config, today: () => string) {
  const router = Router();
  const team = () =>
    agentsOf(db).filter((agent) => agent.ownerGroup === "mine" && agent.active);
  const names = () =>
    new Map(team().map((agent) => [agent.code, shortName(agent)]));
  const save = (changes: Change[]) =>
    db.transaction(() => {
      const batch = record(db, changes);
      refreshAttendanceRules(db, today(), config.sources.attendance.enabled);
      return { batch, count: changes.length };
    })();
  const change = (agent: string, date: string, cell: Cell | null): Change => ({
    table: "schedule_changes",
    key: { code: agent, date },
    row: cell && {
      code: agent,
      date,
      raw: cell.raw,
      status: cell.status,
      shift_start: cell.start,
      shift_end: cell.end,
    },
    kind: "schedule",
    code: agent,
    date,
    reason: cell
      ? cell.start
        ? `${cell.start} to ${cell.end || "?"}`
        : cell.raw
      : "Change removed",
  });
  const planned = (agent: string, date: string) =>
    plannedDay(
      agent,
      date,
      scheduleOf(db, { from: date, to: date }, agent),
      db
        .prepare("SELECT * FROM line_history WHERE code=? ORDER BY id")
        .all(agent) as LineHistory[],
      config,
    );
  const off: Cell = { raw: "OFF", status: "Off Day", start: "", end: "" };
  const refuse = (res: import("express").Response, error: string) =>
    void res.status(400).json({ error });
  const known = (codes: string[]) => {
    const mine = names();
    return codes.every((item) => mine.has(item));
  };

  router.get(
    "/schedule",
    endpoint({}, (_input, _req, res) => {
      const mine = names();
      res.json({
        today: today(),
        agents: [...mine]
          .map(([agent, name]) => ({ code: agent, name }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        patterns: patternsOf(db)
          .filter((row) => mine.has(row.code))
          .map((row) => ({ ...row, name: mine.get(row.code)! })),
        changes: (
          db
            .prepare(
              "SELECT code,date,raw,shift_start AS start,shift_end AS end FROM schedule_changes WHERE date>=? ORDER BY date,code",
            )
            .all(plusDays(today(), -30)) as {
            code: string;
            date: string;
            raw: string;
            start: string;
            end: string;
          }[]
        )
          .filter((row) => mine.has(row.code))
          .map((row) => ({ ...row, name: mine.get(row.code)! })),
      });
    }),
  );
  /** The plan for two weeks, one row per agent, from the shared schedule. */
  router.get(
    "/schedule/days",
    endpoint(
      { query: z.strictObject({ from: day.optional() }) },
      ({ query }, _req, res) => {
        const from = query.from ?? today();
        const dates = datesBetween(from, plusDays(from, 13));
        const dated = scheduleOf(db, { from, to: dates.at(-1)! });
        const history = db
          .prepare("SELECT * FROM line_history ORDER BY id")
          .all() as LineHistory[];
        const rows = team().map((agent) => {
          const own = dated.filter((row) => row.code === agent.code);
          const lines = history.filter((row) => row.code === agent.code);
          return {
            code: agent.code,
            name: shortName(agent),
            line: rosterLine(config, agent) || lines.at(-1)?.line || noLine,
            days: dates.map((date) => {
              const row = plannedDay(agent.code, date, own, lines, config);
              return {
                date,
                state: planState(row?.status),
                start: row?.shiftStart || "",
                end: row?.shiftEnd || "",
                wfh: row?.raw === "WFH",
                source: row?.source ?? null,
              };
            }),
          };
        });
        res.json({
          today: today(),
          dates,
          rows: rows.sort(
            (a, b) =>
              Number(a.line === noLine) - Number(b.line === noLine) ||
              a.line.localeCompare(b.line) ||
              a.name.localeCompare(b.name),
          ),
          working: dates.map(
            (_, i) => rows.filter((row) => working(row.days[i].state)).length,
          ),
        });
      },
    ),
  );
  router.put(
    "/schedule/patterns",
    endpoint(
      {
        body: z.strictObject({
          codes: z.array(code).min(1).max(100),
          start: day,
          a: week,
          b: week.optional(),
          aWeeks: z.number().int().min(1).max(12).default(1),
          bWeeks: z.number().int().min(1).max(12).default(1),
        }),
      },
      ({ body }, _req, res) => {
        if (!known(body.codes))
          return refuse(res, "That agent is not in your team.");
        const { codes, start, ...pattern } = body;
        res.json(
          save(
            codes.map((agent) => ({
              table: "schedule_patterns",
              key: { code: agent, start_date: start },
              row: {
                code: agent,
                start_date: start,
                pattern: JSON.stringify(pattern),
              },
              kind: "pattern",
              code: agent,
              date: start,
            })),
          ),
        );
      },
    ),
  );
  router.delete(
    "/schedule/patterns/:code/:start",
    endpoint(
      { params: z.strictObject({ code, start: day }) },
      ({ params }, _req, res) => {
        res.json(
          save([
            {
              table: "schedule_patterns",
              key: { code: params.code, start_date: params.start },
              row: null,
              kind: "pattern",
              code: params.code,
              date: params.start,
              reason: "Pattern removed",
            },
          ]),
        );
      },
    ),
  );
  router.put(
    "/schedule/changes",
    endpoint(
      {
        body: z
          .strictObject({
            code,
            date: day,
            kind: z.enum(["shift", "off", "wfh"]),
            start: clock.optional(),
            end: clock.optional(),
          })
          .refine((body) => !body.start === !body.end, {
            message: "Give both the shift start and end",
          })
          .refine((body) => body.kind !== "shift" || !!body.start, {
            message: "Give the shift start and end",
          }),
      },
      ({ body }, _req, res) => {
        if (!known([body.code]))
          return refuse(res, "That agent is not in your team.");
        const cell: Cell =
          body.kind === "off"
            ? off
            : {
                raw: body.kind === "wfh" ? "WFH" : body.start!,
                status: "Scheduled",
                start: body.start ?? "",
                end: body.end ?? "",
              };
        res.json(save([change(body.code, body.date, cell)]));
      },
    ),
  );
  router.delete(
    "/schedule/changes/:code/:date",
    endpoint(
      { params: z.strictObject({ code, date: day }) },
      ({ params }, _req, res) =>
        res.json(save([change(params.code, params.date, null)])),
    ),
  );
  /** Two agents trade days off: each works the other date at their own shift. */
  router.post(
    "/schedule/swap",
    endpoint(
      {
        body: z
          .strictObject({ a: code, dateA: day, b: code, dateB: day })
          .refine((body) => body.a !== body.b && body.dateA !== body.dateB, {
            message: "Choose two agents and two different days",
          }),
      },
      ({ body }, _req, res) => {
        if (!known([body.a, body.b]))
          return refuse(res, "That agent is not in your team.");
        const usual = (agent: string, date: string): Cell | null => {
          const row = planned(agent, date);
          return row?.shiftStart
            ? {
                raw: row.shiftStart,
                status: "Scheduled",
                start: row.shiftStart,
                end: row.shiftEnd ?? "",
              }
            : null;
        };
        // Each keeps their own hours, taken from the day they give up.
        const a = usual(body.a, body.dateB);
        const b = usual(body.b, body.dateA);
        if (!a || !b)
          return refuse(
            res,
            "Each agent needs a shift on the day they are swapping away. Check both dates.",
          );
        res.json(
          save([
            change(body.a, body.dateA, a),
            change(body.a, body.dateB, off),
            change(body.b, body.dateB, b),
            change(body.b, body.dateA, off),
          ]),
        );
      },
    ),
  );
  router.post(
    "/schedule/paste",
    endpoint(
      {
        body: z.strictObject({
          text: z.string().max(200000),
          from: day,
          preview: z.boolean(),
        }),
      },
      ({ body }, _req, res) => {
        const mine = names();
        const { cells, problems } = readBlock(
          body.text,
          body.from,
          new Set(mine.keys()),
          statusLabels(db, config.statusMap),
        );
        if (body.preview)
          return void res.json({
            problems,
            rows: cells.map((cell) => ({
              code: cell.code,
              name: mine.get(cell.code)!,
              date: cell.date,
              text: cell.text,
              read: cell.value
                ? cell.value.start
                  ? `${cell.value.start}${cell.value.end ? " to " + cell.value.end : ""}`
                  : cell.value.raw
                : null,
            })),
          });
        const good = cells.flatMap((cell) =>
          cell.value ? [change(cell.code, cell.date, cell.value)] : [],
        );
        if (!good.length) return refuse(res, "Nothing could be read to save.");
        res.json(save(good));
      },
    ),
  );
  return router;
}
