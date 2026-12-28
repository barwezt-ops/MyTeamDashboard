// KPI standing, the payroll check and monthly reviews.
import { Router } from "express";
import { z } from "zod";
import { code, day, endpoint } from "../api/request.js";
import type { Config } from "../config.js";
import type { Db } from "../db/db.js";
import {
  kpiPreferences,
  kpiSchema,
  mprRecords,
  mprSchema,
  saveKpi,
  saveMpr,
} from "../db/kpi.js";
import {
  outboundNumbers,
  outboundNumbersSchema,
  outboundSchema,
  outboundSettings,
  outboundWork,
  saveOutbound,
  saveOutboundNumbers,
} from "../db/outbound.js";
import { coachingCycle } from "../parse/normalize.js";
import { recentCycles } from "./cycle.js";
import { dashboardData } from "./data.js";
import { cycleAgents, kpiConflicts, kpiView } from "./kpi.js";
import { mprDraft, mprList } from "./mpr.js";
import { payrollView } from "./payroll.js";
import { readSettings } from "./settings.js";
import { hasOutboundKpi } from "./sides.js";
import { shortName } from "./templates.js";

export function kpiRoutes(db: Db, config: Config, today: () => string) {
  const router = Router();
  const settings = () => readSettings(db, config.coachingCycleStartDay);
  /** Payroll and reviews are about the cycle that has just ended. */
  const forCycle = (asked: string | undefined, finished: boolean) => {
    const cycles = recentCycles(today(), settings().cycleStartDay, 6);
    const data = dashboardData(
      db,
      config,
      today(),
      asked ?? cycles[finished ? 1 : 0].from,
    );
    return { data, cycles, cycle: data.cycle.from };
  };
  const query = z.strictObject({ cycle: day.optional() });

  router.get(
    "/kpi-rules",
    endpoint({}, (_input, _req, res) => {
      const { rules } = kpiPreferences(db);
      const accounts = db
        .prepare(
          "SELECT DISTINCT account FROM agents WHERE owner_group='mine' AND active=1 AND account<>'' ORDER BY account",
        )
        .pluck()
        .all() as string[];
      res.json({
        rules,
        accounts,
        outbound: outboundSettings(db),
        conflicts: kpiConflicts(rules, settings()),
      });
    }),
  );
  router.put(
    "/kpi-rules",
    endpoint({ body: kpiSchema }, ({ body }, _req, res) =>
      res.json(saveKpi(db, body)),
    ),
  );
  router.put(
    "/outbound-settings",
    endpoint({ body: outboundSchema }, ({ body }, _req, res) =>
      res.json(saveOutbound(db, body)),
    ),
  );
  /** The outbound people of a cycle, with what was typed for them. */
  router.get(
    "/outbound-numbers",
    endpoint({ query }, ({ query }, _req, res) => {
      const { data, ...rest } = forCycle(query.cycle, false);
      const preferences = outboundSettings(db);
      res.json({
        ...rest,
        settings: preferences,
        numbers: outboundNumbers(db, rest.cycle),
        people: cycleAgents(data)
          .filter((agent) => hasOutboundKpi(agent, preferences))
          .map((agent) => ({ code: agent.code, name: shortName(agent) })),
      });
    }),
  );
  router.put(
    "/outbound-numbers/:cycle",
    endpoint(
      {
        params: z.strictObject({ cycle: day }),
        body: outboundNumbersSchema,
      },
      ({ params, body }, _req, res) => {
        const { from } = coachingCycle(params.cycle, settings().cycleStartDay);
        if (from !== params.cycle || from > today())
          return void res.status(400).json({ error: "Choose a cycle" });
        const own = new Set(
          db
            .prepare("SELECT code FROM agents WHERE owner_group='mine'")
            .pluck()
            .all() as string[],
        );
        if (Object.keys(body.people).some((person) => !own.has(person)))
          return void res.status(404).json({ error: "Agent not found" });
        saveOutboundNumbers(db, from, body);
        res.sendStatus(204);
      },
    ),
  );
  router.get(
    "/kpi",
    endpoint({ query }, ({ query }, _req, res) => {
      const { data, ...rest } = forCycle(query.cycle, false);
      res.json({
        ...rest,
        ...kpiView(
          data,
          kpiPreferences(db).rules,
          outboundWork(db, rest.cycle),
        ),
      });
    }),
  );
  router.get(
    "/payroll",
    endpoint({ query }, ({ query }, _req, res) => {
      const { data, ...rest } = forCycle(query.cycle, true);
      res.json({ ...rest, ...payrollView(db, config, data) });
    }),
  );
  router.get(
    "/mpr",
    endpoint({ query }, ({ query }, _req, res) => {
      const { data, ...rest } = forCycle(query.cycle, true);
      res.json({ ...rest, ...mprList(data, mprRecords(db)) });
    }),
  );
  const params = z.strictObject({ code, cycle: day });
  router.get(
    "/mpr/:code/:cycle",
    endpoint({ params }, ({ params }, _req, res) => {
      const draft = mprDraft(
        forCycle(params.cycle, true).data,
        params.code,
        kpiPreferences(db).rules,
        mprRecords(db),
        config.me.rosterName,
        outboundWork(db, params.cycle),
      );
      if (!draft)
        return void res.status(404).json({ error: "Agent not found" });
      res.json(draft);
    }),
  );
  router.put(
    "/mpr/:code/:cycle",
    endpoint({ params, body: mprSchema }, ({ params, body }, _req, res) => {
      const own = db
        .prepare("SELECT 1 FROM agents WHERE code=? AND owner_group='mine'")
        .get(params.code);
      if (!own) return void res.status(404).json({ error: "Agent not found" });
      const { from } = coachingCycle(params.cycle, settings().cycleStartDay);
      if (from !== params.cycle || from > today())
        return void res.status(400).json({ error: "Choose a cycle" });
      if (body.doneOn && body.doneOn > today())
        return void res
          .status(400)
          .json({ error: "The review date cannot be in the future" });
      saveMpr(db, params.code, from, body);
      res.sendStatus(204);
    }),
  );
  return router;
}
