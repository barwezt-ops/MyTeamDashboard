import { phoneRange } from "../../server/src/v2/calls";
import { coachingCycle, localDate } from "../../server/src/parse/normalize";
import { mtdMismatch, shortDate } from "../../server/src/v2/templates";
import type { SyncStatus } from "../../server/src/api/dto";
import { mtdNotPasted } from "../../server/src/api/dto";

export const avatarPalette = [
  "#E4C9A8",
  "#C9DFD0",
  "#C3D0E6",
  "#EBC3B6",
  "#D8CFE8",
  "#E9DDA9",
  "#BFDAD6",
];
export function avatarColor(code: string) {
  return avatarPalette[
    [...code].reduce((sum, char) => sum + char.charCodeAt(0), 0) %
      avatarPalette.length
  ];
}
const age = (stamp: string, now: number) => {
  const minutes = Math.max(0, Math.floor((now - Date.parse(stamp)) / 60000));
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / 1440)} days ago`;
};

/**
 * The freshness line shown on every page. "bad" means a sync failed and
 * "waiting" means a source is stale or has not arrived.
 */
export function freshness(status: SyncStatus, now = Date.now()) {
  const parts: string[] = [];
  let stale = false;
  const through = status.attendanceThrough;
  const attendanceOn = status.sources.some(
    (source) => source.job === "attendance" && source.enabled,
  );
  if (through) {
    const day = shortDate(through);
    parts.push(
      status.mtdSyncedOn && !status.mtdMissing
        ? `Attendance & MTD through ${day}`
        : status.mtdMissing
          ? `Attendance through ${day}`
          : `Attendance through ${day} · MTD not imported`,
    );
    const yesterday = new Date(Date.parse(status.date) - 86400000)
      .toISOString()
      .slice(0, 10);
    if (attendanceOn && through < yesterday) stale = true;
  } else {
    parts.push("Attendance not imported");
    if (attendanceOn) stale = true;
  }
  const gaps = status.missingDays ?? [];
  if (gaps.length) {
    parts.push(
      ...gaps.slice(-2).map((gap) => gap.text),
      ...(gaps.length > 2 ? [`and ${gaps.length - 2} more days`] : []),
    );
    stale = true;
  }
  if (status.mtdMissing) {
    parts.push(status.mtdMessage ?? mtdNotPasted);
    stale = true;
  }
  if (status.mtdMismatch?.length) {
    parts.push(mtdMismatch(status.mtdMismatch.length));
    stale = true;
  }
  if (status.sources.some((source) => source.job === "qa")) {
    const qa = status.jobs.qa?.lastSuccessAt;
    parts.push(qa ? `QA synced ${age(qa, now)}` : "QA not synced yet");
    if (!qa) stale = true;
  } else parts.push("QA not connected");
  if (
    status.sources.some(
      (source) => source.job === "breakViolations" && source.enabled,
    )
  ) {
    const last = status.jobs.breakViolations?.lastSuccessAt;
    parts.push(
      last
        ? "Breaks & roaming synced " + age(last, now)
        : "Breaks & roaming not synced yet",
    );
    if (!last) stale = true;
    const warnings =
      status.jobs.breakViolations?.lastRun?.warnings.filter(
        (warning) => !warning.startsWith("INFO:"),
      ) ?? [];
    if (warnings.length) {
      parts.push(
        "Breaks & roaming: " +
          warnings.length +
          " source warnings (see Settings)",
      );
      stale = true;
    }
  }
  if (
    status.sources.some(
      (source) => source.job === "callStats" && source.enabled,
    )
  ) {
    const last = status.jobs.callStats?.lastSuccessAt;
    parts.push(phoneRange(status.phoneRange));
    parts.push(
      last
        ? "Phone data synced " + age(last, now)
        : "Phone data not synced yet",
    );
    const warnings = status.jobs.callStats?.lastRun?.warnings ?? [];
    if (warnings.length)
      parts.push(
        "Phone data: " + warnings.length + " source warnings (see Settings)",
      );
    if (!last || warnings.length) stale = true;
  }
  const roster = status.jobs.roster?.lastSuccessAt;
  if (!roster) {
    parts.unshift("Awaiting first sync");
    stale = true;
  } else if (now - Date.parse(roster) > 7 * 86400000) {
    parts.unshift("Roster " + age(roster, now).replace(" ago", " old"));
    stale = true;
  }
  if (status.attendanceStale) {
    parts.unshift("Attendance paste is stale");
    stale = true;
  }
  const failed = Object.values(status.jobs).some(
    (job) => job.lastRun?.ok === false,
  );
  if (failed) parts.unshift("Last sync failed");
  if (status.running) parts.unshift(`Syncing ${status.running}`);
  const headline = status.running
    ? `Syncing ${status.running}`
    : failed
      ? "Last sync failed"
      : through
        ? `Results through ${shortDate(through)}`
        : roster
          ? "No attendance yet"
          : "Awaiting first sync";
  return {
    tone: failed ? "bad" : stale || status.running ? "waiting" : "good",
    text: parts.join(" · "),
    /** What the header shows. The parts open under it. */
    headline,
    parts,
  };
}

export function cairoHeader(now: Date, firstName: string, startDay = 21) {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Cairo",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(now),
  );
  const date = localDate("Africa/Cairo", now);
  const cycle = coachingCycle(date, startDay);
  const elapsed = (Date.parse(date) - Date.parse(cycle.from)) / 86400000 + 1;
  const days = (Date.parse(cycle.to) - Date.parse(cycle.from)) / 86400000 + 1;
  return {
    greeting: `Good ${hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}, ${firstName}.`,
    eyebrow: `${new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", weekday: "long" }).format(now)} ${shortDate(date)} · Cycle day ${elapsed} of ${days}`,
  };
}
