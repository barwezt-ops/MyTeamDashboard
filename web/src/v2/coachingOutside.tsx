import { useState } from "react";
import type { V2Settings } from "../../../server/src/v2/settings";
import { coachingTypes } from "../../../server/src/v2/choices";
import { useView } from "./context";
import { FormDialog } from "./dialogs";
import { api } from "../api";

export function MarkCoached({
  code,
  today,
  name,
}: {
  code: string;
  today: string;
  name: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="secondary small"
        aria-label={"Mark coached: " + name}
        onClick={() => setOpen(true)}
      >
        Mark coached
      </button>
      {open && (
        <MarkDialog code={code} today={today} close={() => setOpen(false)} />
      )}
    </>
  );
}
export function MarkDialog({
  code,
  today,
  close,
}: {
  code: string;
  today: string;
  close: () => void;
}) {
  const { data } = useView<V2Settings>("/v2/settings");
  const [date, setDate] = useState(today),
    [type, setType] = useState("corrective"),
    [topic, setTopic] = useState(""),
    [note, setNote] = useState("");
  return (
    <FormDialog
      title="Mark coached"
      close={close}
      action="Save"
      done="Coaching saved."
      submit={() =>
        api("/v2/coachings/outside", "POST", { code, date, type, topic, note })
      }
    >
      <label>
        Date
        <input
          type="date"
          required
          max={today}
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </label>
      <label>
        Type
        <select value={type} onChange={(e) => setType(e.target.value)}>
          {coachingTypes.map((item) => (
            <option key={item}>{item}</option>
          ))}
        </select>
      </label>
      <label>
        Topic
        <select value={topic} onChange={(e) => setTopic(e.target.value)}>
          <option value="">None</option>
          {data?.coachingLists.couldBeBetter.map((item) => (
            <option key={item}>{item}</option>
          ))}
        </select>
      </label>
      <label>
        Note
        <input
          type="text"
          maxLength={1000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <small className="quiet">No patient details.</small>
      </label>
    </FormDialog>
  );
}
export function UndoCoaching({ id }: { id: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="secondary small"
        onClick={() => setOpen(true)}
      >
        Undo
      </button>
      {open && (
        <FormDialog
          title="Remove this coaching?"
          close={() => setOpen(false)}
          action="Remove coaching"
          done="Coaching removed."
          submit={() => api("/v2/coachings/" + id, "DELETE")}
        >
          <p>Remove this coaching? It will no longer count.</p>
        </FormDialog>
      )}
    </>
  );
}
