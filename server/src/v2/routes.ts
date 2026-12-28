import { topicReason } from "./coachingTemplate.js";
import {
  saveCoaching,
  undoOutsideCoaching,
  CoachingOutcomeError,
} from "./coachingRecords.js";
// V2 read model and owner-entered records. Notes and coaching text are private:
// they are never logged and only leave through the backup the owner downloads.
import { Router, type Response } from "express";
import { z } from "zod";
import type { Db } from "../db/db.js";
import type { Config } from "../config.js";
import { endpoint, code, day, noteId } from "../api/request.js";
import {
  coachingSchema,
  followUpStates,
  privateNoteSchema,
  readSettings,
  saveSettings,
  settingsPatch,
} from "./settings.js";
import { incidentEvidenceId } from "./incidents.js";
import { dashboardData } from "./data.js";
import { counts, homeView } from "./home.js";
import { gridView } from "./grid.js";
import { teamView } from "./team.js";
import { recentCycles } from "./cycle.js";
import { profileView } from "./profile.js";
import { coachingView, prepView } from "./coaching.js";
import { qualityView } from "./quality.js";
import {
  attendanceEmail,
  cycleSummary,
  eodReport,
  rosterReport,
} from "./reports.js";
import { statuses } from "../api/dto.js";
import { statusLabels } from "../db/statusLabels.js";
import { effectiveDay } from "../parse/effectiveDay.js";
import { correctionsOf } from "../db/corrections.js";
import { scheduleOf } from "../db/repo.js";
import { statusMapView } from "./statusMap.js";
import { record } from "../db/journal.js";
import { actionRoutes } from "./actionRoutes.js";
import { peopleRoutes } from "./peopleRoutes.js";
import { scheduleRoutes } from "./scheduleRoutes.js";
import { wfmRoutes } from "./wfmRoutes.js";
import { kpiRoutes } from "./kpiRoutes.js";
import { agentKpi, kpiRisk, kpiTargetsView, ruleFor } from "./kpi.js";
import { outboundWork } from "../db/outbound.js";
import { forSide, sideCounts, sides } from "./sides.js";
import { kpiPreferences } from "../db/kpi.js";
import {
  comfortPreferences,
  comfortSchema,
  saveComfort,
  syncSummary,
} from "../db/comfort.js";
import { quickTags, readLine } from "./comfort.js";
import { wfmRequests } from "./wfm.js";
import { newHireBadge } from "./profile.js";
import { closingCard } from "./closing.js";
import { openItems, stillCurrent, unreadComments } from "./actions.js";
import { reportDay } from "./home.js";
import { shortName, planSources } from "./templates.js";
import { boardView } from "./board.js";
import {
  agentsOf,
  attendanceOf,
  discrepanciesOf,
  eventsOf,
} from "../db/repo.js";
import { attendanceLabel } from "../db/corrections.js";
import { labelOf } from "../parse/normalize.js";
import { refreshAttendanceRules } from "../rules/index.js";
import { dayFacts, waiverLabels } from "./facts.js";

