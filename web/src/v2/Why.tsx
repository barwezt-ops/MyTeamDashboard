import { useState } from "react";
import { api } from "../api";
import { fullDate } from "../../../server/src/v2/templates";
import { ErrorNotice } from "../components/ui";
import type { Decision } from "../../../server/src/parse/effectiveDay";
type Facts = {
  date: string;
  wfmStatus: string;
  leave: string;
  tlComment: string;
  wfmAnswer: string;
  wfmMissing: string;
  wfmLateness: string;
  schedule: string;
  override: string;
  decision: Decision | null;
};
export function Why({ code, dates }: { code: string; dates: string[] }) {
  const [facts, setFacts] = useState<Facts[] | null>(null);
  const [error, setError] = useState("");
  if (!dates.length) return null;
  return (
    <details
      className="why"
      onToggle={(event) => {
        if (event.currentTarget.open && !facts)
          void Promise.all(
            dates.map((date) =>
              api<Facts>(`/v2/why/${encodeURIComponent(code)}/${date}`),
            ),
          )
            .then(setFacts)
            .catch(() => setError("Could not load the day facts."));
      }}
    >
      <summary>Why?</summary>
      {error && <ErrorNotice>{error}</ErrorNotice>}
      {facts?.map((row) => (
        <dl className="day-details" key={row.date}>
          {Object.entries({
            Date: fullDate(row.date),
            "WFM status": row.wfmStatus,
            "Leave column": row.leave,
            "TL comment": row.tlComment,
            "WFM answer": row.wfmAnswer,
            "WFM lateness": row.wfmLateness,
            "WFM missing": row.wfmMissing,
            Schedule: row.schedule,
            "My override": row.override,
            Decision: row.decision
              ? `${row.decision.reason} · ${row.decision.answer} (rule ${row.decision.rule})`
              : "No recorded attendance day; roster/schedule facts",
          })
            // Empty cells say nothing, so only what is recorded is listed.
            .filter(([, value]) => value && value !== "None")
            .map(([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{value}</dd>
              </div>
            ))}
        </dl>
      ))}
      {!dates.length && (
        <p className="quiet">
          This flag uses the facts shown above rather than a recorded attendance
          day.
        </p>
      )}
    </details>
  );
}
