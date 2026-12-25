// Every request sent to WFM, from TL comments and from "Send to WFM", with
// whether the sheet has caught up.
import type { Config } from "../config.js";
import { commentWaivers } from "../db/corrections.js";
import type { Db } from "../db/db.js";
import { followupPreferences } from "../db/followup.js";
import { agentsOf } from "../db/repo.js";
import { statusLabels } from "../db/statusLabels.js";
import { commentLabels } from "../parse/commentStatus.js";
import { wfmAnswer } from "../parse/effectiveDay.js";
import { labelOf } from "../parse/normalize.js";
import { parseStatus } from "../parse/status.js";
import { daysApart } from "./cycle.js";
import { clockTime, duration, shortName } from "./templates.js";
import { wfmFacts } from "./wfmFacts.js";

export const wfmStates = [
  "Waiting",
  "Said updated, not changed",
  "Answered differently",
  "Refused",
  "Done",
] as const;
export type WfmState = (typeof wfmStates)[number];

type Stored = {
  code: string;
  date: string;
  requested: string;
  asked_on: string;
  prior_answer: string;
  closed: string;
};

export const partWords = {
  late: "lateness",
  missing: "missing time",
  break: "the break",
} as const;
const title = (label: string) =>
  label.replace(/\b\w/g, (letter) => letter.toUpperCase());

export function wfmRequests(db: Db, config: Config, today: string) {
  const map = statusLabels(db, config.statusMap);
  const preferences = followupPreferences(db);
  const agents = new Map(
    agentsOf(db, null)
      .filter((agent) => agent.ownerGroup === "mine")
      .map((agent) => [agent.code, agent]),
  );
  const rows = <T extends { code: string; date: string }>(sql: string) =>
    new Map(
      (db.prepare(sql).all() as T[]).map((row) => [
        row.code + "|" + row.date,
        row,
      ]),
    );
  const comments = rows<{ code: string; date: string; note: string }>(
    "SELECT code,date,note FROM attendance_sheet_comments",
  );
  const stored = rows<Stored>("SELECT * FROM wfm_requests");
  const seen = rows<{
    code: string;
    date: string;
    first_seen: string;
    original: string;
  }>("SELECT * FROM wfm_seen");
  const answers = rows<{ code: string; date: string; text: string }>(
    "SELECT code,date,wfm_comment AS text FROM attendance_row_context",
  );
  const shifts = rows<{ code: string; date: string; fields: string }>(
    "SELECT code,date,fields FROM attendance_paste_details",
  );
  return [...new Set([...comments.keys(), ...stored.keys()])]
    .flatMap((key) => {
      const [code, date] = key.split("|");
      const agent = agents.get(code);
      const own = stored.get(key);
      if (!agent || own?.closed) return [];
      const note = comments.get(key)?.note ?? "";
      const facts = wfmFacts(db, config, code, date);
      const original = seen.get(key)?.original ?? facts?.status ?? "";
      let requested = own?.requested ?? "";
      if (!requested) {
        const waivers = commentWaivers(note);
        const parts = (["late", "missing", "break"] as const).filter(
          (part) => waivers?.[part],
        );
        // A comment that only repeats the status asks for nothing.
        const before = parseStatus(original, map).status;
        const labels = commentLabels(note, map).filter(
          (label) => label !== labelOf(original) && map[label] !== before,
        );
        if (parts.length) requested = "waive:" + parts.join(",");
        else if (labels.length === 1) requested = "status:" + labels[0];
        else return [];
      }
      const [kind, value] = [
        requested.slice(0, requested.indexOf(":")),
        requested.slice(requested.indexOf(":") + 1),
      ];
      const current = facts?.status ?? "";
      const parts = value.split(",") as (keyof typeof partWords)[];
      let matched = false;
      let update = "";
      let template = "";
      if (kind === "status") {
        matched =
          !!current &&
          (labelOf(current) === value ||
            parseStatus(current, map).status === map[value]);
        update = title(value);
        template = preferences.statusTemplate.replace("{status}", update);
      } else if (kind === "waive") {
        matched = !!facts && parts.every((part) => !facts[part]);
        const what = parts.map((part) => partWords[part]).join(" and ");
        update = "Waive " + what;
        template = preferences.waiveTemplate.replace("{what}", what);
      } else {
        const [start, end] = value.split("-");
        const listed = String(
          JSON.parse(shifts.get(key)?.fields ?? "{}").scheduledShift ?? "",
        );
        matched = parseStatus(listed, {}).shiftStart === start;
        const spoken = `${clockTime(start)} to ${clockTime(end)}`;
        update = "Shift " + spoken;
        template = preferences.shiftTemplate.replace("{shift}", spoken);
      }
      const text = answers.get(key)?.text ?? "";
      // An answer already there when the owner asked again does not count.
      const answer =
        own?.prior_answer && own.prior_answer === text
          ? "Waiting"
          : wfmAnswer(text);
      const state: WfmState = matched
        ? "Done"
        : answer === "Refused"
          ? "Refused"
          : answer === "Waiting"
            ? current && original && current !== original
              ? "Answered differently"
              : "Waiting"
            : /updated|done|fixed|changed|approved|adjusted/i.test(text)
              ? "Said updated, not changed"
              : "Answered differently";
      const askedOn = own?.asked_on ?? seen.get(key)?.first_seen ?? today;
      const record = [
        current || "No record",
        facts?.late ? `Late ${duration(facts.late)}` : "",
        facts?.missing ? `Missing ${duration(facts.missing)}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      return [
        {
          code,
          date,
          name: shortName(agent),
          fullName: agent.fullName || agent.firstName,
          account: agent.account ?? "",
          current: record,
          update,
          comment: note,
          answer: text,
          state,
          askedOn,
          waited: Math.max(0, daysApart(askedOn, today)),
          reply: template,
          requested,
        },
      ];
    })
    .sort(
      // What still needs a chase comes first, then the newest day.
      (a, b) =>
        Number(a.state === "Done") - Number(b.state === "Done") ||
        b.date.localeCompare(a.date) ||
        a.name.localeCompare(b.name),
    );
}
export type WfmRequest = ReturnType<typeof wfmRequests>[number];