export function v2Routes(
  db: Db,
  config: Config,
  today: () => string,
  now: () => Date,
) {
  const router = Router();
  router.use(actionRoutes(db, config, today));
  router.use(peopleRoutes(db, config, today));
  router.use(scheduleRoutes(db, config, today));
  router.use(wfmRoutes(db, config, today));
  router.use(kpiRoutes(db, config, today));
  const own = (agent: string) =>
    !!db
      .prepare("SELECT 1 FROM agents WHERE code=? AND owner_group='mine'")
      .get(agent);
  const notFound = (res: Response, what: string) =>
    void res.status(404).json({ error: what + " not found" });
  const refuse = (res: Response, error: string) =>
    void res.status(400).json({ error });
  const idParams = z.strictObject({ id: noteId });
  const correctionParams = z.strictObject({ code, date: day });
  const recordedDay = (agent: string, date: string) =>
    own(agent) &&
    !!db
      .prepare("SELECT 1 FROM attendance_days WHERE code=? AND date=?")
      .get(agent, date);
  router.get(
    "/why/:code/:date",
    endpoint({ params: correctionParams }, ({ params }, _req, res) => {
      if (!own(params.code)) return notFound(res, "Agent");
      const raw = db
        .prepare(
          "SELECT code,date,raw,status,missing FROM attendance_days WHERE code=? AND date=?",
        )
        .get(params.code, params.date) as
        import("../api/dto.js").AttendanceDay | undefined;
      const context = db
        .prepare(
          "SELECT leave_label AS leave,leave_status AS leaveStatus,wfm_comment AS wfmComment FROM attendance_row_context WHERE code=? AND date=?",
        )
        .get(params.code, params.date) as
        import("../parse/effectiveDay.js").RowContext | undefined;
      const sheet = db
        .prepare(
          "SELECT note FROM attendance_sheet_comments WHERE code=? AND date=?",
        )
        .get(params.code, params.date) as { note: string } | undefined;
      const owner = db
        .prepare(
          "SELECT label,note FROM attendance_corrections WHERE code=? AND date=?",
        )
        .get(params.code, params.date) as
        { label: string; note: string } | undefined;
      const used = raw
        ? attendanceOf(
            db,
            { from: params.date, to: params.date },
            params.code,
          )[0]
        : undefined;
      res.json({
        date: params.date,
        wfmStatus: raw?.raw ?? "No attendance record",
        leave: context?.leave ?? "",
        tlComment: sheet?.note ?? "",
        wfmAnswer: context?.wfmComment ?? "",
        wfmMissing: raw?.missing ?? "",
        wfmLateness: String(
          JSON.parse(
            (db
              .prepare(
                "SELECT fields FROM attendance_paste_details WHERE code=? AND date=?",
              )
              .pluck()
              .get(params.code, params.date) as string | undefined) ?? "{}",
          ).lateness ?? "",
        ),
        schedule: (() => {
          const planned = scheduleOf(
            db,
            { from: params.date, to: params.date },
            params.code,
          )[0];
          return planned
            ? `${planned.raw} (${planSources[planned.source ?? "dated"]})`
            : "Not on schedule";
        })(),
        override: owner ? `${owner.label}: ${owner.note}` : "None",
        decision:
          used?.effective ??
          (raw
            ? effectiveDay(
                raw,
                correctionsOf(db).get(params.code + "|" + params.date),
                context,
                statusLabels(db, config.statusMap),
              ).effective
            : null),
      });
    }),
  );
  router.put(
    "/status-map",
    endpoint(
      {
        body: z.strictObject({
          label: z.string().trim().min(1).max(200),
          status: z.enum(statuses),
        }),
      },
      ({ body }, _req, res) => {
        db.transaction(() => {
          const label = labelOf(body.label);
          record(db, [
            {
              table: "status_label_mappings",
              key: { label },
              row: { label, status: body.status },
              kind: "mapping",
              reason: `${label} counts as ${body.status}`,
            },
          ]);
          refreshAttendanceRules(
            db,
            today(),
            config.sources.attendance.enabled,
          );
        })();
        res.json(statusMapView(db, config));
      },
    ),
  );
  router.put(
    "/attendance-exclusions/:code",
    endpoint(
      {
        params: z.strictObject({ code }),
        body: z.strictObject({ excluded: z.boolean() }),
      },
      ({ params, body }, _req, res) => {
        if (!own(params.code)) return notFound(res, "Agent");
        db.transaction(() => {
          record(db, [
            {
              table: "attendance_exclusions",
              key: { code: params.code },
              row: body.excluded ? { code: params.code } : null,
              kind: "excluded",
              code: params.code,
            },
          ]);
          refreshAttendanceRules(
            db,
            today(),
            config.sources.attendance.enabled,
          );
        })();
        res.sendStatus(204);
      },
    ),
  );
  router.get(
    "/attendance-exclusions",
    endpoint({}, (_input, _req, res) =>
      res.json(
        db
          .prepare(
            "SELECT e.code,a.first_name AS name FROM attendance_exclusions e JOIN agents a ON a.code=e.code WHERE a.owner_group='mine'",
          )
          .all(),
      ),
    ),
  );
  router.post(
    "/schedule-review/dismiss",
    endpoint(
      { body: z.strictObject({ members: z.array(code).min(1).max(10000) }) },
      ({ body }, _req, res) => {
        const current = discrepanciesOf(
          db,
          "d.rule_id='D5' AND d.state='open' AND a.owner_group='mine'",
        ).find((row) => row.members);
        const token = JSON.stringify([...new Set(body.members)].sort());
        if (
          !current ||
          token !==
            JSON.stringify(current.members!.map((row) => row.code).sort())
        )
          return refuse(
            res,
            "The schedule list changed. Refresh and review it again.",
          );
        record(db, [
          {
            table: "schedule_review_dismissals",
            key: { id: 1 },
            row: { id: 1, members: token },
            kind: "schedule-list",
          },
        ]);
        res.sendStatus(204);
      },
    ),
  );
  router.get(
    "/corrections",
    endpoint({}, (_input, _req, res) => {
      const names = new Map(
        agentsOf(db)
          .filter((agent) => agent.ownerGroup === "mine")
          .map((agent) => [agent.code, shortName(agent)]),
      );
      // No cycle cutoff: Settings lists every corrected or explained day.
      const rows = attendanceOf(db, { from: "1000-01-01", to: "9999-12-31" });
      res.json(
        rows
          .filter((row) => row.correction && names.has(row.code))
          .map((row) => ({
            ...row.correction!,
            code: row.code,
            name: names.get(row.code)!,
            date: row.date,
            used: row.raw || row.status,
            display: attendanceLabel(row),
            waiverDisplay: waiverLabels(
              dayFacts(
                row,
                JSON.parse(
                  (
                    db
                      .prepare(
                        "SELECT fields FROM attendance_paste_details WHERE code=? AND date=?",
                      )
                      .get(row.code, row.date) as { fields: string } | undefined
                  )?.fields ?? "{}",
                ),
                config.sources.attendance.paste?.breakExceededLabel ??
                  "Exceeded",
              ),
            ),
          }))
          .sort(
            (a, b) =>
              b.date.localeCompare(a.date) || a.name.localeCompare(b.name),
          ),
      );
    }),
  );
  router.put(
    "/corrections/:code/:date",
    endpoint(
      {
        params: correctionParams,
        body: z.strictObject({
          label: z.string().trim().min(1).max(200),
          note: z.string().trim().min(1).max(10000),
        }),
      },
      ({ params, body }, _req, res) => {
        if (!recordedDay(params.code, params.date))
          return notFound(res, "Recorded day in your team");
        const label = labelOf(body.label);
        if (
          !Object.hasOwn(statusLabels(db, config.statusMap), label) ||
          statusLabels(db, config.statusMap)[label] === "Unknown"
        )
          return refuse(res, "Choose a known status label");
        db.transaction(() => {
          record(db, [
            {
              table: "attendance_corrections",
              key: { code: params.code, date: params.date },
              row: {
                code: params.code,
                date: params.date,
                label,
                status: statusLabels(db, config.statusMap)[label],
                note: body.note,
              },
              kind: "correct",
              code: params.code,
              date: params.date,
            },
          ]);
          refreshAttendanceRules(
            db,
            today(),
            config.sources.attendance.enabled,
          );
        })();
        res.sendStatus(204);
      },
    ),
  );
  router.delete(
    "/corrections/:code/:date",
    endpoint({ params: correctionParams }, ({ params }, _req, res) => {
      if (!recordedDay(params.code, params.date))
        return notFound(res, "Recorded day in your team");
      db.transaction(() => {
        record(db, [
          {
            table: "attendance_corrections",
            key: { code: params.code, date: params.date },
            row: null,
            kind: "correction-undone",
            code: params.code,
            date: params.date,
          },
        ]);
        refreshAttendanceRules(db, today(), config.sources.attendance.enabled);
      })();
      res.sendStatus(204);
    }),
  );
  /** Returns the row's agent code when the row exists and is on the team. */
  const owned = (table: string, id: number) => {
    const row = db.prepare(`SELECT code FROM ${table} WHERE id=?`).get(id) as
      { code: string } | undefined;
    return row && own(row.code) ? row.code : null;
  };

  router.get(
    "/data",
    endpoint(
      { query: z.strictObject({ cycle: day.optional() }) },
      ({ query }, _req, res) =>
        res.json(dashboardData(db, config, today(), query.cycle)),
    ),
  );
  const current = () => dashboardData(db, config, today());
  const tagsFor = (data: ReturnType<typeof current>) => {
    const open = new Set(
      wfmRequests(db, config, data.today)
        .filter((row) => row.state !== "Done")
        .map((row) => row.code),
    );
    const tags = quickTags(
      data,
      open,
      (hired) => !!newHireBadge(hired, data.today),
    );
    return (code: string) => tags.get(code) ?? [];
  };
  const homeQuery = z.strictObject({ side: z.enum(sides).default("inbound") });
  router.get(
    "/home",
    endpoint({ query: homeQuery }, ({ query: { side } }, _req, res) => {
      const team = current();
      const work = outboundWork(db, team.cycle.from);
      const data = forSide(team, side, work.settings);
      const { rules } = kpiPreferences(db);
      const { read, changes } = syncSummary(db);
      res.json({
        ...homeView(
          data,
          forSide(
            dashboardData(db, config, today(), data.prior.from),
            side,
            work.settings,
          ),
          new Intl.DateTimeFormat("en-GB", {
            timeZone: config.timezone,
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
          }).format(now()),
        ),
        // Missed calls are not part of the outbound work.
        ...(side === "outbound" ? { calls: null } : {}),
        side,
        cycle: data.cycle.from,
        sides: sideCounts(team, work.settings),
        tasks: side === "outbound" ? work.settings.tasks : [],
        kpiTargets: kpiTargetsView(data, rules, work),
        kpiRisk: kpiRisk(data, rules, work),
        closing: closingCard(db, config, team),
        sinceLast: changes ?? null,
        readLine: read ? readLine(read) : null,
      });
    }),
  );
  router.get(
    "/comfort-preferences",
    endpoint({}, (_input, _req, res) => res.json(comfortPreferences(db))),
  );
  router.put(
    "/comfort-preferences",
    endpoint(
      {
        body: z.strictObject({
          ladder: comfortSchema.shape.ladder.unwrap().optional(),
          quietPatterns: comfortSchema.shape.quietPatterns.unwrap().optional(),
        }),
      },
      ({ body }, _req, res) => res.json(saveComfort(db, body)),
    ),
  );
  router.get(
    "/counts",
    endpoint({}, (_input, _req, res) => {
      const open = openItems(db, today());
      const listed = open.filter(stillCurrent(db, config, today())).length;
      res.json({
        ...counts(current()),
        review: listed + unreadComments(db, config).length,
        older: open.length - listed,
      });
    }),
  );
  const cycleQuery = z.strictObject({ cycle: day.optional() });
  /** Data for a chosen cycle, with the list for the cycle switcher. */
  const forCycle = (cycle = today()) => {
    const data = dashboardData(db, config, today(), cycle);
    return {
      data,
      cycles: recentCycles(today(), data.settings.cycleStartDay, 6),
    };
  };
  /** Flags of any recent cycle, so nothing disappears when a new one starts. */
  router.get(
    "/cycle-flags",
    endpoint({ query: cycleQuery }, ({ query }, _req, res) => {
      const { data, cycles } = forCycle(query.cycle);
      const names = new Map(
        data.agents.map((agent) => [agent.code, shortName(agent)]),
      );
      res.json({
        cycle: data.cycle.from,
        cycles,
        flags: data.flags.map((flag) => ({
          ...flag,
          name: names.get(flag.code) ?? "Team",
        })),
      });
    }),
  );
  router.get(
    "/grid",
    endpoint({ query: cycleQuery }, ({ query }, _req, res) => {
      const { data, cycles } = forCycle(query.cycle);
      const view = gridView(data);
      const tags = tagsFor(data);
      res.json({
        ...view,
        rows: view.rows.map((row) => ({ ...row, quick: tags(row.code) })),
        cycles,
      });
    }),
  );
  router.get(
    "/team",
    endpoint({ query: cycleQuery }, ({ query }, _req, res) => {
      const { data, cycles } = forCycle(query.cycle);
      const previous = dashboardData(db, config, today(), data.prior.from);
      const view = teamView(data, previous);
      const tags = tagsFor(data);
      res.json({
        ...view,
        rows: view.rows.map((row) => ({ ...row, quick: tags(row.code) })),
        cycles,
      });
    }),
  );
  router.get(
    "/agents/:code",
    endpoint(
      { params: z.strictObject({ code }), query: cycleQuery },
      ({ params, query }, _req, res) => {
        const { data, cycles } = forCycle(query.cycle);
        const agent = data.agents.find((row) => row.code === params.code);
        const { rules } = kpiPreferences(db);
        const view = profileView(
          data,
          params.code,
          discrepanciesOf(db, "d.code=?", [params.code]),
          comfortPreferences(db).ladder,
          agent && ruleFor(rules, agent.account),
        );
        if (!agent || !view) return notFound(res, "Agent in your team");
        res.json({
          ...view,
          cycles,
          kpi: agentKpi(agent, rules, outboundWork(db, data.cycle.from)),
        });
      },
    ),
  );
  router.get(
    "/coaching",
    endpoint({ query: cycleQuery }, ({ query }, _req, res) => {
      const { data, cycles } = forCycle(query.cycle);
      res.json({ ...coachingView(data), cycles });
    }),
  );
  router.get(
    "/coaching/prep/:code",
    endpoint(
      { params: z.strictObject({ code }), query: cycleQuery },
      ({ params, query }, _req, res) => {
        const view = prepView(forCycle(query.cycle).data, params.code);
        if (!view) return notFound(res, "Agent in your team");
        res.json(view);
      },
    ),
  );
  router.get(
    "/quality",
    endpoint({ query: cycleQuery }, ({ query }, _req, res) => {
      const { data, cycles } = forCycle(query.cycle);
      res.json({
        ...qualityView(data),
        cycles,
        cycleFrom: data.cycle.from,
      });
    }),
  );
  router.get(
    "/queues",
    endpoint({}, (_input, _req, res) => res.json(boardView(current()))),
  );
  router.get(
    "/reports",
    endpoint(
      {
        query: z.strictObject({ cycle: day.optional(), date: day.optional() }),
      },
      ({ query }, _req, res) => {
        const { data, cycles } = forCycle(query.date ?? query.cycle);
        // The latest reported day inside the chosen cycle.
        const latest = reportDay(data);
        const date =
          query.date ??
          (latest < data.cycle.from
            ? data.cycle.from
            : latest > data.cycle.to
              ? data.cycle.to
              : latest);
        res.json({
          today: data.today,
          cycle: { from: data.cycle.from, to: data.cycle.to },
          cycles,
          eod: eodReport(data, date),
          email: attendanceEmail(data, date),
          summary: cycleSummary(data),
          roster: rosterReport(data, eventsOf(db, data.cycle.from)),
          agents: data.agents
            .filter((agent) => agent.active)
            .map((agent) => ({ code: agent.code, name: shortName(agent) }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        });
      },
    ),
  );
  router.get(
    "/status-map",
    endpoint({}, (_input, _req, res) => res.json(statusMapView(db, config))),
  );
  router.get(
    "/settings",
    endpoint({}, (_input, _req, res) =>
      res.json(readSettings(db, config.coachingCycleStartDay)),
    ),
  );
  router.patch(
    "/settings",
    endpoint({ body: settingsPatch }, ({ body }, _req, res) => {
      const next = saveSettings(db, {
        ...readSettings(db, config.coachingCycleStartDay),
        ...body,
      });
      res.json(next);
    }),
  );

  const coachingWrite = endpoint(
    { params: z.strictObject({ id: noteId.optional() }), body: coachingSchema },
    ({ params, body }, _req, res) => {
      if (params.id) {
        const row = db
          .prepare("SELECT code FROM coachings WHERE id=?")
          .get(params.id) as { code: string } | undefined;
        if (!row || row.code !== body.code || !own(row.code))
          return notFound(res, "Coaching");
      }
      if (!own(body.code)) return notFound(res, "Agent in your team");
      if (body.date > today())
        return refuse(res, "Coaching date cannot be in the future");
      const agent = dashboardData(db, config, today(), body.date).agents.find(
        (row) => row.code === body.code,
      )!;
      const recorded = db
        .prepare("SELECT date FROM attendance_days WHERE code=?")
        .pluck()
        .all(body.code) as string[];
      const allowed = new Set([
        ...agent.flags.map((flag) => flag.id),
        ...agent.incidents.map(incidentEvidenceId),
        ...recorded.map((date) => body.code + "|" + date),
      ]);
      if (body.evidence.some((id) => !allowed.has(id)))
        return refuse(
          res,
          "Linked evidence must belong to this agent's recorded facts",
        );
      try {
        const id = saveCoaching(db, body, params.id);
        res.status(params.id ? 200 : 201).json({ id });
      } catch (error) {
        if (error instanceof CoachingOutcomeError)
          return refuse(res, error.message);
        throw error;
      }
    },
  );
  router.post(
    "/coachings/outside",
    endpoint(
      {
        body: z.strictObject({
          code,
          date: day,
          type: z
            .enum(["corrective", "recognition", "follow-up"])
            .default("corrective"),
          topic: z.string().trim().max(200).default(""),
          note: z
            .string()
            .trim()
            .max(1000)
            .refine((s) => !/[\r\n]/.test(s), "Use one line")
            .default(""),
        }),
      },
      ({ body }, _req, res) => {
        if (!own(body.code)) return notFound(res, "Agent in your team");
        if (body.date > today())
          return refuse(res, "Coaching date cannot be in the future");
        const reason = topicReason(body.topic);
        const id = saveCoaching(db, {
          code: body.code,
          date: body.date,
          type: body.type,
          source: "outside",
          reasons:
            body.type === "recognition"
              ? ["recognition"]
              : reason
                ? [reason]
                : [],
          evidence: [],
          whatHappened: body.note || "Logged outside the app",
          whatWasSaid: "",
          nextStep: "\u2014",
          couldBeBetter: body.note,
          wentWell: "",
          actionItems: [],
          topics: body.topic ? [body.topic] : [],
          followUpDate: null,
          acknowledged: false,
          measure: "none",
          target: null,
        });
        res.status(201).json({ id });
      },
    ),
  );
  router.delete(
    "/coachings/:id",
    endpoint({ params: idParams }, ({ params }, _req, res) => {
      if (!owned("coachings", params.id)) return notFound(res, "Coaching");
      if (!undoOutsideCoaching(db, params.id))
        return refuse(res, "App-logged coachings cannot be removed");
      res.sendStatus(204);
    }),
  );
  router.post("/coachings", coachingWrite);
  router.patch("/coachings/:id", coachingWrite);
  router.patch(
    "/followups/:id",
    endpoint(
      {
        params: idParams,
        body: z.strictObject({ state: z.enum(followUpStates) }),
      },
      ({ params, body }, _req, res) => {
        if (!owned("coaching_followups", params.id))
          return notFound(res, "Follow-up");
        db.prepare("UPDATE coaching_followups SET state=? WHERE id=?").run(
          body.state,
          params.id,
        );
        res.sendStatus(204);
      },
    ),
  );

  const noteBody = privateNoteSchema.extend({ code });
  router.post(
    "/notes",
    endpoint({ body: noteBody }, ({ body }, _req, res) => {
      if (!own(body.code)) return notFound(res, "Agent in your team");
      const now = new Date().toISOString();
      const result = db
        .prepare(
          "INSERT INTO private_notes(code,date,body,tags,created_at,updated_at) VALUES (?,?,?,?,?,?)",
        )
        .run(
          body.code,
          body.date,
          body.body,
          JSON.stringify(body.tags),
          now,
          now,
        );
      res.status(201).json({ id: Number(result.lastInsertRowid) });
    }),
  );
  router.patch(
    "/notes/:id",
    endpoint(
      { params: idParams, body: privateNoteSchema },
      ({ params, body }, _req, res) => {
        if (!owned("private_notes", params.id)) return notFound(res, "Note");
        db.prepare(
          "UPDATE private_notes SET date=?,body=?,tags=?,updated_at=? WHERE id=?",
        ).run(
          body.date,
          body.body,
          JSON.stringify(body.tags),
          new Date().toISOString(),
          params.id,
        );
        res.sendStatus(204);
      },
    ),
  );
  router.delete(
    "/notes/:id",
    endpoint({ params: idParams }, ({ params }, _req, res) => {
      if (!owned("private_notes", params.id)) return notFound(res, "Note");
      db.prepare("DELETE FROM private_notes WHERE id=?").run(params.id);
      res.sendStatus(204);
    }),
  );

  router.post(
    "/flags/dismiss",
    endpoint(
      {
        body: z.strictObject({
          id: z.string().min(1).max(300),
          token: z.string().regex(/^[a-f0-9]{64}$/),
          reason: z.string().trim().min(1).max(2000),
        }),
      },
      ({ body }, _req, res) => {
        const flag = dashboardData(db, config, today()).flags.find(
          (row) => row.id === body.id && row.token === body.token,
        );
        if (!flag) {
          res
            .status(409)
            .json({ error: "Flag changed. Refresh before dismissing." });
          return;
        }
        record(db, [
          {
            table: "flag_dismissals",
            key: { id: flag.id },
            row: {
              id: flag.id,
              facts: JSON.stringify(flag.facts),
              reason: body.reason,
              dismissed_at: new Date().toISOString(),
            },
            kind: "dismiss",
            code: flag.code,
            reason: body.reason,
          },
        ]);
        res.sendStatus(204);
      },
    ),
  );
  return router;
}
