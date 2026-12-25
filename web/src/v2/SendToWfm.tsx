// "Send to WFM": adds one day to the follow-up list.
import { useState, type FormEvent } from "react";
import { Modal } from "../components/design";
import { ErrorNotice } from "../components/ui";
import type { StatusMapView } from "../../../server/src/v2/statusMap";
import { useApi } from "../api";
import { useAct } from "./ActionMenu";

export function SendToWfm({
  code,
  name,
  dates,
  today,
  close,
}: {
  code: string;
  name: string;
  dates: string[];
  today: string;
  close: () => void;
}) {
  const [date, setDate] = useState(dates[0] ?? today);
  const [kind, setKind] = useState<"status" | "waive" | "shift">("status");
  const [status, setStatus] = useState("");
  const [part, setPart] = useState("late");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const map = useApi<StatusMapView>("/v2/status-map");
  const { run, busy, error } = useAct();
  async function send(event: FormEvent) {
    event.preventDefault();
    const requested =
      kind === "status"
        ? `status:${status.trim().toLowerCase()}`
        : kind === "waive"
          ? `waive:${part}`
          : `shift:${start}-${end}`;
    if (
      await run("/v2/wfm", { code, date, requested }, "Added to WFM follow-up.")
    )
      close();
  }
  return (
    <Modal title="Send to WFM" close={close}>
      <form className="record-form" onSubmit={send}>
        <p>
          <strong>{name}</strong> · added to your follow-up list. Nothing is
          sent.
        </p>
        {error && <ErrorNotice>{error}</ErrorNotice>}
        <label>
          Date
          <input
            type="date"
            required
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
        <label>
          Request
          <select
            value={kind}
            onChange={(event) => setKind(event.target.value as typeof kind)}
          >
            <option value="status">Change the status</option>
            <option value="waive">Waive</option>
            <option value="shift">Fix the shift</option>
          </select>
        </label>
        {kind === "status" && (
          <label>
            Status
            <input
              required
              list="wfm-statuses"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            />
            <datalist id="wfm-statuses">
              {(map.data?.entries ?? []).map(([label]) => (
                <option key={label} value={label} />
              ))}
            </datalist>
          </label>
        )}
        {kind === "waive" && (
          <label>
            Waive
            <select
              value={part}
              onChange={(event) => setPart(event.target.value)}
            >
              <option value="late">Lateness</option>
              <option value="missing">Missing time</option>
              <option value="break">Break</option>
              <option value="late,missing">Lateness and missing time</option>
            </select>
          </label>
        )}
        {kind === "shift" &&
          (
            [
              ["Shift start", start, setStart],
              ["Shift end", end, setEnd],
            ] as const
          ).map(([label, value, set]) => (
            <label key={label}>
              {label}
              <input
                type="time"
                required
                value={value}
                onChange={(event) => set(event.target.value)}
              />
            </label>
          ))}
        <button className="primary" disabled={busy}>
          Add to follow-up
        </button>
      </form>
    </Modal>
  );
}
