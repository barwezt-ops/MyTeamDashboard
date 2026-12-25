// Attendance → WFM follow-up. It prepares text to copy; nothing is sent.
import { useState } from "react";
import type { FollowupPreferences } from "../../../server/src/db/followup";
import { fullDate, shortDate } from "../../../server/src/v2/templates";
import type { WfmRequest } from "../../../server/src/v2/wfm";
import { api, message } from "../api";
import { DataTable, Empty, ErrorNotice, Section } from "../components/ui";
import { MenuList, Popover } from "../components/Popover";
import { useAct } from "./ActionMenu";
import { useShared, useView } from "./context";
import { copy, tableHtml, tableText } from "./copy";
import { useSave } from "./dialogs";
import { LoadError, Skeleton } from "./parts";

type Data = {
  today: string;
  cycles: { from: string; to: string }[];
  rows: WfmRequest[];
  finished: {
    configured: boolean;
    at: string | null;
    days: { name: string; date: string }[];
  };
};

const tone = {
  Waiting: "tag",
  "Said updated, not changed": "tag warn",
  "Answered differently": "tag warn",
  Refused: "tag warn",
  Done: "tag good",
} as const;
const keyOf = (row: WfmRequest) => row.code + "|" + row.date;

const emailOf = (rows: WfmRequest[]) => ({
  headers: [
    "Code",
    "Name",
    "Account",
    "Date",
    "Current Record",
    "Requested Update",
    "TL Comment",
  ],
  rows: rows.map((row) => [
    row.code,
    row.fullName,
    row.account,
    fullDate(row.date),
    row.current,
    row.update,
    row.comment,
  ]),
});

function FinishedTab({ finished }: { finished: Data["finished"] }) {
  const { save, busy, error } = useSave();
  if (!finished.configured) return null;
  return (
    <Section title="Finished cycle">
      <div className="panel-body">
        {error && <ErrorNotice>{error}</ErrorNotice>}
        <p>
          {finished.days.length
            ? `${finished.days.length} ${finished.days.length === 1 ? "day" : "days"} changed: ${finished.days.map((day) => `${day.name} ${shortDate(day.date)}`).join(", ")}`
            : finished.at
              ? "No days changed at the last read."
              : "Not read yet."}
        </p>
        <button
          type="button"
          className="secondary small"
          disabled={busy}
          onClick={() =>
            void save(
              () => api("/sync?job=attendance", "POST"),
              "Reading the finished cycle. Changes show here when it ends.",
            )
          }
        >
          Read finished cycle again
        </button>
      </div>
    </Section>
  );
}

