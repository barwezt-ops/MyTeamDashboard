import { coachingDate } from "./coachingTemplate.js";

type EmailRecord = {
  date: string;
  wentWell: string | null;
  couldBeBetter: string | null;
  actionItems: string[] | null;
  support: string | null;
  expectations: string | null;
  followUpDate: string | null;
  whatWasSaid: string;
  whatHappened: string;
  nextStep: string;
};
const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
/** Built only on demand; coaching emails are never stored or logged. */
export function coachingEmail(
  agent: { name: string; code: string; account: string },
  row: EmailRecord,
) {
  const name = agent.name.trim(),
    words = name.split(/\s+/);
  const subject =
    "Coaching Session Summary - " +
    words.slice(0, 2).join(" ") +
    " - " +
    agent.code +
    " - " +
    coachingDate(row.date).slice(0, 5);
  const rows = [
    ["Coachee Name", name + " (" + agent.code + ")"],
    ["Coaching Date", coachingDate(row.date)],
    ["Account", agent.account.trim()],
    ["What went well", row.wentWell ?? row.whatWasSaid],
    ["What could be better", row.couldBeBetter ?? row.whatHappened],
    [
      "Action Items",
      (row.actionItems ?? [row.nextStep])
        .map((item, i) => i + 1 + ". " + item)
        .join("\n"),
    ],
    ["Support needed", row.support ?? ""],
    ["Expectations", row.expectations ?? ""],
    [
      "Follow up Date",
      row.followUpDate ? coachingDate(row.followUpDate) : "\u2014",
    ],
  ];
  const greeting = "Hi " + words[0] + ",";
  const intro = "Please see below a summary of our coaching session.";
  const text = [
    greeting,
    "",
    intro,
    "",
    "Coaching Template",
    ...rows.map(([key, value]) => key + "\t" + value),
    "",
    "Best regards,",
  ].join("\n");
  const html =
    "<p>" +
    escape(greeting) +
    "</p><p>" +
    intro +
    '</p><p>Coaching Template</p><table style="border-collapse:collapse">' +
    rows
      .map(
        (cells) =>
          "<tr>" +
          cells
            .map(
              (cell) =>
                '<td style="border:1px solid;padding:4px">' +
                escape(cell).replace(/\n/g, "<br>") +
                "</td>",
            )
            .join("") +
          "</tr>",
      )
      .join("") +
    "</table><p>Best regards,</p>";
  return { subject, text, html, rows, greeting, intro };
}
