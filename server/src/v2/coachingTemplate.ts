import { plusDays } from "../parse/normalize.js";

export const coachingLists = {
  objective: ["Conformance", "Performance", "Quality", "Behaviour"],
  couldBeBetter: [
    "Punctuality",
    "Missing time",
    "Break exceeding",
    "Break violation (first/last 30 min)",
    "Roaming without break",
    "Absence / NCNS",
    "TE routing errors",
    "Booking errors (provider/age rules)",
    "Call handling",
    "Ownership",
    "Applying past coaching",
  ],
  wentWell: [
    "Acknowledgement and ownership",
    "Open to feedback",
    "Strong KPI/QA results",
    "Accountability",
    "Consistency",
  ],
  actionItems: [
    "Arrive before shift start so you are logged in and ready on time",
    "Let me know in advance if anything may affect your start time",
    "Check the SOP or ask an SME or me before acting when unsure",
    "Zero lateness or missing incidents until the follow-up date",
    "Stay within the allowed lateness grace incidents for the full cycle",
    "Take a break only at the scheduled time",
  ],
  support: [
    "None at this time. Will reach out to me if anything comes up.",
    "Refresher session with L&D",
    "SME session",
    "Shadowing an SME",
  ],
  expectations: [
    "0 late incidents moving forward",
    "No repeat errors moving forward. Work will be spot-checked",
    "Any repeat will be followed up with another coaching session",
    "Any repeat may lead to an action plan",
  ],
};
export const topicReason = (topic: string) => {
  const i = coachingLists.couldBeBetter.indexOf(topic);
  return i < 0 ? null : i < 6 ? "attendance" : i < 9 ? "quality" : "behaviour";
};
export const topicMeasure = (topic: string) =>
  topic === "Punctuality"
    ? "lateness"
    : topic === "Missing time"
      ? "missing"
      : topic === "Break exceeding"
        ? "breaks"
        : null;
export const followUpDate = (date: string, days: number) =>
  date ? plusDays(date, days) : "";
export const coachingDate = (date: string) => {
  const [year, month, day] = date.split("-");
  return month + "/" + day + "/" + year;
};
export const followUpPrefill = (date: string, items: string) =>
  "This is a follow-up to our coaching on " +
  coachingDate(date) +
  ", where the goal was: " +
  items +
  ".";
/** Remove only an exact, untouched generated line. Edited prose belongs to the owner. */
export const removeFact = (text: string, fact: string) =>
  text
    .split("\n")
    .filter((line) => line !== fact)
    .join("\n");
