import {
  dateAllowed,
  dayKey,
  finding,
  skip,
  sourceIndex,
  type RuleContext,
} from "./context.js";
export function d1(ctx: RuleContext) {
  const byKey = sourceIndex(ctx.attendance);
  const dates = new Set(ctx.attendance.map((row) => row.date));
  const latest = ctx.latestPasteDate ?? [...dates].sort().at(-1);
  const codes = new Set(
    ctx.latestPasteCodes ?? ctx.attendance.map((row) => row.code),
  );
  const absent = new Set(
    latest
      ? ctx.agents
          .filter(
            (agent) =>
              agent.active &&
              !codes.has(agent.code) &&
              !ctx.attendanceExclusions?.includes(agent.code) &&
              (!agent.hireDate || agent.hireDate <= latest),
          )
          .map((agent) => agent.code)
      : [],
  );
  const missingAgents = [...absent].map((code) =>
    finding(
      code,
      latest!,
      "D1",
      `Not in your paste since ${latest}`,
      "attendance",
    ),
  );
  return [
    ...missingAgents,
    ...ctx.schedule.flatMap((row) => {
      const actual = byKey.get(dayKey(row.code, row.date));
      return !absent.has(row.code) &&
        !ctx.attendanceExclusions?.includes(row.code) &&
        dateAllowed(ctx, row.date) &&
        dates.has(row.date) &&
        row.status === "Scheduled" &&
        ctx.agents.some((agent) => agent.code === row.code && agent.active) &&
        !skip(row, actual) &&
        !actual?.raw.trim()
        ? [
            finding(
              row.code,
              row.date,
              "D1",
              "No attendance record",
              "attendance",
            ),
          ]
        : [];
    }),
  ];
}
