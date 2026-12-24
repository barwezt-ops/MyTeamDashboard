// Working days where the attendance paste has nothing, or fewer people than the
// day before, so silence is never read as a clean day.
import type { Db } from "../db/db.js";
import { offDays } from "../db/people.js";
import { agentsOf, scheduleOf } from "../db/repo.js";
import { plusDays } from "../parse/normalize.js";
import { datesBetween } from "./cycle.js";
import { shortDate, shortName } from "./templates.js";

export function attendanceGaps(
  db: Db,
  range: { from: string; to: string },
  today: string,
) {
  const team = agentsOf(db, today).filter(
    (agent) => agent.ownerGroup === "mine" && agent.active,
  );
  const names = new Map(
    team.map((agent) => [
      agent.code,
      agent.firstName ? shortName(agent) : agent.code,
    ]),
  );
  const first = db
    .prepare("SELECT MIN(date) FROM attendance_days")
    .pluck()
    .get() as string | null;
  if (!first) return [];
  const last = [range.to, plusDays(today, -1)].sort()[0];
  const rows = db
    .prepare("SELECT code,date FROM attendance_days WHERE date BETWEEN ? AND ?")
    .all(plusDays(range.from, -7), last) as { code: string; date: string }[];
  const present = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!names.has(row.code)) continue;
    const set = present.get(row.date) ?? new Set<string>();
    present.set(row.date, set.add(row.code));
  }
  const planned = scheduleOf(db, range).filter(
    (row) => names.has(row.code) && row.status === "Scheduled",
  );
  const off = offDays(db);
  const gaps: { date: string; text: string }[] = [];
  let before = [...present]
    .filter(([date]) => date < range.from)
    .sort(([a], [b]) => a.localeCompare(b))
    .at(-1)?.[1];
  for (const date of datesBetween(range.from, last)) {
    if (date < first) continue;
    const here = present.get(date);
    if (!here) {
      if (planned.some((row) => row.date === date && !off(row.code, date)))
        gaps.push({ date, text: `No attendance for ${shortDate(date)}` });
      continue;
    }
    const missing = [...(before ?? [])].filter(
      (code) => !here.has(code) && !off(code, date),
    );
    // Keep asking until they are back, not only on the first day.
    if (missing.length)
      gaps.push({
        date,
        text: `${shortDate(date)}: no row for ${missing
          .map((code) => names.get(code)!)
          .sort()
          .join(", ")}`,
      });
    before = new Set([...here, ...missing]);
  }
  return gaps;
}
