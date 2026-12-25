// "Closing {month} cycle": what is still open from the cycle that just ended.
import type { Config } from "../config.js";
import type { Db } from "../db/db.js";
import { followupPreferences } from "../db/followup.js";
import { departuresOf } from "../db/people.js";
import { openItems } from "./actions.js";
import { daysApart, datesBetween, within } from "./cycle.js";
import type { DashboardData } from "./data.js";
import { shortDate, shortName } from "./templates.js";
import { wfmRequests } from "./wfm.js";

const month = (date: string) =>
  new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" }).format(
    new Date(date),
  );

export function closingCard(db: Db, config: Config, data: DashboardData) {
  const { today, cycle, prior } = data;
  const { closingDays, closedCycle } = followupPreferences(db);
  if (daysApart(cycle.from, today) >= closingDays || closedCycle === cycle.from)
    return null;
  const recorded = new Set(
    db
      .prepare(
        "SELECT DISTINCT d.date FROM attendance_days d JOIN agents a ON a.code=d.code WHERE a.owner_group='mine' AND d.date BETWEEN ? AND ?",
      )
      .pluck()
      .all(prior.from, prior.to) as string[],
  );
  // Nothing to close before the app had any attendance.
  if (!recorded.size) return null;
  const departures = departuresOf(db);
  return {
    // A cycle is named for the month it ends in.
    title: `Closing ${month(prior.to)} cycle`,
    from: prior.from,
    discrepancies: openItems(db, today).filter((row) => within(row.date, prior))
      .length,
    requests: wfmRequests(db, config, today).filter(
      (row) => within(row.date, prior) && row.state !== "Done",
    ).length,
    missingDays: datesBetween(prior.from, prior.to)
      .filter((date) => !recorded.has(date))
      .map(shortDate),
    leavers: data.agents
      .filter((agent) => {
        const left = departures.get(agent.code);
        return !!left && within(left.date, prior);
      })
      .map(shortName),
    joiners: data.agents
      .filter((agent) => agent.hireDate && within(agent.hireDate, prior))
      .map(shortName),
  };
}
