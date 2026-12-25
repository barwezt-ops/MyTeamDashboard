import { readSettings } from "../v2/settings.js";
import { v2Routes } from "../v2/routes.js";
import { stillCurrent } from "../v2/actions.js";
import { Router } from "express";
import { z } from "zod";
import type { Db } from "../db/db.js";
import {
  agentsOf,
  attendanceOf,
  discrepanciesOf,
  eventsOf,
  lastRun,
  lastSuccess,
  lastWarnings,
  notesOf,
  recentRuns,
  scheduleOf,
} from "../db/repo.js";
import type { Config, SourceKey } from "../config.js";
import type { SyncService } from "../sync/service.js";
import { shortName } from "../v2/templates.js";
import {
  mtdMismatchWarning,
  type Agent,
  type AgentProfile,
  type DiscrepancyRow,
  type Scope,
  type SyncStatus,
  type TodayData,
} from "./dto.js";
import {
  plusDays,
  weekday,
  weekdays,
  coachingCycle,
} from "../parse/normalize.js";
import {
  mtdForCycle,
  mtdMessageForCycle,
  pasteDiagnostics,
} from "../sync/attendancePaste.js";
import { syncSummary } from "../db/comfort.js";
import { pasteAdvice, readLine } from "../v2/comfort.js";
import { attendanceGaps } from "../v2/gaps.js";
import { excluded } from "../parse/status.js";
import { exportDiscrepancies } from "./export.js";
import { trendRange } from "./trendRange.js";
import { calculateTrends } from "./trends.js";

import {
  code,
  day,
  discrepancyId,
  endpoint,
  noteId,
  scopeQuery,
  scopes,
} from "./request.js";

const state = z.enum(["open", "ack", "resolved"]);
const rules = z.enum(["D1", "D2", "D3", "D4", "D5", "D6", "D7"]);
const filters = z.strictObject({
  scope: scopes.optional(),
  state: z.union([state, z.literal("all"), z.literal("explained")]).optional(),
  rule: rules.optional(),
  from: day.optional(),
  to: day.optional(),
  code: code.optional(),
  q: z.string().trim().optional(),
  /** Leaves out finished cycles and people who left. */
  current: z.literal("1").optional(),
  ids: z
    .string()
    .transform((value) => value.split(","))
    .pipe(z.array(discrepancyId))
    .optional(),
});
const codeParams = z.strictObject({ code });
const rangeQuery = scopeQuery.extend({
  from: day.optional(),
  to: day.optional(),
});
const bulkPatch = z.strictObject({
  ids: z.array(discrepancyId).max(500),
  state,
});
const discrepancyPatch = z
  .object({
    state: state.optional(),
    tlComment: z.string().max(10_000).optional(),
  })
  .strict();
const noteValues = z
  .object({
    date: day,
    whatHappened: z.string().min(1).max(10_000),
    whatWasSaid: z.string().max(10_000),
    nextStep: z.string().max(10_000),
    followUpDate: day.nullable(),
    done: z.boolean(),
  })
  .strict();
const isInScope = (agent: Agent, scope: Scope) =>
  scope !== "mine" || agent.ownerGroup === "mine";
