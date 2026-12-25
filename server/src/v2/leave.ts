// Leave taken on a recorded day, by type. Half a day counts as half.
import type { DayFacts } from "./facts.js";
import { labelOf } from "../parse/normalize.js";

export const leaveTypes = [
  "NCNS",
  "AWOL",
  "Absent",
  "Sick",
  "Casual",
  "Unpaid",
  "Annual",
] as const;
export type LeaveType = (typeof leaveTypes)[number];
/** Everything but leave that was planned. */
export const unplannedLeave = (type: LeaveType) => type !== "Annual";

export function leaveOf(
  day: DayFacts,
): { type: LeaveType; days: number; label: string } | null {
  const label = labelOf(day.effective?.halfLeave || day.raw || day.status);
  const full = (type: LeaveType) => ({ type, days: 1, label });
  if (day.absence) return full(day.absence);
  if (day.status === "Absent")
    return day.cleared?.absence ? null : full("Absent");
  if (day.status === "Sick" || day.status === "Casual") return full(day.status);
  if (day.status === "UPL") return full("Unpaid");
  if (day.status === "PTO") return full("Annual");
  const half =
    day.effective?.halfLeave || (day.status.includes("Half") ? day.status : "");
  if (!half) return null;
  const type = /upl|unpaid/i.test(half)
    ? "Unpaid"
    : /sick/i.test(half)
      ? "Sick"
      : /casual/i.test(half)
        ? "Casual"
        : "Annual";
  return { type, days: 0.5, label };
}

export function leaveTotals(days: DayFacts[], ignore: string[] = []) {
  const byType = Object.fromEntries(
    leaveTypes.map((type) => [type, 0]),
  ) as Record<LeaveType, number>;
  for (const day of days) {
    const leave = leaveOf(day);
    if (leave && !ignore.some((word) => leave.label.includes(labelOf(word))))
      byType[leave.type] += leave.days;
  }
  const total = (test: (type: LeaveType) => boolean) =>
    leaveTypes.filter(test).reduce((sum, type) => sum + byType[type], 0);
  return {
    byType,
    total: total(() => true),
    unplanned: total(unplannedLeave),
  };
}

export const leaveText = (byType: Record<LeaveType, number>) =>
  leaveTypes
    .filter((type) => byType[type])
    .map((type) => `${byType[type]} ${type}`)
    .join(", ");

export const workedDays = (days: DayFacts[]) =>
  days.filter((day) => day.status === "Present" || day.status.includes("Half"))
    .length;
