// Before payroll: what the owner counts for each person, next to what WFM still
// shows. Payroll works from WFM's sheet, so every difference is a likely dispute.
import type { Config } from "../config.js";
import type { Db } from "../db/db.js";
import { within } from "./cycle.js";
import type { DashboardData } from "./data.js";
import { attendanceLabel } from "../db/corrections.js";
import { cycleAgents, recordedDaysOf } from "./kpi.js";
import { leaveText, leaveTotals, workedDays } from "./leave.js";
import { labelOf } from "../parse/normalize.js";
import { duration, fullDate, shortName } from "./templates.js";
import { wfmRequests } from "./wfm.js";
import { wfmFacts } from "./wfmFacts.js";

const counted = ["late", "missing", "break"] as const;
const words = { late: "late", missing: "missing", break: "break" } as const;

export function payrollView(db: Db, config: Config, data: DashboardData) {
  const requests = new Map(
    wfmRequests(db, config, data.today)
      .filter((row) => within(row.date, data.cycle))
      .map((row) => [row.code + "|" + row.date, row]),
  );
  const rows = cycleAgents(data).map((agent) => {
    const days = recordedDaysOf(agent);
    const own = { late: 0, missing: 0, break: 0 };
    const wfm = { late: 0, missing: 0, break: 0 };
    const open = days.flatMap((day) => {
      const ours = {
        late: day.late ?? 0,
        missing: day.missing ?? 0,
        break: day.breakExceeded ? (day.breakMinutes ?? 0) : 0,
      };
      // Only a day somebody changed can differ from the source.
      const theirs =
        day.correction || day.cleared || day.effective?.halfLeave
          ? (wfmFacts(db, config, agent.code, day.date) ?? {
              ...ours,
              status: day.raw,
            })
          : { ...ours, status: day.raw };
      for (const key of counted) {
        own[key] += ours[key];
        wfm[key] += theirs[key];
      }
      const request = requests.get(agent.code + "|" + day.date);
      const parts = counted
        .filter((key) => Math.round(theirs[key]) > Math.round(ours[key]))
        .map((key) => `${duration(theirs[key])} ${words[key]}`);
      const corrected =
        day.correction?.state === "corrected" &&
        labelOf(theirs.status) !== labelOf(day.raw);
      if (
        request?.state === "Done" ||
        (!request && !parts.length && !corrected)
      )
        return [];
      return [
        {
          date: day.date,
          wfm: [theirs.status, ...parts].filter(Boolean).join(", "),
          yours:
            request?.update ??
            (corrected
              ? attendanceLabel({ raw: day.raw, status: day.status })
              : "Not an issue"),
          state: request?.state ?? ("Not sent to WFM" as const),
        },
      ];
    });
    const { byType } = leaveTotals(days);
    return {
      code: agent.code,
      name: shortName(agent),
      fullName: agent.fullName || agent.firstName,
      account: agent.account,
      gone: !agent.active || !!agent.left,
      worked: workedDays(days),
      lateCount: agent.counts.lateCount,
      own,
      wfm,
      leave: leaveText(byType),
      open,
    };
  });
  const cell = (row: (typeof rows)[number], key: (typeof counted)[number]) =>
    row.own[key] ? duration(row.own[key]) : "";
  return {
    rows,
    /** For the owner to copy. Comments never leave the app. */
    table: {
      headers: [
        "Code",
        "Name",
        "Account",
        "Days worked",
        "Late",
        "Late time",
        "Missing",
        "Breaks over",
        "Leave",
        "Not fixed by WFM",
      ],
      rows: rows.map((row) => [
        row.code,
        row.fullName,
        row.account,
        String(row.worked),
        String(row.lateCount),
        cell(row, "late"),
        cell(row, "missing"),
        cell(row, "break"),
        row.leave,
        String(row.open.length),
      ]),
    },
    openTable: {
      headers: [
        "Code",
        "Name",
        "Date",
        "WFM sheet shows",
        "Should be",
        "WFM status",
      ],
      rows: rows.flatMap((row) =>
        row.open.map((day) => [
          row.code,
          row.fullName,
          fullDate(day.date),
          day.wfm,
          day.yours,
          day.state,
        ]),
      ),
    },
  };
}
export type PayrollView = ReturnType<typeof payrollView>;
