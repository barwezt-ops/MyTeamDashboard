// The company's KPI rules, as the owner enters them.
import { useState } from "react";
import {
  kpiMetrics,
  type KpiMetric,
  type KpiRule,
} from "../../../server/src/db/kpi";
import { metricNames } from "../../../server/src/v2/kpi";
import { api } from "../api";
import { ErrorNotice, Section } from "../components/ui";
import { useView } from "./context";
import { useSave } from "./dialogs";
import { OutboundSettings } from "./OutboundSettings";
import type { OutboundSettings as Outbound } from "../../../server/src/db/outbound";

type Row = Record<string, string>;
type Column = {
  key: string;
  label: string;
  type: "number" | "text" | "metric";
};
type Lists = "qaTiers" | "targets" | "lateness" | "breaks";
type Draft = Record<Lists, Row[]> & {
  name: string;
  accounts: string;
  ignoreLeave: string;
  note: string;
  qualityWeight: string;
  breakGrace: string;
  leaveLoss: string;
  prorateAfter: string;
  prorateDays: string;
};

const lists: [Lists, string, string, Column[]][] = [
  [
    "qaTiers",
    "Quality",
    "Quality step",
    [
      { key: "from", label: "QA average from %", type: "number" },
      { key: "pays", label: "Pays %", type: "number" },
    ],
  ],
  [
    "targets",
    "Phone targets",
    "Phone target",
    [
      { key: "metric", label: "Measure", type: "metric" },
      { key: "max", label: "At most (seconds, or % missed)", type: "number" },
      { key: "weight", label: "Share of KPI %", type: "number" },
    ],
  ],
  [
    "lateness",
    "Lateness",
    "Lateness step",
    [
      { key: "count", label: "Lateness number", type: "number" },
      { key: "cut", label: "Takes off % (100: all)", type: "number" },
      { key: "note", label: "Also", type: "text" },
    ],
  ],
  [
    "breaks",
    "Breaks over the limit",
    "Break step",
    [
      { key: "minutes", label: "Minutes over in the cycle", type: "number" },
      { key: "cut", label: "Takes off % (100: all)", type: "number" },
      { key: "note", label: "Also", type: "text" },
    ],
  ],
];
const optional = new Set(["weight", "note"]);
const text = (value: number | null) => (value === null ? "" : String(value));
const number = (value: string) => (value.trim() === "" ? null : Number(value));
const words = (value: string) =>
  value
    .split(",")
    .map((word) => word.trim())
    .filter(Boolean);

const toDraft = (rule: KpiRule): Draft => ({
  ...(Object.fromEntries(
    lists.map(([key, , , columns]) => [
      key,
      (rule[key] as Record<string, string | number | null>[]).map((row) =>
        Object.fromEntries(
          columns.map((column) => [column.key, String(row[column.key] ?? "")]),
        ),
      ),
    ]),
  ) as Record<Lists, Row[]>),
  name: rule.name,
  accounts: rule.accounts.join(", "),
  ignoreLeave: rule.ignoreLeave.join(", "),
  note: rule.note,
  qualityWeight: text(rule.qualityWeight),
  breakGrace: text(rule.breakGrace),
  leaveLoss: text(rule.leaveLoss),
  prorateAfter: text(rule.prorateAfter),
  prorateDays: text(rule.prorateDays),
});
const empty = (accounts: string): Draft => ({
  name: "",
  accounts,
  ignoreLeave: "",
  note: "",
  qualityWeight: "",
  breakGrace: "",
  leaveLoss: "",
  prorateAfter: "",
  prorateDays: "",
  qaTiers: [],
  targets: [],
  lateness: [],
  breaks: [],
});
const fromDraft = (draft: Draft) => ({
  ...Object.fromEntries(
    lists.map(([key, , , columns]) => [
      key,
      draft[key].map((row) =>
        Object.fromEntries(
          columns.map((column) => [
            column.key,
            column.type === "number"
              ? number(row[column.key])
              : row[column.key],
          ]),
        ),
      ),
    ]),
  ),
  name: draft.name,
  accounts: words(draft.accounts),
  ignoreLeave: words(draft.ignoreLeave),
  note: draft.note,
  qualityWeight: number(draft.qualityWeight),
  breakGrace: number(draft.breakGrace),
  leaveLoss: number(draft.leaveLoss),
  prorateAfter: number(draft.prorateAfter),
  prorateDays: number(draft.prorateDays),
});

