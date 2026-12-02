import {
  ahtGap,
  defaultCallSettings,
  type CallComparison,
  type CallMetrics,
  type CallSettings,
  type CallVerdict,
} from "./callMetrics.js";
export const callClock = (value: number | null) => {
  if (value === null) return "\u2014";
  const seconds = Math.round(value);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
};
export const callDuration = (value: number | null) => {
  if (value === null) return "\u2014";
  const minutes = Math.round(value / 60),
    hours = Math.floor(minutes / 60),
    rest = minutes % 60;
  return hours
    ? hours + "h" + (rest ? " " + rest + "m" : "")
    : minutes + " min";
};
export const callPercent = (value: number | null) =>
  value === null ? "\u2014" : (value * 100).toFixed(1) + "%";
export function missedCallLine(missed: number, offers: number, days: number) {
  if (missed === 0) return "no missed calls";
  const daily = days ? missed / days : null;
  const frequency = offers
    ? "misses about 1 in " + Math.round(offers / missed) + " calls"
    : missed + " missed calls";
  return (
    frequency +
    " (" +
    missed +
    " so far" +
    (daily === null
      ? ""
      : daily < 1
        ? ", less than 1 a day"
        : ", ~" + Math.round(daily) + " a day") +
    ")"
  );
}
export function handleCallLine(
  aht: number | null,
  queue: number | null,
  calls: number | null,
  label: string,
) {
  if (aht === null) return "not enough phone data";
  const first = callClock(aht) + " per call";
  if (queue === null) return first;
  const { gap, extraMinutes, moreCalls } = ahtGap(aht, queue, calls);
  if (gap! >= 15)
    return (
      first +
      " vs " +
      callClock(queue) +
      " for " +
      label +
      (extraMinutes === null ? "" : ", ~" + extraMinutes + " extra min a day") +
      (moreCalls !== null && moreCalls >= 1
        ? ", room for ~" + moreCalls + " more calls"
        : "")
    );
  if (gap! <= -15) {
    const size = Math.abs(gap!);
    return (
      first +
      ", " +
      (size < 60 ? size + "s" : callClock(size)) +
      " quicker than " +
      label +
      " (" +
      callClock(queue) +
      ")"
    );
  }
  return first + ", in line with " + label + " (" + callClock(queue) + ")";
}
export function volumeCallLine(
  value: number | null,
  peers: number[],
  label: string,
) {
  if (value === null) return "not enough phone data";
  const first = value.toFixed(1) + " calls a day",
    n = peers.length,
    k = peers.filter((p) => p > value).length;
  if (!n) return first;
  const place = label === "the team" ? "on the team" : "in " + label;
  if (k === 0) return first + ", the most " + place;
  if (k === n) return first + ", the fewest " + place;
  return (
    first +
    (k >= n / 2 ? ", behind " + k : ", ahead of " + (n - k)) +
    " of " +
    n +
    " " +
    (label === "the team" ? "agents on the team" : label + " agents")
  );
}
export function breakCallLine(value: number | null, allowance: number | null) {
  if (value === null) return "not enough phone data";
  const first =
    value < 30
      ? "under 1 min break a day"
      : "~" + callDuration(value) + " break a day";
  return (
    first +
    (allowance === null
      ? ""
      : value > allowance * 60
        ? ", " +
          callDuration(value - allowance * 60) +
          " over the " +
          callDuration(allowance * 60) +
          " allowance"
        : ", within the " + callDuration(allowance * 60) + " allowance")
  );
}
export function logonCallLine(value: number | null, shift: number | null) {
  if (value === null) return "not enough phone data";
  if (shift !== null && value > shift + 3 * 3600)
    return (
      "logon looks wrong (" +
      callDuration(value) +
      " a day), likely a data issue"
    );
  return (
    "~" +
    callDuration(value) +
    " logged in a day" +
    (shift === null ? "" : " on a " + callDuration(shift) + " shift")
  );
}
export const earlyCallLine = (
  days: number,
  answered: number,
  s: CallSettings = defaultCallSettings,
) =>
  "Too early to judge: " +
  days +
  " days / " +
  answered +
  " calls of data (needs " +
  s.callMinDays +
  " days and " +
  s.callMinCalls +
  " calls)";
export const callCheckNotes = {
  missed:
    "Check first: phone/headset issues \u00b7 left in Available while away \u00b7 queue change",
  handle:
    "Check first: new or more complex queue \u00b7 system slowness \u00b7 recent training \u00b7 listen to 2 long calls",
};
export const unsetCallTargets = "Set call targets in Settings to see verdicts";
export function callLines(
  c: CallComparison,
  s: CallSettings = defaultCallSettings,
  shift: number | null = null,
) {
  const m = c.metrics;
  const line = (
    metric: string,
    text: string,
    verdict: CallVerdict = null,
    note: string | null = null,
  ) => ({
    metric,
    body: text,
    verdict,
    text: metric + (verdict ? " \u00b7 " + verdict : "") + ": " + text,
    note: verdict === "Watch" || verdict === "Needs coaching" ? note : null,
  });
  return [
    line(
      "Missed calls",
      missedCallLine(m.missed, m.offers, m.days),
      c.enough ? c.verdicts.missed : null,
      callCheckNotes.missed,
    ),
    line(
      "Handle time",
      handleCallLine(m.aht, c.queue.aht, m.callsPerDay, c.peerLabel),
      c.enough ? c.verdicts.handle : null,
      callCheckNotes.handle,
    ),
    line(
      "Volume",
      volumeCallLine(
        m.callsPerDay,
        c.peers.flatMap((p) =>
          p.metrics.callsPerDay === null ? [] : [p.metrics.callsPerDay],
        ),
        c.peerLabel,
      ),
    ),
    line("Break", breakCallLine(m.breakPerDay, s.breakAllowanceMin)),
    line("Logon", logonCallLine(m.logonPerDay, shift)),
  ];
}
export const callHeader = (c: CallComparison) =>
  c.department +
  " \u00b7 " +
  c.metrics.days +
  " days \u00b7 " +
  c.metrics.answered +
  " calls";
export const callFallbackNote = (department: string) =>
  "Only agent in " +
  department +
  " with phone data, compared with the whole team";
export function callAutoFacts(
  m: CallMetrics,
  queue: number | null,
  label: string,
  enough: boolean,
) {
  return {
    "Missed calls":
      enough && m.missed === 0
        ? "Missed calls. No missed calls this cycle."
        : enough && m.missRate !== null && m.oneIn !== null
          ? "Missed calls. " +
            m.missed +
            " missed this cycle (" +
            callPercent(m.missRate) +
            "), about 1 in " +
            m.oneIn +
            "."
          : "Missed calls.",
    "Handle time (AHT)":
      enough && m.aht !== null && queue !== null
        ? "Handle time. " +
          callClock(m.aht) +
          " per call this cycle vs " +
          callClock(queue) +
          " for " +
          label +
          "."
        : "Handle time (AHT).",
    "Call handling":
      enough && m.missRate !== null && m.aht !== null
        ? "Calls. " +
          m.answered +
          " answered, " +
          callPercent(m.missRate) +
          " missed, AHT " +
          callClock(m.aht) +
          " this cycle."
        : "Call handling.",
  };
}
