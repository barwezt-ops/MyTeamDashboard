import { useState } from "react";
import { fullDate } from "../../../server/src/v2/templates";
import { api } from "../api";
import { useSave } from "./dialogs";
import { useView } from "./context";
import { LeaveDialog } from "./People";
import { ErrorNotice, Section } from "../components/ui";
export function MissingAgentActions({ code }: { code: string }) {
  const [left, setLeft] = useState(false);
  const { save, busy, error } = useSave();
  return (
    <div className="button-row">
      {error && <ErrorNotice>{error}</ErrorNotice>}
      <button
        type="button"
        className="secondary small"
        disabled={busy}
        onClick={() =>
          void save(
            () =>
              api(
                `/v2/attendance-exclusions/${encodeURIComponent(code)}`,
                "PUT",
                { excluded: true },
              ),
            "Removed from attendance review. Undo in Settings.",
          )
        }
      >
        Not in my attendance sheet
      </button>
      <button
        type="button"
        className="secondary small"
        onClick={() => setLeft(true)}
      >
        Mark as left
      </button>
      {left && (
        <LeaveDialog code={code} name={code} close={() => setLeft(false)} />
      )}
    </div>
  );
}
export function AttendanceExclusions() {
  const result = useView<{ code: string; name: string }[]>(
    "/v2/attendance-exclusions",
  );
  const { save, busy, error } = useSave();
  return (
    <Section title="Not in my attendance sheet">
      {(error || result.error) && (
        <ErrorNotice>{error || result.error}</ErrorNotice>
      )}
      <div className="panel-body">
        {result.data?.length ? (
          result.data.map((row) => (
            <p key={row.code}>
              {row.name}{" "}
              <button
                type="button"
                className="secondary small"
                disabled={busy}
                onClick={() =>
                  void save(
                    () =>
                      api(
                        `/v2/attendance-exclusions/${encodeURIComponent(row.code)}`,
                        "PUT",
                        { excluded: false },
                      ),
                    "Attendance review restored.",
                  )
                }
              >
                Undo exclusion
              </button>
            </p>
          ))
        ) : (
          <p className="quiet">No agents excluded from attendance review.</p>
        )}
      </div>
    </Section>
  );
}
export function Departures() {
  const result =
    useView<
      { code: string; name: string; lastWorkingDay: string; kind: string }[]
    >("/v2/departures");
  const { save, busy, error } = useSave();
  return (
    <Section title="Marked as left">
      {(error || result.error) && (
        <ErrorNotice>{error || result.error}</ErrorNotice>
      )}
      <div className="panel-body">
        {result.data?.length ? (
          result.data.map((row) => (
            <p key={row.code}>
              {row.name} · {row.kind} · last working day{" "}
              {fullDate(row.lastWorkingDay)}{" "}
              <button
                type="button"
                className="secondary small"
                disabled={busy}
                onClick={() =>
                  void save(
                    () =>
                      api(
                        `/v2/departures/${encodeURIComponent(row.code)}`,
                        "DELETE",
                      ),
                    "Brought back.",
                  )
                }
              >
                Bring back
              </button>
            </p>
          ))
        ) : (
          <p className="quiet">Nobody is marked as left.</p>
        )}
      </div>
    </Section>
  );
}
export function ScheduleMembers({
  members,
}: {
  members: { code: string; name: string }[];
}) {
  const { save, busy, error } = useSave();
  return (
    <div>
      {error && <ErrorNotice>{error}</ErrorNotice>}
      <details>
        <summary>Show agents</summary>
        <ul>
          {members.map((row) => (
            <li key={row.code}>
              {row.name} · {row.code}
            </li>
          ))}
        </ul>
      </details>
      <button
        type="button"
        className="secondary small"
        disabled={busy}
        onClick={() =>
          void save(
            () =>
              api("/v2/schedule-review/dismiss", "POST", {
                members: members.map((row) => row.code),
              }),
            "Hidden until the schedule list changes.",
          )
        }
      >
        Hide until list changes
      </button>
    </div>
  );
}
