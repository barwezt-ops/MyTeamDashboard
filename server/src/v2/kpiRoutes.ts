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
import { coachingCycle } from "../parse/normalize.js";
import { recentCycles } from "./cycle.js";
import { dashboardData } from "./data.js";
import { kpiConflicts, kpiView } from "./kpi.js";
import { mprDraft, mprList } from "./mpr.js";
import { payrollView } from "./payroll.js";
import { readSettings } from "./settings.js";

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
  router.get(
    "/kpi",
    endpoint({ query }, ({ query }, _req, res) => {
      const { data, ...rest } = forCycle(query.cycle, false);
      res.json({ ...rest, ...kpiView(data, kpiPreferences(db).rules) });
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
