// Asks once when a roster update would remove a large part of the team.
import type { RosterHoldView } from "../../../server/src/db/rosterHold";
import { api } from "../api";
import { ErrorNotice } from "../components/ui";
import { useView } from "./context";
import { useSave } from "./dialogs";

export function RosterHold() {
  const hold = useView<RosterHoldView | null>("/v2/roster-hold").data;
  const { save, busy, error } = useSave();
  if (!hold) return null;
  const { people, total } = hold;
  return (
    <section className="notice roster-hold" aria-label="Roster change to check">
      <div>
        <strong>
          {people.length} of your {total} people are no longer in the roster tab
        </strong>
        <p>
          {people.map((person) => `${person.name} (${person.code})`).join(", ")}
        </p>
        <p>
          Your team here is unchanged until you confirm. If the tab is wrong,
          fix it there instead and sync again.
        </p>
        {error && <ErrorNotice>{error}</ErrorNotice>}
      </div>
      <button
        type="button"
        className="primary"
        disabled={busy}
        onClick={() =>
          void save(async () => {
            await api("/v2/roster-hold/approve", "POST", {
              codes: people.map((person) => person.code),
            });
            await api("/sync?job=roster", "POST");
          }, "Updating your team.")
        }
      >
        Yes, they left my team
      </button>
    </section>
  );
}