function summary(agent: Agent) {
  const { fullName, ...rest } = agent;
  void fullName;
  return rest;
}
export function createRoutes(db: Db, config: Config, sync: SyncService) {
  const router = Router();
  router.use("/v2", v2Routes(db, config, sync.today, sync.now));
  const findAgent = (code: string) =>
    agentsOf(db).find((agent) => agent.code === code);
  function filtered(query: z.output<typeof filters>) {
    const where: string[] = [];
    const values: string[] = [];
    if ((query.scope ?? config.me.defaultScope) === "mine")
      where.push("a.owner_group='mine'");
    for (const [column, value] of [
      [
        "d.state",
        query.state === "all" || query.state === "explained"
          ? undefined
          : query.state,
      ],
      ["d.rule_id", query.rule],
      ["d.code", query.code],
    ]) {
      if (value) {
        where.push(column + "=?");
        values.push(value);
      }
    }
    if (query.from) {
      where.push("d.date>=?");
      values.push(query.from);
    }
    if (query.to) {
      where.push("d.date<=?");
      values.push(query.to);
    }
    const rows = discrepanciesOf(
      db,
      where.join(" AND ") || "1=1",
      values,
      sync.today(),
    );
    const ids = query.ids ? new Set(query.ids) : null;
    const listed = query.current
      ? stillCurrent(db, config, sync.today())
      : () => true;
    const q = query.q?.toLowerCase();
    return rows.filter(
      (row) =>
        (query.state === "explained"
          ? !!row.explanation
          : query.state === "open"
            ? !row.explanation
            : true) &&
        (!ids || ids.has(row.id)) &&
        listed(row) &&
        (!q || (row.firstName + " " + row.code).toLowerCase().includes(q)),
    );
  }
  router.get(
    "/me",
    endpoint({}, (_input, _req, res) =>
      res.json({
        ...config.me,
        coachingCycleStartDay: readSettings(db, config.coachingCycleStartDay)
          .cycleStartDay,
      }),
    ),
  );
  router.get(
    "/today",
    endpoint(
      { query: scopeQuery.extend({ date: day.optional() }) },
      ({ query }, _req, res) => {
        const date = query.date ?? sync.today();
        const scope = query.scope ?? config.me.defaultScope;
        const allAgents = agentsOf(db);
        const agentByCode = new Map(
          allAgents.map((agent) => [agent.code, agent]),
        );
        const agents = allAgents.filter(
          (agent) =>
            isInScope(agent, scope) &&
            (agent.active ||
              (!!agent.lastWorkingDay && agent.lastWorkingDay > date)),
        );
        const codeSet = new Set(agents.map((agent) => agent.code));
        const range = { from: date, to: date };
        const schedule = new Map(
          scheduleOf(db, range).map((row) => [row.code, row]),
        );
        const attendanceEnabled = config.sources.attendance.enabled;
        const attendance = new Map(
          (attendanceEnabled ? attendanceOf(db, range) : []).map((row) => [
            row.code,
            row,
          ]),
        );
        const counts: TodayData["counts"] = {
          scheduled: 0,
          present: 0,
          off: 0,
          leave: 0,
          unplanned: 0,
          excluded: 0,
          unknown: 0,
          notOnSchedule: 0,
        };
        const coverage = new Map<string, number>();
        const rows = agents.map((agent) => {
          const plan = schedule.get(agent.code) ?? null;
          const actual = attendance.get(agent.code) ?? null;
          const isExcluded = excluded(plan?.status) || excluded(actual?.status);
          if (!isExcluded && actual?.status === "Present") counts.present++;
          if (!plan) counts.notOnSchedule++;
          else if (isExcluded) counts.excluded++;
          else {
            switch (plan.status) {
              case "Scheduled":
                counts.scheduled++;
                if (plan.shiftStart)
                  coverage.set(
                    plan.shiftStart,
                    (coverage.get(plan.shiftStart) ?? 0) + 1,
                  );
                break;
              case "Off Day":
                counts.off++;
                break;
              case "PTO":
              case "UPL":
                counts.leave++;
                break;
              case "Sick":
              case "Casual":
              case "Absent":
                counts.unplanned++;
                break;
              default:
                counts.unknown++;
            }
          }
          return { agent: summary(agent), schedule: plan, attendance: actual };
        });
        const discrepancies = discrepanciesOf(
          db,
          "d.state='open' AND (d.date=? OR (d.rule_id='D5' AND d.date<=?))",
          [date, date],
        ).filter((row) => {
          const agent = agentByCode.get(row.code);
          return (
            codeSet.has(row.code) ||
            (row.ruleId === "D5" && !!agent && isInScope(agent, scope))
          );
        });
        const response: TodayData = {
          date,
          attendanceEnabled,
          counts,
          agents: rows,
          coverage: [...coverage]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([shiftStart, count]) => ({ shiftStart, count })),
          openActions: discrepancies.filter((row) => row.severity === "action"),
          confirmReturn: discrepancies.filter((row) => row.ruleId === "D7"),
          followUpsDue: notesOf(db, "follow_up_date<=? AND done=0", [
            date,
          ]).filter((note) => codeSet.has(note.code)),
        };
        res.json(response);
      },
    ),
  );
  /** Two agents can share a first name, so the screen gets the initial too. */
  const named = (rows: ReturnType<typeof filtered>) => {
    const names = new Map(
      agentsOf(db).map((agent) => [agent.code, shortName(agent)]),
    );
    return rows.map((row) => ({
      ...row,
      shortName: names.get(row.code) ?? row.firstName,
      ...(row.members && {
        members: row.members.map((member) => ({
          ...member,
          name: names.get(member.code) ?? member.name,
        })),
      }),
    }));
  };
  router.get(
    "/discrepancies",
    endpoint({ query: filters }, ({ query }, _req, res) =>
      res.json(named(filtered(query))),
    ),
  );
  router.get(
    "/discrepancies/export",
    endpoint({ query: filters }, ({ query }, _req, res) =>
      res.json(exportDiscrepancies(filtered(query))),
    ),
  );
  router.patch(
    "/discrepancies/bulk",
    endpoint({ body: bulkPatch }, ({ body: input }, _req, res) => {
      const update = db.prepare(
        "UPDATE discrepancies SET state=?,auto_cleared=0,updated_at=? WHERE id=?",
      );
      const now = new Date().toISOString();
      db.transaction(() => {
        for (const id of input.ids) update.run(input.state, now, id);
      })();
      res.sendStatus(204);
    }),
  );
  router.patch(
    "/discrepancies/:id",
    endpoint(
      { params: z.strictObject({ id: discrepancyId }), body: discrepancyPatch },
      ({ body: input, params }, _req, res) => {
        const row = discrepanciesOf(db, "d.id=?", [params.id])[0];
        if (!row) {
          res.status(404).json({ error: "Discrepancy not found" });
          return;
        }
        db.prepare(
          "UPDATE discrepancies SET state=?,tl_comment=?,updated_at=?,auto_cleared=CASE WHEN ? THEN 0 ELSE auto_cleared END WHERE id=?",
        ).run(
          input.state ?? row.state,
          input.tlComment ?? row.tlComment,
          new Date().toISOString(),
          Number(input.state !== undefined),
          row.id,
        );
        res.json(discrepanciesOf(db, "d.id=?", [row.id])[0]);
      },
    ),
  );
  router.get(
    "/agents",
    endpoint({ query: scopeQuery }, ({ query }, _req, res) =>
      res.json(
        agentsOf(db)
          .filter((agent) =>
            isInScope(agent, query.scope ?? config.me.defaultScope),
          )
          .map(summary),
      ),
    ),
  );
  router.get(
    "/agents/:code",
    endpoint({ params: codeParams }, ({ params }, _req, res) => {
      const agent = findAgent(params.code);
      if (!agent) {
        res.status(404).json({ error: "Agent not found" });
        return;
      }
      const today = sync.today();
      const historyRange = { from: plusDays(today, -34), to: today };
      const schedule = new Map(
        scheduleOf(db, historyRange, agent.code).map((row) => [row.date, row]),
      );
      const attendance = new Map(
        (config.sources.attendance.enabled
          ? attendanceOf(db, historyRange, agent.code)
          : []
        ).map((row) => [row.date, row]),
      );
      const history = Array.from({ length: 35 }, (_, index) => {
        const date = plusDays(historyRange.from, index);
        return {
          date,
          schedule: schedule.get(date) ?? null,
          attendance: attendance.get(date) ?? null,
        };
      });
      const days = Array(7).fill(0) as number[];
      for (const row of history.slice(-28))
        if (row.schedule?.status === "Off Day") days[weekday(row.date)]++;
      const result: AgentProfile = {
        agent,
        history,
        fixedOffDays: weekdays.filter((_, index) => days[index] >= 3),
        next7: scheduleOf(
          db,
          { from: today, to: plusDays(today, 6) },
          agent.code,
        ),
        discrepancies: discrepanciesOf(db, "d.code=?", [agent.code]),
        notes: notesOf(db, "code=?", [agent.code]),
      };
      res.json(result);
    }),
  );
  router.post(
    "/agents/:code/notes",
    endpoint(
      { params: codeParams, body: noteValues },
      ({ params, body: input }, _req, res) => {
        if (!findAgent(params.code)) {
          res.status(404).json({ error: "Agent not found" });
          return;
        }
        const result = db
          .prepare(
            "INSERT INTO notes (code,date,what_happened,what_was_said,next_step,follow_up_date,done,created_at) VALUES (@code,@date,@whatHappened,@whatWasSaid,@nextStep,@followUpDate,@done,@now)",
          )
          .run({
            ...input,
            code: params.code,
            done: Number(input.done),
            now: new Date().toISOString(),
          });
        res
          .status(201)
          .json(notesOf(db, "id=?", [Number(result.lastInsertRowid)])[0]);
      },
    ),
  );
  router.patch(
    "/notes/:id",
    endpoint(
      { params: z.strictObject({ id: noteId }), body: noteValues.partial() },
      ({ params: { id }, body }, _req, res) => {
        const previous = notesOf(db, "id=?", [id])[0];
        if (!previous) {
          res.status(404).json({ error: "Note not found" });
          return;
        }
        const input = { ...previous, ...body };
        db.prepare(
          "UPDATE notes SET date=@date,what_happened=@whatHappened,what_was_said=@whatWasSaid,next_step=@nextStep,follow_up_date=@followUpDate,done=@done WHERE id=@id",
        ).run({ ...input, done: Number(input.done) });
        res.json(notesOf(db, "id=?", [id])[0]);
      },
    ),
  );
  router.get(
    "/roster/events",
    endpoint(
      { query: scopeQuery.extend({ since: day.optional() }) },
      ({ query }, _req, res) => {
        const since = query.since ?? plusDays(sync.today(), -7);
        const scope = query.scope ?? config.me.defaultScope;
        const codes = new Set(
          agentsOf(db)
            .filter((agent) => isInScope(agent, scope))
            .map((agent) => agent.code),
        );
        res.json(eventsOf(db, since).filter((row) => codes.has(row.code)));
      },
    ),
  );
  router.get(
    "/trends",
    endpoint({ query: rangeQuery }, ({ query }, _req, res) => {
      const today = sync.today();
      const from = query.from ?? trendRange(today, "30").from;
      const to = query.to ?? today;
      if (from > to || to > plusDays(from, 365)) {
        res
          .status(400)
          .json({ error: "Choose a valid date range up to one year" });
        return;
      }
      const scope = query.scope ?? config.me.defaultScope;
      const agents = agentsOf(db).filter((agent) => isInScope(agent, scope));
      const thresholdDays = Math.max(
        1,
        ...Object.values(config.thresholds).map((value) => value.days),
      );
      const thresholdFrom = plusDays(today, 1 - thresholdDays);
      const range = {
        from: from < thresholdFrom ? from : thresholdFrom,
        to: to > today ? to : today,
      };
      const discrepancies: DiscrepancyRow[] = discrepanciesOf(
        db,
        "d.date BETWEEN ? AND ?",
        [from, to],
      );
      res.json(
        calculateTrends(
          agents,
          scheduleOf(db, range),
          config.sources.attendance.enabled ? attendanceOf(db, range) : [],
          discrepancies,
          from,
          to,
          today,
          config.thresholds,
        ),
      );
    }),
  );
  router.get(
    "/sync/status",
    endpoint({}, (_input, _req, res) => {
      const jobs = [
        "roster",
        "schedule",
        "attendance",
        "rules",
        "backup",
        "daily",
        "lineQueue",
        "qa",
        "breakViolations",
        "callStats",
      ];
      const keys = ["master", "schedule", "attendance"] as SourceKey[];
      const date = sync.today();
      const { sheetId: _privatePasteId, ...pasteSettings } =
        config.sources.attendance.paste ?? {};
      void _privatePasteId;
      const mismatched = new Set(
        lastWarnings(db, "attendance")
          .filter((warning) => warning.startsWith(mtdMismatchWarning))
          .flatMap((warning) =>
            warning.slice(mtdMismatchWarning.length).split(","),
          ),
      );
      const cycle = coachingCycle(
        date,
        readSettings(db, config.coachingCycleStartDay).cycleStartDay,
      );
      const mtdSyncedOn = mtdForCycle(db, cycle);
      const ownCodes = new Set(
        agentsOf(db)
          .filter((agent) => agent.ownerGroup === "mine")
          .map((agent) => agent.code),
      );
      const attendanceRun = lastRun(db, "attendance");
      const read = syncSummary(db).read;
      const result: SyncStatus = {
        pasteCheck: !sync.attendancePasteEnabled
          ? null
          : attendanceRun?.ok === false
            ? { ok: false, text: pasteAdvice(attendanceRun.error ?? "") }
            : read
              ? { ok: true, text: "Read " + readLine(read) + "." }
              : null,
        missingDays: attendanceGaps(db, cycle, date),
        phoneRange: db
          .prepare(
            "SELECT MIN(date) AS [from], MAX(date) AS [to] FROM call_days",
          )
          .get() as { from: string | null; to: string | null },
        mtdMissing: !!sync.attendancePasteEnabled && !mtdSyncedOn,
        mtdMessage: sync.attendancePasteEnabled
          ? mtdMessageForCycle(db, cycle)
          : undefined,
        pasteWarnings: (pasteDiagnostics(db)?.warnings ?? []).filter(
          (warning) => warning.code === null || ownCodes.has(warning.code),
        ),
        mtdMismatch: mtdSyncedOn
          ? agentsOf(db)
              .filter(
                (agent) =>
                  agent.ownerGroup === "mine" && mismatched.has(agent.code),
              )
              .map((agent) => ({
                code: agent.code,
                name: shortName(agent),
              }))
          : [],
        attendanceThrough: db
          .prepare(
            "SELECT MAX(d.date) FROM attendance_days d JOIN agents a ON a.code=d.code WHERE a.owner_group='mine'",
          )
          .pluck()
          .get() as string | null,
        mtdSyncedOn,
        jobs: Object.fromEntries(
          jobs.map((job) => [
            job,
            { lastRun: lastRun(db, job), lastSuccessAt: lastSuccess(db, job) },
          ]),
        ),
        sources: [
          ...(config.sources.callStats
            ? [
                {
                  job: "callStats",
                  label: "Phone data",
                  url: null,
                  enabled: config.sources.callStats.enabled,
                },
              ]
            : []),
          ...(config.sources.breakViolations
            ? [
                {
                  job: "breakViolations",
                  label: "Breaks & roaming",
                  url: null,
                  enabled: config.sources.breakViolations.enabled,
                },
              ]
            : []),
          ...keys.map((key) => {
            const source = config.sources[key];
            const url =
              source.sheetId &&
              source.access !== "file" &&
              !(
                key === "attendance" &&
                source.access === "google" &&
                config.sources.attendance.paste
              )
                ? "https://docs.google.com/spreadsheets/d/" +
                  source.sheetId +
                  "/edit#gid=" +
                  source.gid
                : null;
            return {
              job: key === "master" ? "roster" : key,
              label: source.label,
              url,
              enabled:
                key !== "attendance" || config.sources.attendance.enabled,
            };
          }),
          ...(["lineQueue", "qa"] as const).flatMap((key) => {
            const source = config.sources[key];
            return source?.enabled
              ? [
                  {
                    job: key,
                    label: source.label,
                    url:
                      "https://docs.google.com/spreadsheets/d/" +
                      source.sheetId +
                      "/edit#gid=" +
                      source.gid,
                    enabled: true,
                  },
                ]
              : [];
          }),
        ],
        running: sync.active,
        attendancePaste: sync.attendancePasteEnabled,
        attendanceStale: sync.attendanceStale(),
        attendanceCsvUpload: config.sources.attendance.access === "file",
        runs: recentRuns(db),
        timezone: config.timezone,
        config: {
          ...config,
          sources: {
            ...config.sources,
            attendance: {
              ...config.sources.attendance,
              paste: config.sources.attendance.paste
                ? pasteSettings
                : undefined,
            },
          },
        },
        date,
        window: sync.window(date),
      };
      res.json(result);
    }),
  );
  router.post(
    "/sync/attendance-preview",
    endpoint({}, (_input, _req, res) => {
      void sync.previewAttendance().then(
        (report) => res.json(report),
        (error: unknown) =>
          res.status(422).json({
            error:
              error instanceof Error
                ? error.message
                : "Attendance preview failed",
          }),
      );
    }),
  );
  router.post(
    "/sync",
    endpoint(
      {
        query: z.strictObject({
          job: z.enum([
            "roster",
            "daily",
            "all",
            "attendance",
            "qa",
            "breakViolations",
            "callStats",
          ]),
        }),
      },
      ({ query: { job } }, _req, res) => {
        if (job === "attendance" && !sync.attendancePasteEnabled) {
          res.status(409).json({ error: "Attendance paste sync is disabled" });
          return;
        }
        if (
          job === "breakViolations" &&
          !config.sources.breakViolations?.enabled
        ) {
          res
            .status(400)
            .json({ error: "Breaks & roaming source is disabled" });
          return;
        }
        if (job === "callStats" && !config.sources.callStats?.enabled) {
          res.status(409).json({ error: "Call stats source is disabled" });
          return;
        }
        if (job === "qa" && !sync.qaEnabled) {
          res.status(409).json({ error: "QA sync is disabled" });
          return;
        }
        if (!sync.start(job)) {
          res.status(409).json({ error: "A sync is already running" });
          return;
        }
        res.status(202).json({ job });
      },
    ),
  );
  router.use((_req, res) =>
    res.status(404).json({ error: "API route not found" }),
  );
  return router;
}
