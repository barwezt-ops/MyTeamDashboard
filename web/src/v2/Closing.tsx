// What is left from the cycle that just ended, and flags of earlier cycles.
import { Link } from "react-router-dom";
import type { Flag } from "../../../server/src/v2/flags";
import type { closingCard } from "../../../server/src/v2/closing";
import { shortDate } from "../../../server/src/v2/templates";
import { api } from "../api";
import { Severity } from "../components/design";
import { Empty, ErrorNotice } from "../components/ui";
import { useView } from "./context";
import { useSave } from "./dialogs";

export type Closing = ReturnType<typeof closingCard>;

export function ClosingCard({ card }: { card: NonNullable<Closing> }) {
  const { save, busy, error } = useSave();
  const { missingDays } = card;
  return (
    <div className="closing">
      <div>
        <h3>{card.title}</h3>
        {error && <ErrorNotice>{error}</ErrorNotice>}
        <ul aria-label={card.title}>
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
          {!!missingDays.length && (
            <li>
              Days with no paste:{" "}
              {missingDays.length > 8
                ? `${missingDays.length} days`
                : missingDays.join(", ")}
            </li>
          )}
          {!!card.leavers.length && <li>Left: {card.leavers.join(", ")}</li>}
          {!!card.joiners.length && <li>Joined: {card.joiners.join(", ")}</li>}
        </ul>
      </div>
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
        Mark cycle closed
      </button>
    </div>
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
    <ul className="needs-list past-flags" aria-label="Flags of that cycle">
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
