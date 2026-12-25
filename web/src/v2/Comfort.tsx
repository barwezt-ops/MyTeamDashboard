// Lateness steps and quiet patterns in Settings, and the "since your last
// paste" line on Home.
import { useState } from "react";
import {
  patternKinds,
  type Changes,
  type ComfortPreferences,
  type LadderStep,
} from "../../../server/src/db/comfort";
import { api } from "../api";
import { ErrorNotice, Section } from "../components/ui";
import { useView } from "./context";
import { useSave } from "./dialogs";
import { Person } from "./parts";

const groups = ["new", "cleared", "changed"] as const;

export function SinceLastPaste({
  changes,
  read,
}: {
  changes: Changes | null;
  read: string | null;
}) {
  const [open, setOpen] = useState<(typeof groups)[number] | "">("");
  if (!changes && !read) return null;
  return (
    <div className="since-paste">
      <p className="notice-line">
        {changes ? (
          <>
            Since your last paste:{" "}
            {groups.map((group, i) => (
              <span key={group}>
                {i ? ", " : ""}
                <button
                  type="button"
                  className="link-button"
                  aria-expanded={open === group}
                  disabled={!changes[group].length}
                  onClick={() => setOpen(open === group ? "" : group)}
                >
                  {changes[group].length} {group}
                </button>
              </span>
            ))}
            .
          </>
        ) : null}
        {read ? <span className="quiet"> Read {read}.</span> : null}
      </p>
      {changes && open && (
        <ul
          className="facts"
          aria-label={`Items ${open} since your last paste`}
        >
          {changes[open].map((item, i) => (
            <li key={item.code + i}>
              <Person name={item.name} code={item.code} />
              <p>{item.reason}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const patternNames: Record<(typeof patternKinds)[number], string> = {
  "late-weekday": "Late on the same weekday",
  "missing-after-off": "Missing time right after an OFF day",
  "break-streak": "Break exceeded several days running",
};

type Draft = { count: string; from: string; to: string; result: string };
const toDraft = (step: LadderStep): Draft => ({
  count: String(step.count),
  from: String(step.from),
  to: step.to === null ? "" : String(step.to),
  result: step.result,
});

function Ladder({ saved }: { saved: LadderStep[] }) {
  const [rows, setRows] = useState(() => saved.map(toDraft));
  const { save, busy, error } = useSave();
  const set = (index: number, patch: Partial<Draft>) =>
    setRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const number = (
    index: number,
    key: "count" | "from" | "to",
    label: string,
    min: number,
  ) => (
    <label>
      {label}
      <input
        type="number"
        min={min}
        required={key !== "to"}
        value={rows[index][key]}
        onChange={(e) => set(index, { [key]: e.target.value })}
      />
    </label>
  );
  return (
    <Section title="Lateness ladder">
      <form
        className="panel-body record-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save(
            () =>
              api("/v2/comfort-preferences", "PUT", {
                ladder: rows.map((row) => ({
                  count: Number(row.count),
                  from: Number(row.from),
                  to: row.to === "" ? null : Number(row.to),
                  result: row.result,
                })),
              }),
            "Lateness ladder saved.",
          );
        }}
      >
        <p className="quiet">
          Your company’s steps, counted per cycle. A profile shows where the
          agent stands. Nothing is applied automatically.
        </p>
        {error && <ErrorNotice>{error}</ErrorNotice>}
        {rows.map((row, i) => (
          <fieldset className="ladder-row" key={i}>
            <legend>Step {i + 1}</legend>
            {number(i, "count", "Incident number", 1)}
            {number(i, "from", "From minutes", 0)}
            {number(i, "to", "To minutes (empty: and over)", 0)}
            <label>
              Result
              <input
                required
                maxLength={200}
                value={row.result}
                onChange={(e) => set(i, { result: e.target.value })}
              />
            </label>
            <button
              type="button"
              className="secondary small"
              onClick={() => setRows(rows.filter((_, index) => index !== i))}
            >
              Remove step
            </button>
          </fieldset>
        ))}
        <div className="button-row">
          <button
            type="button"
            className="secondary small"
            onClick={() =>
              setRows([...rows, { count: "", from: "", to: "", result: "" }])
            }
          >
            Add step
          </button>
          <button className="secondary small" disabled={busy}>
            Save ladder
          </button>
        </div>
      </form>
    </Section>
  );
}

function Patterns({ quiet }: { quiet: ComfortPreferences["quietPatterns"] }) {
  const { save, busy, error } = useSave();
  return (
    <Section title="Patterns to show">
      <div className="panel-body record-form">
        {error && <ErrorNotice>{error}</ErrorNotice>}
        {patternKinds.map((kind) => (
          <label className="check" key={kind}>
            <input
              type="checkbox"
              disabled={busy}
              checked={!quiet.includes(kind)}
              onChange={(event) =>
                void save(
                  () =>
                    api("/v2/comfort-preferences", "PUT", {
                      quietPatterns: event.target.checked
                        ? quiet.filter((item) => item !== kind)
                        : [...quiet, kind],
                    }),
                  "Patterns saved.",
                )
              }
            />
            {patternNames[kind]}
          </label>
        ))}
      </div>
    </Section>
  );
}

export function ComfortSettings() {
  const result = useView<ComfortPreferences>("/v2/comfort-preferences");
  if (!result.data)
    return result.error ? <ErrorNotice>{result.error}</ErrorNotice> : null;
  return (
    <>
      <Ladder
        key={JSON.stringify(result.data.ladder)}
        saved={result.data.ladder}
      />
      <Patterns quiet={result.data.quietPatterns} />
    </>
  );
}
