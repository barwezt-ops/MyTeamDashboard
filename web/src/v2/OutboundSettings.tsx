// How the outbound team is scored, next to the KPI rules in Settings.
import { useState } from "react";
import type { OutboundSettings as Saved } from "../../../server/src/db/outbound";
import { api } from "../api";
import { ErrorNotice, Section } from "../components/ui";
import { useSave } from "./dialogs";

const numbers = [
  ["eodWeight", "EOD average, share of KPI %"],
  ["trackerWeight", "Tracker accuracy, share of KPI %"],
  ["trackerMin", "Tracker accuracy, at least %"],
  ["escalationWeight", "Client escalations, share of KPI %"],
  ["escalationMax", "Client escalations, at most"],
] as const;
const list = (value: string, mark: RegExp) =>
  value
    .split(mark)
    .map((item) => item.trim())
    .filter(Boolean);

export function OutboundSettings({ saved }: { saved: Saved }) {
  const [draft, setDraft] = useState(() => ({
    accounts: saved.accounts.join(", "),
    tasks: saved.tasks.join("\n"),
    from: saved.from ?? "",
    ...(Object.fromEntries(
      numbers.map(([key]) => [key, String(saved[key] ?? "")]),
    ) as Record<(typeof numbers)[number][0], string>),
  }));
  const { save, busy, error } = useSave();
  const set = (key: keyof typeof draft) => (value: string) =>
    setDraft({ ...draft, [key]: value });
  return (
    <Section title="Outbound">
      <form
        className="panel-body record-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save(
            () =>
              api("/v2/outbound-settings", "PUT", {
                accounts: list(draft.accounts, /,/),
                tasks: list(draft.tasks, /\n/),
                from: draft.from || null,
                ...Object.fromEntries(
                  numbers.map(([key]) => [
                    key,
                    draft[key].trim() === "" ? null : Number(draft[key]),
                  ]),
                ),
              }),
            "Outbound settings saved.",
          );
        }}
      >
        <p className="quiet">
          EOD average is measured against the team average you type each cycle.
          A measure without a target shows its number, not met or missed.
        </p>
        <label>
          Outbound accounts, separated by commas
          <input
            value={draft.accounts}
            placeholder="Empty: every account with “outbound” in its name"
            onChange={(e) => set("accounts")(e.target.value)}
          />
        </label>
        <div className="field-row">
          <label>
            Counts from the cycle starting
            <input
              type="date"
              value={draft.from}
              onChange={(e) => set("from")(e.target.value)}
            />
          </label>
          {numbers.map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                type="number"
                min={0}
                step={key === "escalationMax" ? 1 : "any"}
                value={draft[key]}
                onChange={(e) => set(key)(e.target.value)}
              />
            </label>
          ))}
        </div>
        <label>
          Daily tasks, one on each line
          <textarea
            rows={7}
            value={draft.tasks}
            onChange={(e) => set("tasks")(e.target.value)}
          />
        </label>
        {error && <ErrorNotice>{error}</ErrorNotice>}
        <div className="button-row">
          <button className="primary small" disabled={busy}>
            Save outbound settings
          </button>
        </div>
      </form>
    </Section>
  );
}
