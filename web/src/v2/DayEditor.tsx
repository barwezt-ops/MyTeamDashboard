// Edits one day, a range of days, or the same days for several agents.
import { useState } from "react";
import { statusLabel } from "../../../server/src/db/corrections";
import type { StatusMapView } from "../../../server/src/v2/statusMap";
import { api, message, useApi } from "../api";
import { Modal } from "../components/design";
import { ErrorNotice } from "../components/ui";
import { useShared } from "./context";
import { partNames, type Part } from "./ActionMenu";

type Summary = {
  agents: number;
  days: number;
  changes: number;
  batch?: string;
};
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function DayEditor({
  codes,
  from,
  to,
  close,
}: {
  codes: string[];
  from: string;
  to: string;
  close: () => void;
}) {
  const [chosen, setChosen] = useState(codes);
  const [range, setRange] = useState({ from, to });
  const [label, setLabel] = useState("");
  const [half, setHalf] = useState("");
  const [waive, setWaive] = useState<Part[]>([]);
  const [shift, setShift] = useState({ start: "", end: "" });
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<Summary | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { notify, changed } = useShared();
  const team =
    useApi<{ code: string; firstName: string; active: boolean }[]>(
      "/agents?scope=mine",
    );
  const map = useApi<StatusMapView>("/v2/status-map");
  const reasons = useApi<string[]>("/v2/reasons");
  const labels =
    map.data?.entries
      .filter(([, status]) => status !== "Unknown")
      .map(([value]) => value) ?? [];
  const isHalf = (value: string) => /^(1st|2nd) half /.test(value);
  const body = {
    codes: chosen,
    from: range.from,
    to: range.to,
    ...(label ? { label } : {}),
    ...(half ? { half } : {}),
    waive,
    ...(shift.start && shift.end
      ? { shiftStart: shift.start, shiftEnd: shift.end }
      : {}),
    reason,
    note,
  };
  async function send(save: boolean) {
    setBusy(true);
    setError("");
    try {
      const result = await api<Summary>("/v2/days", "POST", {
        ...body,
        preview: !save,
      });
      if (!save) setPreview(result);
      else {
        notify("Days saved.", result.batch);
        changed();
        close();
      }
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Edit days" close={close}>
      <form
        className="record-form"
        onChange={() => setPreview(null)}
        onSubmit={(event) => {
          event.preventDefault();
          void send(!!preview);
        }}
      >
        <details className="action-checks">
          <summary>Agents: {count(chosen.length, "agent")} chosen</summary>
          {team.data
            ?.filter((agent) => agent.active || chosen.includes(agent.code))
            .map((agent) => (
              <label key={agent.code} className="check">
                <input
                  type="checkbox"
                  checked={chosen.includes(agent.code)}
                  onChange={() =>
                    setChosen(
                      chosen.includes(agent.code)
                        ? chosen.filter((c) => c !== agent.code)
                        : [...chosen, agent.code],
                    )
                  }
                />
                {agent.firstName} · {agent.code}
              </label>
            ))}
          <button
            type="button"
            className="secondary small"
            onClick={() => {
              setChosen(
                team.data?.filter((a) => a.active).map((a) => a.code) ?? [],
              );
              setPreview(null);
            }}
          >
            Choose everyone
          </button>
        </details>
        <label>
          From
          <input
            type="date"
            required
            value={range.from}
            onChange={(e) =>
              setRange({
                from: e.target.value,
                to: range.to < e.target.value ? e.target.value : range.to,
              })
            }
          />
        </label>
        <label>
          To
          <input
            type="date"
            required
            min={range.from}
            value={range.to}
            onChange={(e) => setRange({ ...range, to: e.target.value })}
          />
        </label>
        <label>
          Status
          <select value={label} onChange={(e) => setLabel(e.target.value)}>
            <option value="">Leave as it is</option>
            {labels.map((value) => (
              <option key={value} value={value}>
                {statusLabel(value)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Half-day leave
          <select value={half} onChange={(e) => setHalf(e.target.value)}>
            <option value="">None</option>
            {labels.filter(isHalf).map((value) => (
              <option key={value} value={value}>
                {statusLabel(value)}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="action-checks">
          <legend>Waive</legend>
          {(["late", "missing", "break"] as const).map((part) => (
            <label key={part} className="check">
              <input
                type="checkbox"
                checked={waive.includes(part)}
                onChange={() =>
                  setWaive(
                    waive.includes(part)
                      ? waive.filter((p) => p !== part)
                      : [...waive, part],
                  )
                }
              />
              {partNames[part]}
            </label>
          ))}
        </fieldset>
        <label>
          Real shift start
          <input
            type="time"
            value={shift.start}
            required={!!shift.end}
            onChange={(e) => setShift({ ...shift, start: e.target.value })}
          />
        </label>
        <label>
          Real shift end
          <input
            type="time"
            value={shift.end}
            required={!!shift.start}
            onChange={(e) => setShift({ ...shift, end: e.target.value })}
          />
        </label>
        <label>
          Reason
          <select value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">None</option>
            {reasons.data?.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          Note (optional)
          <textarea
            maxLength={10000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        {error && <ErrorNotice>{error}</ErrorNotice>}
        {preview && (
          <p role="status">
            {count(preview.agents, "agent")}, {count(preview.days, "day")},{" "}
            {preview.changes} change.
          </p>
        )}
        <div className="button-row">
          <button className="primary" disabled={busy || !chosen.length}>
            {preview ? "Save" : "Preview"}
          </button>
          <button type="button" className="secondary" onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}
