// "Fix the shift": the owner's shift replaces WFM's for one day.
import { useState, type FormEvent } from "react";
import { shortDate } from "../../../server/src/v2/templates";
import { Modal } from "../components/design";
import { ErrorNotice } from "../components/ui";
import { useAct } from "./ActionMenu";

export function WrongShift({
  code,
  name,
  worked,
}: {
  code: string;
  name: string;
  worked: { date: string; start: string; end: string };
}) {
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState(worked.start);
  const [end, setEnd] = useState(worked.end);
  const [clear, setClear] = useState(true);
  const { run, busy, error } = useAct();
  async function save(event: FormEvent) {
    event.preventDefault();
    const done = await run(
      "/v2/days",
      {
        codes: [code],
        from: worked.date,
        to: worked.date,
        shiftStart: start,
        shiftEnd: end,
        waive: clear ? ["missing"] : [],
        reason: "Wrong shift in WFM",
      },
      "Shift fixed.",
    );
    if (done) setOpen(false);
  }
  return (
    <span onClick={(event) => event.stopPropagation()}>
      <button
        type="button"
        className="secondary small"
        aria-label={`Fix ${name}'s shift on ${shortDate(worked.date)}`}
        onClick={() => setOpen(true)}
      >
        Fix the shift
      </button>
      <button
        type="button"
        className="secondary small"
        aria-label={`Send ${name}'s shift on ${shortDate(worked.date)} to WFM`}
        disabled={busy}
        onClick={() =>
          void run(
            "/v2/wfm",
            {
              code,
              date: worked.date,
              requested: `shift:${worked.start}-${worked.end}`,
            },
            "Added to WFM follow-up.",
          )
        }
      >
        Send to WFM
      </button>
      {!open && error && <ErrorNotice>{error}</ErrorNotice>}
      {open && (
        <Modal title="Fix the shift" close={() => setOpen(false)}>
          <form className="record-form" onSubmit={save}>
            <p>
              <strong>{name}</strong> · {shortDate(worked.date)}
            </p>
            {error && <ErrorNotice>{error}</ErrorNotice>}
            <label>
              Shift start
              <input
                type="time"
                required
                value={start}
                onChange={(event) => setStart(event.target.value)}
              />
            </label>
            <label>
              Shift end
              <input
                type="time"
                required
                value={end}
                onChange={(event) => setEnd(event.target.value)}
              />
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={clear}
                onChange={(event) => setClear(event.target.checked)}
              />
              Also clear that day's missing time
            </label>
            <button className="primary" disabled={busy}>
              Save shift
            </button>
          </form>
        </Modal>
      )}
    </span>
  );
}
