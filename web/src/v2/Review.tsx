// Bulk actions, comments the app could not read, the activity log and reasons.
import { useState } from "react";
import type { activity, unreadComments } from "../../../server/src/v2/actions";
import { statusLabel } from "../../../server/src/db/corrections";
import { fullDate } from "../../../server/src/v2/templates";
import { api } from "../api";
import { DataTable, Empty, ErrorNotice, Section } from "../components/ui";
import { useView } from "./context";
import { useSave } from "./dialogs";
import {
  ReasonChips,
  RemindChoices,
  targetBody,
  useAct,
  type ActionTarget,
} from "./ActionMenu";

/** Acts on every ticked row at once, as one undoable step. */
export function BulkActions({
  targets,
  today,
  done,
}: {
  targets: ActionTarget[];
  today: string;
  done: () => void;
}) {
  const [step, setStep] = useState<"" | "clear" | "hide" | "remind">("");
  const { run, busy, error } = useAct();
  if (!targets.length) return null;
  async function send(
    action: string,
    list: ActionTarget[],
    text: string,
    extra: object,
  ) {
    if (
      await run(
        "/v2/actions",
        { action, targets: list.map((t) => targetBody(t)), ...extra },
        text,
      )
    ) {
      setStep("");
      done();
    }
  }
  const clearable = targets.filter(
    (t) =>
      !t.hideOnly &&
      !t.changed &&
      (t.type === "discrepancy" || (t.parts.length && t.dates.length)),
  );
  return (
    <div className="selection bulk-actions">
      <span>{targets.length} selected</span>
      <button
        type="button"
        className="secondary small"
        disabled={!clearable.length}
        onClick={() => setStep("clear")}
      >
        Not an issue
      </button>
      <button
        type="button"
        className="secondary small"
        onClick={() => setStep("hide")}
      >
        Hide
      </button>
      <button
        type="button"
        className="secondary small"
        onClick={() => setStep("remind")}
      >
        Remind me later
      </button>
      {error && <ErrorNotice>{error}</ErrorNotice>}
      {step === "clear" && (
        <ReasonChips
          busy={busy}
          choose={(reason) =>
            void send("clear", clearable, "Marked as not an issue.", {
              reason,
            })
          }
        />
      )}
      {step === "hide" && (
        <ReasonChips
          busy={busy}
          choose={(reason) => void send("hide", targets, "Hidden.", { reason })}
        />
      )}
      {step === "remind" && (
        <RemindChoices
          today={today}
          busy={busy}
          choose={(until) =>
            void send("remind", targets, "Reminder set.", { until })
          }
        />
      )}
    </div>
  );
}

export function ClearBefore() {
  const [date, setDate] = useState("");
  const [count, setCount] = useState<number | null>(null);
  const { run, busy, error } = useAct();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (count === null)
          void api<{ count: number }>("/v2/clear-before", "POST", {
            date,
            preview: true,
          }).then((result) => setCount(result.count));
        else
          void run(
            "/v2/clear-before",
            { date, preview: false },
            "Older items cleared.",
          ).then((ok) => ok && setCount(null));
      }}
    >
      <label>
        <span>Clear everything before</span>
        <input
          type="date"
          required
          value={date}
          onChange={(event) => {
            setDate(event.target.value);
            setCount(null);
          }}
        />
      </label>
      <button
        className={count ? "danger small" : "secondary small"}
        disabled={busy || count === 0}
      >
        {count === null
          ? "Count items"
          : count
            ? `Confirm: clear ${count}`
            : "Nothing to clear"}
      </button>
      {error && <ErrorNotice>{error}</ErrorNotice>}
    </form>
  );
}

