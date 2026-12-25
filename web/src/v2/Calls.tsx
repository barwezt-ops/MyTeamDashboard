import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import type { ProfileView } from "../../../server/src/v2/profile";
import type { CallPeriod } from "../../../server/src/v2/callMetrics";
import { fullDate } from "../../../server/src/v2/templates";
import { Section, DataTable, Empty } from "../components/ui";
const tones = { "Needs coaching": "bad", Watch: "warn", "On track": "good" };
export function Calls({ calls }: { calls: ProfileView["calls"] }) {
  const section = useRef<HTMLDivElement>(null),
    { hash } = useLocation();
  const any = Object.values(calls).some((view) => view.hasData);
  useEffect(() => {
    if (hash === "#calls") section.current?.scrollIntoView();
  }, [hash]);
  // Start on the newest period that has calls in it.
  const [period, setPeriod] = useState<CallPeriod>(
      () =>
        (["this", "seven", "last"] as const).find(
          (key) => calls[key].hasData,
        ) ?? "this",
    ),
    view = calls[period];
  return (
    <div id="calls" ref={section}>
      <Section
        title="Calls"
        action={
          any ? (
            <label className="inline-field">
              <select
                aria-label="Calls period"
                value={period}
                onChange={(e) => setPeriod(e.target.value as CallPeriod)}
              >
                <option value="this">This cycle</option>
                <option value="last">Last cycle</option>
                <option value="seven">Last 7 days</option>
              </select>
            </label>
          ) : undefined
        }
      >
        {!view.hasData ? (
          <Empty>No phone data yet (not on the dialer)</Empty>
        ) : (
          <div className="panel-body call-insights">
            <p className="department-label">{view.header}</p>
            {view.early && <p>{view.early}</p>}
            <ul className="facts">
              {view.lines.map((line) => (
                <li key={line.metric}>
                  {line.verdict ? (
                    <>
                      {line.metric}
                      {" \u00b7 "}
                      <span className={"call-verdict " + tones[line.verdict]}>
                        {line.verdict}
                      </span>
                      {": " + line.body}
                    </>
                  ) : (
                    line.text
                  )}
                  {line.note && (
                    <small className="quiet call-note">{line.note}</small>
                  )}
                </li>
              ))}
            </ul>
            {view.notes.map((note) => (
              <p className="quiet call-note" key={note}>
                {note}
              </p>
            ))}
            <details>
              <summary>The numbers</summary>
              <dl className="scorecard">
                {view.values.map((r) => (
                  <div key={r.label}>
                    <dt>{r.label}</dt>
                    <dd>
                      <strong>{r.value}</strong>
                      {r.queue !== null && (
                        <small>
                          {view.peerLabel}: {r.queue}
                        </small>
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            </details>
            <details>
              <summary>Daily log</summary>
              <DataTable label="Daily call log">
                <thead>
                  <tr>
                    {[
                      "Date",
                      "Answered",
                      "Missed",
                      "Miss %",
                      "AHT",
                      "Break",
                      "Logon",
                      "Flag",
                    ].map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {view.days.map((r) => (
                    <tr key={r.date}>
                      <td className="nowrap">{fullDate(r.date)}</td>
                      <td>{r.answered}</td>
                      <td>{r.missed}</td>
                      <td>{r.missRate}</td>
                      <td>{r.aht}</td>
                      <td>{r.break}</td>
                      <td>{r.logon}</td>
                      <td>{r.flag}</td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </details>
          </div>
        )}
      </Section>
    </div>
  );
}
