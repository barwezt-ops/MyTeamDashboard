// Factual patterns shown as LATER items. They report what was recorded and how
// often, nothing else.
import { plusDays, weekday, weekdays } from "../parse/normalize.js";
import { isLate, isMissing, sum, type DayFacts } from "./facts.js";
import { overInTotal } from "./templates.js";

export type Pattern = { id: string; text: string; facts: string[] };

/** Recorded working days with an exceeded break, counted back from the latest. */
export function breakStreak(days: DayFacts[]) {
  const worked = days.filter((day) => day.status === "Present");
  const streak: DayFacts[] = [];
  for (let i = worked.length - 1; i >= 0 && worked[i].breakExceeded; i--)
    streak.unshift(worked[i]);
  return streak;
}

/**
 * `days` is oldest first across recent cycles. `isOff` says whether a date was
 * an OFF day for this agent.
 */
export function findPatterns(
  days: DayFacts[],
  cycle: DayFacts[],
  isOff: (date: string) => boolean,
): Pattern[] {
  const patterns: Pattern[] = [];
  const worked = days.filter((day) => day.status === "Present" || isLate(day));
  const lateDays: { day: string; hits: DayFacts[]; recent: number }[] = [];
  for (let w = 0; w < 7; w++) {
    const recent = worked.filter((day) => weekday(day.date) === w).slice(-5);
    const hits = recent.filter(isLate);
    // Show a weekday only when lateness was recorded on most recent ones.
    if (hits.length >= 3 && hits.length * 2 > recent.length)
      lateDays.push({ day: weekdays[w], hits, recent: recent.length });
  }
  // Late on most days of the week is one habit, not one item for each weekday.
  if (lateDays.length >= 3) {
    const hits = lateDays.flatMap((row) => row.hits);
    const names = lateDays.map((row) => row.day + "s");
    patterns.push({
      id: "late-most-days",
      text: `Late ${hits.length} of the last ${lateDays.reduce((sum, row) => sum + row.recent, 0)} ${names.slice(0, -1).join(", ")} and ${names.at(-1)}.`,
      facts: hits.map((day) => day.date).sort(),
    });
  } else
    for (const { day, hits, recent } of lateDays)
      patterns.push({
        id: "late-" + day.toLowerCase(),
        text: `Late ${hits.length} of the last ${recent} ${day}s.`,
        facts: hits.map((row) => row.date),
      });
  const afterOff = cycle.filter(
    (day) => isMissing(day) && isOff(plusDays(day.date, -1)),
  );
  if (afterOff.length >= 2)
    patterns.push({
      id: "missing-after-off",
      text: `Missing time ${afterOff.length === 2 ? "twice" : `${afterOff.length} times`} right after an OFF day this cycle.`,
      facts: afterOff.map((day) => day.date),
    });
  const streak = breakStreak(days);
  const total = sum(streak, "breakMinutes");
  if (streak.length >= 2)
    patterns.push({
      id: "break-streak",
      text: `Break exceeded ${streak.length} days running${
        total ? `, ${overInTotal(total)}` : ""
      }.`,
      facts: streak.map((day) => day.date),
    });
  return patterns;
}
