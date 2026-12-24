// What is left from the cycle that just ended, and flags of earlier cycles.
import { Link } from "react-router-dom";
import type { Flag } from "../../../server/src/v2/flags";
import type { closingCard } from "../../../server/src/v2/closing";
import { shortDate } from "../../../server/src/v2/templates";
import { api } from "../api";
import { Severity } from "../components/design";
import { Empty, ErrorNotice, Section } from "../components/ui";
import { useView } from "./context";
import { useSave } from "./dialogs";

export type Closing = ReturnType<typeof closingCard>;

export function ClosingCard({ card }: { card: NonNullable<Closing> }) {
  const { save, busy, error } = useSave();
  const list = (names: string[]) => (names.length ? names.join(", ") : "None");
  return (
    <Section title={card.title}>
      <div className="panel-body">
        {error && <ErrorNotice>{error}</ErrorNotice>}
        <ul className="facts" aria-label={card.title}>
          <li>
            <Link to="/discrepancies">
              {card.discrepancies} open discrepancies
            </Link>
          </li>
          <li>
            <Link to="/attendance?view=wfm">
              {card.requests} WFM requests not done
            </Link>
          </li>
          <li>
            Days with no paste:{" "}
            {card.missingDays.length > 8
              ? `${card.missingDays.length} days`
              : list(card.missingDays)}
          </li>
          <li>Left: {list(card.leavers)}</li>
          <li>Joined: {list(card.joiners)}</li>
        </ul>
        <button
          type="button"
          className="secondary small"
          disabled={busy}
          onClick={() =>
            void save(async () => {
              const { cycle } = await api<{ cycle: string }>("/v2/cycle-flags");
              await api("/v2/followup-preferences", "PUT", {
                closedCycle: cycle,
              });
            }, "Cycle closed.")
          }
        >
          Cycle closed
        </button>
      </div>
    </Section>
  );
}

type CycleFlags = {
  cycle: string;
  cycles: { from: string; to: string }[];
  flags: (Flag & { name: string })[];
};

/** Read-only list for a finished cycle, so nothing is lost on the 21st. */
export function CycleFlagList({ cycle }: { cycle: string }) {
  const result = useView<CycleFlags>("/v2/cycle-flags?cycle=" + cycle);
  if (!result.data)
    return result.error ? (
      <ErrorNotice retry={result.reload}>{result.error}</ErrorNotice>
    ) : (
      <p className="panel-body quiet">Loading…</p>
    );
  return result.data.flags.length ? (
    <ul
      className="panel-scroll needs-list"
      aria-label="Flags of that cycle"
      tabIndex={0}
    >
      {result.data.flags.map((flag) => (
        <li key={flag.id} className="need is-past">
          <div>
            <div>
              <strong>{flag.name}</strong> <Severity level={flag.severity} />
            </div>
            <div>{flag.reason}</div>
            <small>{flag.detail}</small>
          </div>
          <Link
            className="secondary small"
            to={`/agent/${encodeURIComponent(flag.code)}?cycle=${cycle}`}
          >
            View
          </Link>
        </li>
      ))}
    </ul>
  ) : (
    <Empty>No flags in that cycle.</Empty>
  );
}

export function FlagCycleSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (cycle: string) => void;
}) {
  const result = useView<CycleFlags>("/v2/cycle-flags");
  return (
    <select
      aria-label="Flags from cycle"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">This cycle</option>
      {(result.data?.cycles ?? []).slice(1).map((cycle) => (
        <option key={cycle.from} value={cycle.from}>
          {shortDate(cycle.from)} to {shortDate(cycle.to)}
        </option>
      ))}
    </select>
  );
}
