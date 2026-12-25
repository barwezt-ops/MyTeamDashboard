// The owner's schedule: weekly patterns, one-off changes, day-off swaps and a
// pasted block. It is a plan on this PC only; no sheet is changed.
import { Fragment, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { ShiftTimes } from "../../../server/src/db/plan";
import { plusDays, weekdays } from "../../../server/src/parse/normalize";
import type { PlanState } from "../../../server/src/v2/queues";
import {
  clockTime,
  planSources,
  shortDate,
  weekdayName,
} from "../../../server/src/v2/templates";
import { Modal } from "../components/design";
import { api, message } from "../api";
import { DataTable, Empty, ErrorNotice, Section } from "../components/ui";
import { useHead, useShared, useView } from "../v2/context";
import { LoadError, Person, Skeleton } from "../v2/parts";

type Data = {
  today: string;
  agents: { code: string; name: string }[];
  patterns: {
    code: string;
    name: string;
    start: string;
    pattern: {
      a: ShiftTimes[];
      b?: ShiftTimes[];
      aWeeks: number;
      bWeeks: number;
    };
  }[];
  changes: {
    code: string;
    name: string;
    date: string;
    raw: string;
    start: string;
    end: string;
  }[];
};

const hours = (shift: { start: string; end: string }) =>
  `${clockTime(shift.start)} to ${clockTime(shift.end)}`;

/** Sends one change and offers Undo. */
function useChange() {
  const { notify, changed } = useShared();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(
    path: string,
    method: "PUT" | "POST" | "DELETE",
    body: object | undefined,
    done: string,
  ) {
    setBusy(true);
    setError("");
    try {
      const result = await api<{ batch?: string }>(path, method, body);
      notify(done, result.batch);
      changed();
      return true;
    } catch (error) {
      setError(message(error));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { run, busy, error };
}

function AgentSelect({
  agents,
  label,
  value,
  onChange,
}: {
  agents: Data["agents"];
  label: string;
  value: string;
  onChange: (code: string) => void;
}) {
  return (
    <label>
      {label}
      <select
        required
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Choose…</option>
        {agents.map((agent) => (
          <option key={agent.code} value={agent.code}>
            {agent.name}
          </option>
        ))}
      </select>
    </label>
  );
}

const DateInput = ({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) => (
  <label>
    {label}
    <input
      type="date"
      required
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  </label>
);

function Panel({
  title,
  intro,
  submit,
  action,
  busy,
  error,
  children,
}: {
  title: string;
  intro: string;
  submit: () => void;
  action: string;
  busy: boolean;
  error: string;
  children: ReactNode;
}) {
  return (
    <Section title={title}>
      <form
        className="panel-body record-form schedule-form"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          submit();
        }}
      >
        <p className="quiet">{intro}</p>
        {error && <ErrorNotice>{error}</ErrorNotice>}
        {children}
        <button className="primary small" disabled={busy}>
          {action}
        </button>
      </form>
    </Section>
  );
}

type Week = { start: string; end: string }[];
const emptyWeek = (): Week => weekdays.map(() => ({ start: "", end: "" }));
const toShifts = (week: Week) =>
  week.map((day) => (day.start && day.end ? day : null));

function WeekEditor({
  legend,
  week,
  change,
}: {
  legend: string;
  week: Week;
  change: (week: Week) => void;
}) {
  return (
    <fieldset className="week-editor">
      <legend>{legend}</legend>
      {weekdays.map((name, index) => (
        <div key={name}>
          <span>{name.slice(0, 3)}</span>
          {(["start", "end"] as const).map((key) => (
            <input
              key={key}
              type="time"
              aria-label={`${legend} ${name} ${key}`}
              value={week[index][key]}
              onChange={(event) =>
                change(
                  week.map((day, i) =>
                    i === index ? { ...day, [key]: event.target.value } : day,
                  ),
                )
              }
            />
          ))}
        </div>
      ))}
      <button
        type="button"
        className="secondary small"
        onClick={() => {
          const first = week.find((day) => day.start && day.end);
          if (first) change(week.map(() => ({ ...first })));
        }}
      >
        Copy the first shift to every day
      </button>
    </fieldset>
  );
}

function Patterns({ data }: { data: Data }) {
  const { run, busy, error } = useChange();
  const [codes, setCodes] = useState<string[]>([]);
  const [start, setStart] = useState(data.today);
  const [a, setA] = useState(emptyWeek);
  const [b, setB] = useState(emptyWeek);
  const [alternate, setAlternate] = useState(false);
  const [aWeeks, setAWeeks] = useState(1);
  const [bWeeks, setBWeeks] = useState(1);
  return (
    <Panel
      title="Weekly pattern"
      intro="Days with no times are days off. Weeks start on Sunday. A pattern applies from its start date until a newer one."
      action="Save pattern"
      busy={busy || !codes.length}
      error={error}
      submit={() =>
        void run(
          "/v2/schedule/patterns",
          "PUT",
          {
            codes,
            start,
            a: toShifts(a),
            ...(alternate ? { b: toShifts(b), aWeeks, bWeeks } : {}),
          },
          "Pattern saved.",
        )
      }
    >
      <fieldset className="action-checks">
        <legend>Agents</legend>
        {data.agents.map((agent) => (
          <label key={agent.code} className="check">
            <input
              type="checkbox"
              checked={codes.includes(agent.code)}
              onChange={() =>
                setCodes(
                  codes.includes(agent.code)
                    ? codes.filter((item) => item !== agent.code)
                    : [...codes, agent.code],
                )
              }
            />
            {agent.name}
          </label>
        ))}
      </fieldset>
      <DateInput label="Starts" value={start} onChange={setStart} />
      <WeekEditor legend="Week A" week={a} change={setA} />
      <label className="check">
        <input
          type="checkbox"
          checked={alternate}
          onChange={(event) => setAlternate(event.target.checked)}
        />
        Alternate with a second week
      </label>
      {alternate && (
        <>
          <WeekEditor legend="Week B" week={b} change={setB} />
          {(
            [
              ["Weeks of A", aWeeks, setAWeeks],
              ["Weeks of B", bWeeks, setBWeeks],
            ] as const
          ).map(([label, value, set]) => (
            <label key={label}>
              {label}
              <input
                type="number"
                min={1}
                max={12}
                value={value}
                onChange={(event) => set(Number(event.target.value))}
              />
            </label>
          ))}
        </>
      )}
    </Panel>
  );
}

type Days = {
  today: string;
  dates: string[];
  working: number[];
  rows: {
    code: string;
    name: string;
    line: string;
    days: {
      date: string;
      state: PlanState;
      start: string;
      end: string;
      wfh: boolean;
      source: keyof typeof planSources | null;
    }[];
  }[];
};
type DayRow = Days["rows"][number];
type DayCell = DayRow["days"][number];

const leaveText: Partial<Record<PlanState, string>> = {
  annual: "Annual",
  sick: "Sick",
  casual: "Casual",
  unpaid: "Unpaid",
  absent: "Absent",
  "half day": "Half",
  off: "Off",
};
/** "15:00" becomes "3 PM", "15:45" becomes "3:45 PM". */
const shortClock = (time: string) => clockTime(time)!.replace(":00 ", " ");
const cellText = (cell: DayCell) =>
  leaveText[cell.state] ??
  (cell.start ? shortClock(cell.start) : cell.state === "on" ? "On" : "—");
const cellTitle = (row: DayRow, cell: DayCell) =>
  `${row.name}, ${weekdayName(cell.date)} ${shortDate(cell.date)}: ${
    cell.state === "on" && cell.start
      ? cell.end
        ? hours(cell)
        : `from ${clockTime(cell.start)}`
      : (leaveText[cell.state] ?? cell.state)
  }${cell.wfh ? ", work from home" : ""}${
    cell.source ? `, from ${planSources[cell.source]}` : ""
  }`;

/** Changes one agent's day, opened from their cell. */
function DayDialog({
  row,
  cell,
  close,
}: {
  row: DayRow;
  cell: DayCell;
  close: () => void;
}) {
  const { run, busy, error } = useChange();
  const [kind, setKind] = useState<"shift" | "off" | "wfh">(
    cell.wfh ? "wfh" : cell.state === "off" ? "off" : "shift",
  );
  const [start, setStart] = useState(cell.start);
  const [end, setEnd] = useState(cell.end);
  const path = "/v2/schedule/changes";
  return (
    <Modal
      title={`${row.name} · ${weekdayName(cell.date)} ${shortDate(cell.date)}`}
      close={close}
    >
      <form
        className="record-form"
        onSubmit={(event) => {
          event.preventDefault();
          void run(
            path,
            "PUT",
            {
              code: row.code,
              date: cell.date,
              kind,
              ...(kind !== "off" && start && end ? { start, end } : {}),
            },
            "Schedule changed.",
          ).then((ok) => ok && close());
        }}
      >
        <p className="quiet">
          {cell.source
            ? `Now from ${planSources[cell.source]}. Your change beats everything else for this day.`
            : "Nothing is planned for this day yet."}
        </p>
        <label>
          Change
          <select
            value={kind}
            onChange={(event) => setKind(event.target.value as typeof kind)}
          >
            <option value="shift">Different shift</option>
            <option value="off">Day off</option>
            <option value="wfh">Work from home</option>
          </select>
        </label>
        {kind !== "off" && (
          <div className="form-pair">
            {(
              [
                ["Shift start", start, setStart],
                ["Shift end", end, setEnd],
              ] as const
            ).map(([label, value, set]) => (
              <label key={label}>
                {label}
                <input
                  type="time"
                  required={kind === "shift"}
                  value={value}
                  onChange={(event) => set(event.target.value)}
                />
              </label>
            ))}
          </div>
        )}
        {kind !== "off" && (
          <p className="quiet">
            An end earlier than the start means the next day.
          </p>
        )}
        {error && <ErrorNotice>{error}</ErrorNotice>}
        <div className="button-row">
          <button className="primary" disabled={busy}>
            Save change
          </button>
          {cell.source === "you" && (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() =>
                void run(
                  `${path}/${row.code}/${cell.date}`,
                  "DELETE",
                  undefined,
                  "Your change was removed.",
                ).then((ok) => ok && close())
              }
            >
              Remove my change
            </button>
          )}
          <button type="button" className="secondary" onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Who works when, two weeks at a time. Every day opens to change it. */
function TeamDays() {
  const [from, setFrom] = useState("");
  const [open, setOpen] = useState<{ row: DayRow; cell: DayCell } | null>(null);
  const result = useView<Days>(
    "/v2/schedule/days" + (from ? `?from=${from}` : ""),
  );
  const data = result.data;
  if (!data)
    return result.error ? (
      <LoadError
        title="Team schedule"
        error={result.error}
        retry={result.reload}
      />
    ) : (
      <Skeleton className="screen-size" label="team schedule" />
    );
  const first = data.dates[0];
  return (
    <Section
      title={`${shortDate(first)} to ${shortDate(data.dates.at(-1)!)}`}
      action={
        <div className="button-row">
          <button
            type="button"
            className="secondary small"
            onClick={() => setFrom(plusDays(first, -7))}
          >
            ← Week before
          </button>
          <button
            type="button"
            className="secondary small"
            disabled={first === data.today}
            onClick={() => setFrom("")}
          >
            Today
          </button>
          <button
            type="button"
            className="secondary small"
            onClick={() => setFrom(plusDays(first, 7))}
          >
            Week after →
          </button>
        </div>
      }
    >
      {data.rows.length ? (
        <DataTable label="Team schedule">
          <thead>
            <tr>
              <th>Agent</th>
              {data.dates.map((date) => (
                <th
                  key={date}
                  className={date === data.today ? "is-today" : undefined}
                >
                  <small>{weekdayName(date)}</small>
                  {shortDate(date)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row, i) => (
              <Fragment key={row.code}>
                {row.line !== data.rows[i - 1]?.line && (
                  <tr className="line-row">
                    <th colSpan={data.dates.length + 1} scope="colgroup">
                      {row.line}
                    </th>
                  </tr>
                )}
                <tr>
                  <td>
                    <Person name={row.name} code={row.code} />
                  </td>
                  {row.days.map((cell) => (
                    <td key={cell.date}>
                      <button
                        type="button"
                        className={`shift-cell is-${cell.state.replace(" ", "-")}${
                          cell.source === "you" ? " is-yours" : ""
                        }`}
                        title={cellTitle(row, cell)}
                        aria-label={cellTitle(row, cell)}
                        onClick={() => setOpen({ row, cell })}
                      >
                        {cellText(cell)}
                      </button>
                    </td>
                  ))}
                </tr>
              </Fragment>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Working</th>
              {data.working.map((count, i) => (
                <td key={data.dates[i]} className="mono">
                  {count}
                </td>
              ))}
            </tr>
          </tfoot>
        </DataTable>
      ) : (
        <Empty>No active agents.</Empty>
      )}
      <p className="panel-intro schedule-note">
        Click a day to change it. A dot marks your own changes, which beat the
        sheet. Otherwise the app uses your pattern, the shift on the attendance
        row, the schedule tab, then the weekly template.
      </p>
      {open && <DayDialog {...open} close={() => setOpen(null)} />}
    </Section>
  );
}

function Swap({ data }: { data: Data }) {
  const { run, busy, error } = useChange();
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [dateA, setDateA] = useState("");
  const [dateB, setDateB] = useState("");
  return (
    <Panel
      title="Day-off swap"
      intro="Each agent gives up their day off and takes the other's, keeping their own hours."
      action="Swap"
      busy={busy}
      error={error}
      submit={() =>
        void run(
          "/v2/schedule/swap",
          "POST",
          { a, dateA, b, dateB },
          "Days off swapped.",
        )
      }
    >
      <AgentSelect
        agents={data.agents}
        label="First agent"
        value={a}
        onChange={setA}
      />
      <DateInput label="Their day off now" value={dateA} onChange={setDateA} />
      <AgentSelect
        agents={data.agents}
        label="Second agent"
        value={b}
        onChange={setB}
      />
      <DateInput label="Their day off now " value={dateB} onChange={setDateB} />
    </Panel>
  );
}

type Preview = {
  problems: string[];
  rows: { name: string; date: string; text: string; read: string | null }[];
};

function Paste({ data }: { data: Data }) {
  const { run, busy, error } = useChange();
  const [text, setText] = useState("");
  const [from, setFrom] = useState(data.today);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [problem, setProblem] = useState("");
  const good = preview?.rows.filter((row) => row.read).length ?? 0;
  return (
    <Panel
      title="Paste a schedule"
      intro="Copy a block from the sheet: the agent code, then one column per day. Nothing is saved until you confirm."
      action="Preview"
      busy={busy || !text.trim()}
      error={error || problem}
      submit={() => {
        setProblem("");
        api<Preview>("/v2/schedule/paste", "POST", {
          text,
          from,
          preview: true,
        }).then(setPreview, (failure) => setProblem(message(failure)));
      }}
    >
      <DateInput
        label="First day column is"
        value={from}
        onChange={(value) => {
          setFrom(value);
          setPreview(null);
        }}
      />
      <label>
        Pasted block
        <textarea
          rows={6}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setPreview(null);
          }}
        />
      </label>
      {preview && (
        <div role="status">
          {!!preview.problems.length && (
            <ul className="paste-problems" aria-label="Problems">
              {preview.problems.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          {preview.rows.length ? (
            <DataTable label="Paste preview">
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Date</th>
                  <th>Pasted</th>
                  <th>Read as</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => (
                  <tr key={row.name + row.date}>
                    <td>{row.name}</td>
                    <td>{shortDate(row.date)}</td>
                    <td>{row.text}</td>
                    <td>
                      {row.read ?? <span className="tag warn">Not read</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          ) : (
            <Empty>No days were read.</Empty>
          )}
          <button
            type="button"
            className="primary small"
            disabled={busy || !good}
            onClick={() =>
              void run(
                "/v2/schedule/paste",
                "POST",
                { text, from, preview: false },
                "Pasted schedule saved.",
              ).then((ok) => {
                if (ok) {
                  setText("");
                  setPreview(null);
                }
              })
            }
          >
            Save {good} {good === 1 ? "day" : "days"}
          </button>
        </div>
      )}
    </Panel>
  );
}

function Saved({ data }: { data: Data }) {
  const { run, busy, error } = useChange();
  const summary = (week: ShiftTimes[]) =>
    weekdays
      .flatMap((name, index) =>
        week[index] ? [`${name.slice(0, 3)} ${hours(week[index]!)}`] : [],
      )
      .join(", ") || "All days off";
  const remove = (path: string) =>
    void run(path, "DELETE", undefined, "Removed.");
  return (
    <Section title="Your patterns and changes">
      <div className="panel-body">
        {error && <ErrorNotice>{error}</ErrorNotice>}
        {!data.patterns.length && !data.changes.length && (
          <Empty>Nothing of yours yet. The schedule tab is used.</Empty>
        )}
        <ul className="saved-schedule">
          {data.patterns.map((row) => (
            <li key={row.code + row.start}>
              <span>
                <strong>{row.name}</strong> from {shortDate(row.start)} · A:{" "}
                {summary(row.pattern.a)}
                {row.pattern.b && ` · B: ${summary(row.pattern.b)}`}
              </span>
              <button
                type="button"
                className="secondary small"
                disabled={busy}
                aria-label={`Remove ${row.name}'s pattern from ${shortDate(row.start)}`}
                onClick={() =>
                  remove(`/v2/schedule/patterns/${row.code}/${row.start}`)
                }
              >
                Remove
              </button>
            </li>
          ))}
          {data.changes.map((row) => (
            <li key={row.code + row.date}>
              <span>
                <strong>{row.name}</strong> {shortDate(row.date)} ·{" "}
                {row.start
                  ? `${row.raw === "WFH" ? "WFH " : ""}${row.end ? hours(row) : clockTime(row.start)}`
                  : row.raw}
              </span>
              <button
                type="button"
                className="secondary small"
                disabled={busy}
                aria-label={`Remove ${row.name}'s change on ${shortDate(row.date)}`}
                onClick={() =>
                  remove(`/v2/schedule/changes/${row.code}/${row.date}`)
                }
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}

const tabs = [
  ["team", "Team schedule"],
  ["pattern", "Weekly pattern"],
  ["swap", "Swap days off"],
  ["paste", "Paste a schedule"],
  ["saved", "My changes"],
] as const;

export function Schedule() {
  const [params] = useSearchParams();
  const result = useView<Data>("/v2/schedule");
  const data = result.data;
  useHead("Schedule", "Your plan beats the sheet. No sheet is changed.");
  if (!data)
    return result.error ? (
      <LoadError title="Schedule" error={result.error} retry={result.reload} />
    ) : (
      <Skeleton className="screen-size" label="schedule" />
    );
  const tab = params.get("view") ?? "team";
  return (
    <>
      <nav className="tabs" aria-label="Schedule sections">
        {tabs.map(([key, label]) => (
          <Link
            key={key}
            to={key === "team" ? "/schedule" : `?view=${key}`}
            aria-current={tab === key ? "page" : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>
      {tab === "pattern" ? (
        <Patterns data={data} />
      ) : tab === "swap" ? (
        <Swap data={data} />
      ) : tab === "paste" ? (
        <Paste data={data} />
      ) : tab === "saved" ? (
        <Saved data={data} />
      ) : (
        <TeamDays />
      )}
    </>
  );
}