export function WfmFollowup() {
  const result = useView<Data>("/v2/wfm");
  const { notify } = useShared();
  const { run, error } = useAct();
  const [cycle, setCycle] = useState("");
  // Null until the owner ticks something: Waiting rows are ticked by default.
  const [ticked, setTicked] = useState<Set<string> | null>(null);
  const [problem, setProblem] = useState("");
  const data = result.data;
  if (!data)
    return result.error ? (
      <LoadError
        title="WFM follow-up"
        error={result.error}
        retry={result.reload}
      />
    ) : (
      <Skeleton className="screen-size" label="WFM follow-up" />
    );
  const range = data.cycles.find((item) => item.from === cycle);
  const rows = data.rows.filter(
    (row) => !range || (row.date >= range.from && row.date <= range.to),
  );
  const picked =
    ticked ??
    new Set(data.rows.filter((row) => row.state === "Waiting").map(keyOf));
  const chosen = rows.filter((row) => picked.has(keyOf(row)));
  function copyText(text: string, html: string | undefined, done: string) {
    setProblem("");
    copy(text, html).then(
      () => notify(done),
      (failure) => setProblem(message(failure)),
    );
  }
  const act = (row: WfmRequest, action: string, done: string) =>
    void run(`/v2/wfm/${row.code}/${row.date}`, { action }, done);
  return (
    <>
      <div className="toolbar">
        <label>
          <span>Cycle</span>
          <select value={cycle} onChange={(e) => setCycle(e.target.value)}>
            <option value="">All cycles</option>
            {data.cycles.map((item) => (
              <option key={item.from} value={item.from}>
                {shortDate(item.from)} to {shortDate(item.to)}
              </option>
            ))}
          </select>
        </label>
        <span className="toolbar-end">
          <button
            type="button"
            className="primary small"
            disabled={!chosen.length}
            onClick={() => {
              const table = emailOf(chosen);
              copyText(
                tableText(table),
                tableHtml(table),
                `Email table copied, ${chosen.length} rows.`,
              );
            }}
          >
            Copy email ({chosen.length})
          </button>
        </span>
      </div>
      {(error || problem) && <ErrorNotice>{error || problem}</ErrorNotice>}
      <Section
        title="Requests to WFM"
        action={
          <span className="panel-note">
            Done when the sheet matches. Waiting rows are ticked.
          </span>
        }
      >
        {rows.length ? (
          <DataTable label="WFM requests">
            <thead>
              <tr>
                <th>
                  <span className="visually-hidden">Include in email</span>
                </th>
                <th>Name</th>
                <th>Date</th>
                <th>Current record</th>
                <th>Requested</th>
                <th>TL comment</th>
                <th>State</th>
                <th className="numeric">Waited</th>
                <th>
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={keyOf(row)}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Include ${row.name} ${shortDate(row.date)}`}
                      checked={picked.has(keyOf(row))}
                      onChange={() => {
                        const next = new Set(picked);
                        if (!next.delete(keyOf(row))) next.add(keyOf(row));
                        setTicked(next);
                      }}
                    />
                  </td>
                  <td className="wfm-name">{row.name}</td>
                  <td className="mono">{shortDate(row.date)}</td>
                  <td>{row.current}</td>
                  <td>{row.update}</td>
                  <td className="wfm-comment">{row.comment || "—"}</td>
                  <td>
                    <span className={tone[row.state]}>{row.state}</span>
                    {row.answer && <small> WFM: {row.answer}</small>}
                  </td>
                  <td className="numeric mono">{row.waited}d</td>
                  <td>
                    <div className="button-row wfm-actions">
                      <button
                        type="button"
                        className="secondary small"
                        aria-label={`Copy TL comment for ${row.name} ${shortDate(row.date)}`}
                        onClick={() =>
                          copyText(row.reply, undefined, "TL comment copied.")
                        }
                      >
                        Copy TL comment
                      </button>
                      <Popover
                        label={`More for ${row.name} ${shortDate(row.date)}`}
                        className="action-more"
                        button="⋯"
                      >
                        {(close) => (
                          <MenuList
                            close={close}
                            items={[
                              ...(row.state === "Done"
                                ? []
                                : [
                                    {
                                      label: "Ask again",
                                      onSelect: () =>
                                        act(row, "again", "Asked again."),
                                    },
                                    {
                                      label: "Accept WFM's version",
                                      onSelect: () =>
                                        act(
                                          row,
                                          "accept",
                                          "Accepted WFM's version.",
                                        ),
                                    },
                                  ]),
                              {
                                label: "Dismiss",
                                onSelect: () =>
                                  act(row, "dismiss", "Dismissed."),
                              },
                            ]}
                          />
                        )}
                      </Popover>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        ) : (
          <Empty>No requests to WFM.</Empty>
        )}
      </Section>
      <FinishedTab finished={data.finished} />
    </>
  );
}

export function FollowupSettings() {
  const result = useView<{ preferences: FollowupPreferences }>("/v2/wfm");
  const [draft, setDraft] = useState<Partial<FollowupPreferences>>({});
  const { save, busy, error } = useSave();
  const value = { ...result.data?.preferences, ...draft };
  const field = (
    key: "statusTemplate" | "waiveTemplate" | "shiftTemplate",
    label: string,
  ) => (
    <label>
      {label}
      <input
        required
        maxLength={500}
        value={value[key] ?? ""}
        onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
      />
    </label>
  );
  return (
    <Section title="WFM follow-up wording">
      <form
        className="panel-body record-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save(
            () => api("/v2/followup-preferences", "PUT", draft),
            "Follow-up wording saved.",
          );
        }}
      >
        {(error || result.error) && (
          <ErrorNotice>{error || result.error}</ErrorNotice>
        )}
        {field("statusTemplate", "Status change ({status})")}
        {field("waiveTemplate", "Waiver ({what})")}
        {field("shiftTemplate", "Shift change ({shift})")}
        <label>
          Days the "Closing cycle" card shows
          <input
            type="number"
            min={1}
            max={31}
            required
            value={value.closingDays ?? ""}
            onChange={(event) =>
              setDraft({ ...draft, closingDays: Number(event.target.value) })
            }
          />
        </label>
        <button
          className="secondary small"
          disabled={busy || !Object.keys(draft).length}
        >
          Save wording
        </button>
      </form>
    </Section>
  );
}
