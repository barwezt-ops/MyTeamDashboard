import {
  clockTime,
  duration,
  minutes,
  shortDate,
} from "../../../server/src/v2/templates";

/** Plain words for the review rules. */
export const ruleNames: Record<string, string> = {
  D1: "No attendance record",
  D2: "Absent on a scheduled day",
  D3: "Worked on a day off",
  D4: "Missing time",
  D5: "Not on the schedule",
  D6: "Schedule unclear",
  D7: "Back from leave",
};

const absences: Record<string, string> = {
  PTO: "annual leave",
  Annual: "annual leave",
  UPL: "unpaid leave",
  Sick: "sick leave",
  Casual: "casual leave",
};
const absence = (status: string) => absences[status] ?? status.toLowerCase();

/** What the item says in plain words. Anything unexpected is shown as it is. */
export function itemText(rule: string, missing: string) {
  const spent = minutes(missing);
  if (rule === "D4" && spent !== null) return `${duration(spent)} missing`;
  const planned = /^Schedule shows (\d\d:\d\d), attendance shows (.+)$/.exec(
    missing,
  );
  if (planned)
    return `Planned ${clockTime(planned[1])}, recorded as ${absence(planned[2])}`;
  const back = /^Confirm return \(was (.+) yesterday\)$/.exec(missing);
  if (back) return `Confirm the return from ${absence(back[1])}`;
  return missing.replace(/\d{4}-\d\d-\d\d/g, (date) => shortDate(date));
}