export function UnreadComments() {
  const result = useView<ReturnType<typeof unreadComments>>("/v2/unread");
  const { run, busy, error } = useAct();
  if (!result.data?.length)
    return result.error ? <ErrorNotice>{result.error}</ErrorNotice> : null;
  const send = (row: { code: string; date: string }, choice: object) =>
    void run(
      "/v2/unread",
      { code: row.code, date: row.date, ...choice },
      "Saved.",
    );
  return (
    <Section
      title="Couldn't read"
      action={
        <span className="panel-note">
          {result.data.length}{" "}
          {result.data.length === 1 ? "comment" : "comments"}
        </span>
      }
    >
      {error && <ErrorNotice>{error}</ErrorNotice>}
      <ul className="unread-list panel-body">
        {result.data.map((row) => (
          <li key={row.code + row.date}>
            <strong>
              {row.name} · {fullDate(row.date)}
            </strong>
            <q>{row.comment}</q>
            <div className="action-chips">
              {row.kind === "waiver"
                ? (["late", "missing", "break"] as const).map((part) => (
                    <button
                      key={part}
                      type="button"
                      className="secondary small"
                      disabled={busy}
                      onClick={() => send(row, { waive: part })}
                    >
                      Waive {part}
                    </button>
                  ))
                : row.labels.map((label) => (
                    <button
                      key={label}
                      type="button"
                      className="secondary small"
                      disabled={busy}
                      onClick={() => send(row, { label })}
                    >
                      Use {statusLabel(label)}
                    </button>
                  ))}
              <button
                type="button"
                className="secondary small"
                disabled={busy}
                onClick={() => send(row, { ignore: true })}
              >
                Ignore
              </button>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function ActivityLog() {
  const [code, setCode] = useState("");
  const [kind, setKind] = useState("");
  const query = new URLSearchParams();
  if (code) query.set("code", code);
  if (kind) query.set("kind", kind);
  const result = useView<ReturnType<typeof activity>>(
    "/v2/activity" + (query.size ? "?" + query : ""),
  );
  const { run, busy, error } = useAct();
  const view = result.data;
  return (
    <div id="activity">
      <Section title="Activity">
        <div className="toolbar panel-toolbar">
          <label>
            <span>Agent</span>
            <select value={code} onChange={(e) => setCode(e.target.value)}>
              <option value="">Everyone</option>
              {view?.agents.map((agent) => (
                <option key={agent.code} value={agent.code}>
                  {agent.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Type</span>
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">All types</option>
              {view?.kinds.map((item) => (
                <option key={item.kind} value={item.kind}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {(error || result.error) && (
          <ErrorNotice>{error || result.error}</ErrorNotice>
        )}
        {view?.rows.length ? (
          <DataTable label="Activity">
            <thead>
              <tr>
                <th>When</th>
                <th>What</th>
                <th>Agent</th>
                <th>Day</th>
                <th>Before</th>
                <th>After</th>
                <th>Reason</th>
                <th>Undo</th>
              </tr>
            </thead>
            <tbody>
              {view.rows.map((row) => (
                <tr key={row.batch}>
                  <td className="nowrap">{fullDate(row.at.slice(0, 10))}</td>
                  <td>
                    {row.action}
                    {row.changes > 1 && ` (${row.changes})`}
                  </td>
                  <td>{row.agent}</td>
                  <td>{row.date || "—"}</td>
                  <td>{row.before}</td>
                  <td>{row.after}</td>
                  <td>{row.reason || "—"}</td>
                  <td>
                    {row.undone ? (
                      "Undone"
                    ) : (
                      <button
                        type="button"
                        className="secondary small"
                        disabled={busy}
                        onClick={() =>
                          void run(
                            "/v2/activity/undo",
                            { batch: row.batch },
                            "Undone.",
                          )
                        }
                      >
                        Undo
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        ) : (
          <Empty>{view ? "No changes yet." : "Loading activity…"}</Empty>
        )}
      </Section>
    </div>
  );
}

export function ReasonSettings() {
  const result = useView<string[]>("/v2/reasons");
  const [draft, setDraft] = useState<string | null>(null);
  const { save, busy, error } = useSave();
  const text = draft ?? result.data?.join("\n") ?? "";
  return (
    <Section title="Reason chips">
      <form
        className="record-form panel-body"
        onSubmit={(event) => {
          event.preventDefault();
          void save(
            () =>
              api("/v2/reasons", "PUT", {
                reasons: text
                  .split("\n")
                  .map((line) => line.trim())
                  .filter(Boolean),
              }),
            "Reasons saved.",
          ).then((ok) => ok && setDraft(null));
        }}
      >
        <label>
          One reason per line
          <textarea
            required
            rows={8}
            value={text}
            onChange={(event) => setDraft(event.target.value)}
          />
        </label>
        {error && <ErrorNotice>{error}</ErrorNotice>}
        <button className="secondary small" disabled={busy || draft === null}>
          Save reasons
        </button>
      </form>
    </Section>
  );
}