function RuleForm({
  draft,
  set,
  remove,
}: {
  draft: Draft;
  set: (next: Draft) => void;
  remove: () => void;
}) {
  const input = (
    key: Exclude<keyof Draft, Lists>,
    label: string,
    options: { number?: boolean; required?: boolean; max?: number } = {},
  ) => (
    <label>
      {label}
      <input
        type={options.number ? "number" : "text"}
        min={options.number ? 0 : undefined}
        step={options.number ? "any" : undefined}
        required={options.required}
        maxLength={options.max}
        value={draft[key]}
        onChange={(e) => set({ ...draft, [key]: e.target.value })}
      />
    </label>
  );
  return (
    <fieldset className="kpi-rule">
      <legend>{draft.name || "New rules"}</legend>
      <div className="field-row">
        {input("name", "Name", { required: true, max: 60 })}
        {input("accounts", "Roster accounts, separated by commas", {
          required: true,
        })}
      </div>
      {lists.map(([key, title, one, columns]) => (
        <div className="kpi-list" key={key}>
          <h3>{title}</h3>
          {draft[key].map((row, index) => (
            <div
              className="kpi-row"
              role="group"
              aria-label={`${one} ${index + 1}`}
              key={index}
            >
              {columns.map((column) => {
                const change = (value: string) =>
                  set({
                    ...draft,
                    [key]: draft[key].map((item, i) =>
                      i === index ? { ...item, [column.key]: value } : item,
                    ),
                  });
                return (
                  <label key={column.key}>
                    {column.label}
                    {column.type === "metric" ? (
                      <select
                        value={row[column.key]}
                        onChange={(e) => change(e.target.value)}
                      >
                        {kpiMetrics.map((metric: KpiMetric) => (
                          <option key={metric} value={metric}>
                            {metricNames[metric]}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type={column.type}
                        min={column.type === "number" ? 0 : undefined}
                        step={column.type === "number" ? "any" : undefined}
                        maxLength={column.type === "text" ? 200 : undefined}
                        required={!optional.has(column.key)}
                        value={row[column.key]}
                        onChange={(e) => change(e.target.value)}
                      />
                    )}
                  </label>
                );
              })}
              <button
                type="button"
                className="secondary small"
                aria-label={`Remove ${one.toLowerCase()} ${index + 1}`}
                onClick={() =>
                  set({
                    ...draft,
                    [key]: draft[key].filter((_, i) => i !== index),
                  })
                }
              >
                Remove
              </button>
            </div>
          ))}
          <button
            type="button"
            className="secondary small"
            onClick={() =>
              set({
                ...draft,
                [key]: [
                  ...draft[key],
                  Object.fromEntries(
                    columns.map((column) => [
                      column.key,
                      column.type === "metric"
                        ? (kpiMetrics.find(
                            (metric) =>
                              !draft[key].some((row) => row.metric === metric),
                          ) ?? "aht")
                        : "",
                    ]),
                  ),
                ],
              })
            }
          >
            Add {one.toLowerCase()}
          </button>
        </div>
      ))}
      <div className="kpi-list">
        <h3>Leave and the rest</h3>
        <div className="field-row">
          {input("leaveLoss", "Unplanned days that lose the full KPI", {
            number: true,
          })}
          {input("prorateAfter", "Prorated above this many leave days", {
            number: true,
          })}
          {input("prorateDays", "Working days a full KPI covers", {
            number: true,
          })}
          {input("qualityWeight", "Quality share of KPI %", { number: true })}
          {input("breakGrace", "Break minutes allowed per cycle", {
            number: true,
          })}
        </div>
        {input("ignoreLeave", "Leave that does not count (words in the label)")}
        {input("note", "Note shown under the table", { max: 500 })}
      </div>
      <button type="button" className="secondary small" onClick={remove}>
        Remove these rules
      </button>
    </fieldset>
  );
}

function Editor({ saved, accounts }: { saved: KpiRule[]; accounts: string[] }) {
  const [drafts, setDrafts] = useState(() => saved.map(toDraft));
  const { save, busy, error } = useSave();
  const covered = new Set(
    drafts.flatMap((draft) =>
      words(draft.accounts).map((name) => name.toLowerCase()),
    ),
  );
  const left = accounts.filter((name) => !covered.has(name.toLowerCase()));
  return (
    <form
      className="panel-body record-form"
      onSubmit={(event) => {
        event.preventDefault();
        void save(
          () => api("/v2/kpi-rules", "PUT", { rules: drafts.map(fromDraft) }),
          "KPI rules saved.",
        );
      }}
    >
      <p className="quiet">
        Your company’s rules, one set for each account. They only show where
        people stand. Nothing is paid, deducted or sent.
        {!!left.length && ` Accounts without rules: ${left.join(", ")}.`}
      </p>
      {drafts.map((draft, index) => (
        <RuleForm
          key={index}
          draft={draft}
          set={(next) =>
            setDrafts(drafts.map((row, i) => (i === index ? next : row)))
          }
          remove={() => setDrafts(drafts.filter((_, i) => i !== index))}
        />
      ))}
      {error && <ErrorNotice>{error}</ErrorNotice>}
      <div className="button-row">
        <button
          type="button"
          className="secondary small"
          onClick={() => setDrafts([...drafts, empty(left[0] ?? "")])}
        >
          Add rules for an account
        </button>
        <button className="primary small" disabled={busy}>
          Save KPI rules
        </button>
      </div>
    </form>
  );
}

export function KpiSettings() {
  const result = useView<{
    rules: KpiRule[];
    accounts: string[];
    outbound: Outbound;
    conflicts: string[];
  }>("/v2/kpi-rules");
  if (!result.data)
    return result.error ? <ErrorNotice>{result.error}</ErrorNotice> : null;
  const { rules, accounts, outbound, conflicts } = result.data;
  return (
    <div id="kpi-rules" className="stack">
      <Section title="KPI rules">
        {!!conflicts.length && (
          <div className="panel-body notice-line kpi-conflicts" role="status">
            <strong>Your flags are looser than these rules</strong>
            <ul>
              {conflicts.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        )}
        <Editor key={JSON.stringify(rules)} saved={rules} accounts={accounts} />
      </Section>
      <OutboundSettings key={JSON.stringify(outbound)} saved={outbound} />
    </div>
  );
}
