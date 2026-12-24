import type { Db } from "../db/db.js";
import { plusDays } from "../parse/normalize.js";
import type { RuleContext } from "./context.js";
import { d1 } from "./d1.js";
import { d2 } from "./d2.js";
import { d3 } from "./d3.js";
import { d4 } from "./d4.js";
import { d5 } from "./d5.js";
import { d6 } from "./d6.js";
import { d7 } from "./d7.js";
import { pasteDiagnostics } from "../sync/attendancePaste.js";
import { agentsOf, attendanceOf, scheduleOf } from "../db/repo.js";
import { offDays } from "../db/people.js";

export function attendanceFindings(ctx: RuleContext) {
  return [d1, d2, d3, d4].flatMap((rule) => rule(ctx));
}

export function runRules(
  db: Db,
  ctx: RuleContext,
  now: string,
  preserveRoster = false,
) {
  const attendance = ctx.attendanceEnabled ? ctx.attendance : [];
  const diagnostics = pasteDiagnostics(db);
  const attendanceExclusions = db
    .prepare("SELECT code FROM attendance_exclusions")
    .pluck()
    .all() as string[];
  const departedCodes = db
    .prepare("SELECT code FROM owner_departures WHERE last_working_day < ?")
    .pluck()
    .all(ctx.today) as string[];
  const context = {
    ...ctx,
    attendance,
    attendanceExclusions,
    departedCodes,
    latestPasteCodes: diagnostics?.latestCodes,
    latestPasteDate: diagnostics?.latestDate,
  };
  const off = offDays(db);
  const findings = [
    ...(ctx.attendanceEnabled ? attendanceFindings(context) : []),
    ...(preserveRoster ? [d6, d7] : [d5, d6, d7]).flatMap((rule) =>
      rule(context),
    ),
  ].filter((row) => !off(row.code, row.date));
  for (const row of findings.filter(
    (row) =>
      row.ruleId === "D1" && row.missing.startsWith("Not in your paste since"),
  )) {
    const prior = db
      .prepare(
        "SELECT id,date FROM discrepancies WHERE code=? AND rule_id='D1' AND missing LIKE 'Not in your paste since%' AND auto_cleared=0 ORDER BY date DESC LIMIT 1",
      )
      .get(row.code) as { id: string; date: string } | undefined;
    if (prior) {
      row.id = prior.id;
      row.date = prior.date;
      row.missing = `Not in your paste since ${prior.date}`;
    }
  }
  const insert =
    db.prepare(`INSERT INTO discrepancies (id,code,date,rule_id,severity,missing,source,created_at,updated_at)
    VALUES (@id,@code,@date,@ruleId,@severity,@missing,@source,@now,@now)
    ON CONFLICT(id) DO UPDATE SET severity=excluded.severity,missing=excluded.missing,source=excluded.source,updated_at=excluded.updated_at,
    state=CASE WHEN discrepancies.auto_cleared=1 THEN 'open' ELSE discrepancies.state END,
    auto_cleared=0`);
  const clear = db.prepare(
    "UPDATE discrepancies SET auto_cleared=1,state='resolved',updated_at=? WHERE id=? AND state='open'",
  );
  const existing = db
    .prepare(
      "SELECT id,code,date,rule_id AS ruleId FROM discrepancies WHERE state='open' AND (rule_id='D5' OR date BETWEEN ? AND ?)",
    )
    .all(ctx.from, plusDays(ctx.today, 7)) as {
    id: string;
    code: string;
    date: string;
    ruleId: string;
  }[];
  const ids = new Set(findings.map((row) => row.id));
  for (const row of findings) insert.run({ ...row, now });
  const agentByCode = new Map(ctx.agents.map((agent) => [agent.code, agent]));
  for (const row of existing) {
    if (preserveRoster && row.ruleId === "D5") continue;
    if (ids.has(row.id)) continue;
    if (row.ruleId === "D5") {
      const agent = agentByCode.get(row.code);
      if (
        !ctx.scheduleMembers ||
        !agent ||
        (agent.active !== ctx.scheduleMembers.has(row.code) &&
          !departedCodes.includes(row.code))
      )
        continue;
    }
    if (row.date > ctx.today && row.ruleId !== "D6" && !off(row.code, row.date))
      continue;
    clear.run(now, row.id);
  }
  return findings.length;
}

/** Owner changes take effect immediately without fetching or syncing a source. */
export function refreshAttendanceRules(
  db: Db,
  today: string,
  enabled: boolean,
) {
  const from =
    (
      db.prepare("SELECT MIN(date) AS date FROM attendance_days").get() as {
        date: string | null;
      }
    ).date ?? today;
  runRules(
    db,
    {
      agents: agentsOf(db, today),
      attendance: attendanceOf(db, { from, to: today }),
      schedule: scheduleOf(db, { from, to: plusDays(today, 7) }),
      scheduleMembers: null,
      today,
      from,
      attendanceEnabled: enabled,
    },
    new Date().toISOString(),
    true,
  );
}
