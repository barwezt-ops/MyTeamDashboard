// Leavers, pauses, coaching exceptions and agents added by hand. These are
// records on this PC only; nothing is sent or changed in any sheet.
import { useState, type FormEvent, type ReactNode } from "react";
import {
  leaveTypes,
  pauseReasons,
  type Departure,
  type Pause,
} from "../../../server/src/db/people";
import { plusDays } from "../../../server/src/parse/normalize";
import { fullDate } from "../../../server/src/v2/templates";
import { api, message, useApi } from "../api";
import { Modal } from "../components/design";
import { ErrorNotice, Section } from "../components/ui";
import { useShared, useView } from "./context";
import { copy, tableHtml, tableText, type Table } from "./copy";
import { useSave } from "./dialogs";

type Person = {
  code: string;
  today: string;
  departure: Departure | null;
  stillListed: boolean;
  checklist: { item: string; state: "open" | "done" | "skipped" }[];
  pauses: Pause[];
  pause: Pause | null;
  excused: string | null;
  handAdded: boolean;
  email: Table | null;
};

const path = (base: string, code: string) =>
  `${base}/${encodeURIComponent(code)}`;

function Form({
  title,
  close,
  submit,
  action,
  children,
}: {
  title: string;
  close: () => void;
  submit: () => Promise<boolean>;
  action: string;
  children: (busy: boolean) => ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  async function send(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    if (await submit()) close();
    else setBusy(false);
  }
  return (
    <Modal title={title} close={close}>
      <form className="record-form" onSubmit={send}>
        {children(busy)}
        <div className="button-row">
          <button className="primary" disabled={busy}>
            {action}
          </button>
          <button type="button" className="secondary" onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function LeaveDialog({
  code,
  name,
  date = "",
  type = leaveTypes[0],
  close,
}: {
  code: string;
  name: string;
  date?: string;
  type?: string;
  close: () => void;
}) {
  const [lastWorkingDay, setDate] = useState(date);
  const [kind, setKind] = useState(type);
  const [note, setNote] = useState("");
  const { save, error } = useSave();
  return (
    <Form
      title={`Mark ${name} as left`}
      action="Mark as left"
      close={close}
      submit={() =>
        save(
          () =>
            api(path("/v2/departures", code), "PUT", {
              lastWorkingDay,
              kind,
              note,
            }),
          "Marked as left. History kept.",
        )
      }
    >
      {() => (
        <>
          {error && <ErrorNotice>{error}</ErrorNotice>}
          <label>
            Last working day
            <input
              type="date"
              required
              value={lastWorkingDay}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
          <label>
            Type
            <select
              value={kind}
              onChange={(event) => setKind(event.target.value)}
            >
              {leaveTypes.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <label>
            Note (optional, stays on this PC)
            <textarea
              rows={3}
              maxLength={10000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <p className="quiet">
            This is only a record here. Their history stays.
          </p>
        </>
      )}
    </Form>
  );
}

export function PauseDialog({
  code,
  name,
  today,
  close,
}: {
  code: string;
  name: string;
  today: string;
  close: () => void;
}) {
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState("");
  const [reason, setReason] = useState<string>(pauseReasons[0]);
  const { save, error } = useSave();
  return (
    <Form
      title={`Pause ${name}`}
      action="Pause"
      close={close}
      submit={() =>
        save(
          () =>
            api(path("/v2/pauses", code), "PUT", {
              from,
              ...(to ? { to } : {}),
              reason,
            }),
          "Paused. No flags or coaching pace until it ends.",
        )
      }
    >
      {() => (
        <>
          {error && <ErrorNotice>{error}</ErrorNotice>}
          <label>
            From
            <input
              type="date"
              required
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
          <label>
            To (leave empty if unknown)
            <input
              type="date"
              min={from}
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </label>
          <label>
            Reason
            <input
              required
              list="pause-reasons"
              maxLength={200}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <datalist id="pause-reasons">
              {pauseReasons.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
          </label>
        </>
      )}
    </Form>
  );
}

function ExcuseDialog({
  code,
  name,
  close,
}: {
  code: string;
  name: string;
  close: () => void;
}) {
  const [reason, setReason] = useState("");
  const { save, error } = useSave();
  return (
    <Form
      title={`Excuse ${name} from this cycle's coaching target`}
      action="Excuse"
      close={close}
      submit={() =>
        save(
          () => api(path("/v2/excused", code), "PUT", { reason }),
          "Excused for this cycle.",
        )
      }
    >
      {() => (
        <>
          {error && <ErrorNotice>{error}</ErrorNotice>}
          <label>
            Reason
            <input
              required
              maxLength={200}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
        </>
      )}
    </Form>
  );
}

/** The one question asked when WFM shows someone has left. */
export function LeaverAnswer({
  code,
  name,
  since,
}: {
  code: string;
  name: string;
  since: string;
}) {
  const [open, setOpen] = useState(false);
  const { save, busy, error } = useSave();
  return (
    <span className="button-row" onClick={(event) => event.stopPropagation()}>
      {error && <ErrorNotice>{error}</ErrorNotice>}
      <button
        type="button"
        className="secondary small"
        aria-label={`Yes, mark ${name} as left`}
        onClick={() => setOpen(true)}
      >
        Yes, mark as left
      </button>
      <button
        type="button"
        className="secondary small"
        disabled={busy}
        aria-label={`No, ${name} is still here`}
        onClick={() =>
          void save(
            () =>
              api(path("/v2/departures", code) + "/still-here", "POST", {
                since,
              }),
            "Noted. Flags are back on.",
          )
        }
      >
        No, still here
      </button>
      {open && (
        <LeaveDialog
          code={code}
          name={name}
          // The day before WFM first showed it, which the owner can change.
          date={plusDays(since, -1)}
          type="Terminated"
          close={() => setOpen(false)}
        />
      )}
    </span>
  );
}

function CopyLeaverEmail({ table }: { table: Table }) {
  const { notify } = useShared();
  const [error, setError] = useState("");
  return (
    <>
      <button
        type="button"
        className="secondary small"
        onClick={() => {
          setError("");
          copy(tableText(table), tableHtml(table)).then(
            () => notify("Leaver email table copied."),
            (problem) => setError(message(problem)),
          );
        }}
      >
        Copy leaver email
      </button>
      {error && <ErrorNotice>{error}</ErrorNotice>}
    </>
  );
}

/** Where one agent stands: left, paused or excused, with what to do about it. */
export function PersonPanel({ code, name }: { code: string; name: string }) {
  const result = useView<Person>(path("/v2/people", code));
  const [dialog, setDialog] = useState<"" | "leave" | "pause" | "excuse">("");
  const { save, busy, error } = useSave();
  const person = result.data;
  if (!person)
    return result.error ? (
      <ErrorNotice retry={result.reload}>{result.error}</ErrorNotice>
    ) : null;
  const { departure } = person;
  const check = (item: string, state: string) =>
    void save(
      () =>
        api(path("/v2/departures", code) + "/checks", "PUT", { item, state }),
      "Checklist updated.",
    );
  return (
    <Section title={departure ? "Leaver" : "Status on your team"}>
      <div className="panel-body person-panel">
        {error && <ErrorNotice>{error}</ErrorNotice>}
        {departure ? (
          <>
            <p>
              <strong>
                {departure.date < person.today ? "Left on" : "Leaving on"}{" "}
                {fullDate(departure.date)} · {departure.type}
              </strong>
            </p>
            {departure.note && <p className="quiet">{departure.note}</p>}
            {person.stillListed && (
              <p className="quiet">Still on your TEAM tab</p>
            )}
            <ul className="checklist" aria-label="Leaver checklist">
              {person.checklist.map((row) => (
                <li key={row.item}>
                  <label className="check">
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={row.state === "done"}
                      onChange={() =>
                        check(row.item, row.state === "done" ? "open" : "done")
                      }
                    />
                    {row.item}
                  </label>
                  <button
                    type="button"
                    className="secondary small"
                    disabled={busy}
                    aria-label={`${row.state === "skipped" ? "Restore" : "Skip"} ${row.item}`}
                    onClick={() =>
                      check(
                        row.item,
                        row.state === "skipped" ? "open" : "skipped",
                      )
                    }
                  >
                    {row.state === "skipped" ? "Skipped · restore" : "Skip"}
                  </button>
                </li>
              ))}
            </ul>
            <div className="button-row">
              {person.email && <CopyLeaverEmail table={person.email} />}
              <button
                type="button"
                className="secondary small"
                disabled={busy}
                onClick={() =>
                  void save(
                    () => api(path("/v2/departures", code), "DELETE"),
                    "Brought back.",
                  )
                }
              >
                Bring back
              </button>
            </div>
          </>
        ) : (
          <>
            {person.pauses.map((pause) => (
              <p key={pause.from}>
                Paused · {pause.reason} · {fullDate(pause.from)}
                {pause.to ? ` to ${fullDate(pause.to)}` : " onwards"}{" "}
                <button
                  type="button"
                  className="secondary small"
                  disabled={busy}
                  onClick={() =>
                    void save(
                      () =>
                        api(
                          path("/v2/pauses", code) + "/" + pause.from,
                          "DELETE",
                        ),
                      "Pause removed.",
                    )
                  }
                >
                  Remove pause
                </button>
              </p>
            ))}
            {person.excused && (
              <p>
                Excused from coaching this cycle · {person.excused}{" "}
                <button
                  type="button"
                  className="secondary small"
                  disabled={busy}
                  onClick={() =>
                    void save(
                      () =>
                        api(path("/v2/excused", code), "PUT", { reason: "" }),
                      "Target restored.",
                    )
                  }
                >
                  Restore target
                </button>
              </p>
            )}
            {person.handAdded && (
              <p className="quiet">
                Added by hand. The TEAM tab takes over when it lists this code.
              </p>
            )}
            <div className="button-row">
              <button
                type="button"
                className="secondary small"
                onClick={() => setDialog("leave")}
              >
                Mark as left
              </button>
              <button
                type="button"
                className="secondary small"
                onClick={() => setDialog("pause")}
              >
                Pause
              </button>
              {!person.excused && (
                <button
                  type="button"
                  className="secondary small"
                  onClick={() => setDialog("excuse")}
                >
                  Excuse from coaching
                </button>
              )}
            </div>
          </>
        )}
      </div>
      {dialog === "leave" && (
        <LeaveDialog code={code} name={name} close={() => setDialog("")} />
      )}
      {dialog === "pause" && (
        <PauseDialog
          code={code}
          name={name}
          today={person.today}
          close={() => setDialog("")}
        />
      )}
      {dialog === "excuse" && (
        <ExcuseDialog code={code} name={name} close={() => setDialog("")} />
      )}
    </Section>
  );
}

export function AddAgent({ lines }: { lines: string[] }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    code: "",
    name: "",
    account: "",
    line: "",
    hireDate: "",
  });
  const { save, error } = useSave();
  const field = (
    key: keyof typeof form,
    label: string,
    props: Record<string, string | boolean | number> = {},
  ) => (
    <label>
      {label}
      <input
        {...props}
        value={form[key]}
        onChange={(event) => setForm({ ...form, [key]: event.target.value })}
      />
    </label>
  );
  return (
    <>
      <button
        type="button"
        className="secondary small"
        onClick={() => setOpen(true)}
      >
        Add agent
      </button>
      {open && (
        <Form
          title="Add an agent"
          action="Add agent"
          close={() => setOpen(false)}
          submit={() =>
            save(() => {
              const { hireDate, ...rest } = form;
              return api("/v2/agents", "POST", {
                ...rest,
                ...(hireDate ? { hireDate } : {}),
              });
            }, "Agent added.")
          }
        >
          {() => (
            <>
              {error && <ErrorNotice>{error}</ErrorNotice>}
              {field("code", "Agent code", { required: true })}
              {field("name", "Name", { required: true, maxLength: 200 })}
              {field("account", "Account", { maxLength: 200 })}
              {field("line", "Line", { list: "team-lines", maxLength: 200 })}
              <datalist id="team-lines">
                {lines.map((line) => (
                  <option key={line} value={line} />
                ))}
              </datalist>
              {field("hireDate", "Hire date", { type: "date" })}
              <p className="quiet">
                For someone not yet on the TEAM tab. When the tab lists the same
                code, the tab's details win.
              </p>
            </>
          )}
        </Form>
      )}
    </>
  );
}

export function ChecklistSettings() {
  const result = useApi<string[]>("/v2/leaver-checklist");
  const [text, setText] = useState<string | null>(null);
  const { save, busy, error } = useSave();
  const value = text ?? (result.data ?? []).join("\n");
  return (
    <Section title="Leaver checklist">
      <form
        className="panel-body record-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save(
            () =>
              api("/v2/leaver-checklist", "PUT", {
                items: value
                  .split("\n")
                  .map((line) => line.trim())
                  .filter(Boolean),
              }),
            "Checklist saved.",
          ).then((ok) => ok && result.reload());
        }}
      >
        {(error || result.error) && (
          <ErrorNotice>{error || result.error}</ErrorNotice>
        )}
        <label>
          One step per line
          <textarea
            rows={8}
            value={value}
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        <button className="secondary small" disabled={busy || !value.trim()}>
          Save checklist
        </button>
      </form>
    </Section>
  );
}
