import type { Agent } from "../api/dto.js";
import { labelOf } from "../parse/normalize.js";

type Leads = { dtl: string; tl: string };

/** Refused: too many people vanished without the tab saying where they went. */
export class RosterDrop extends Error {
  constructor(
    readonly codes: string[],
    readonly total: number,
  ) {
    super("ROSTER_DROP_SUSPICIOUS");
  }
}

/**
 * People the tab now lists under another lead. The new lead must also have
 * people who were never on this team, so a misspelled or damaged name for the
 * owner is not mistaken for a move.
 */
function reassigned(previous: Agent[], elsewhere: Map<string, Leads>) {
  const known = new Set(previous.map((agent) => agent.code));
  const leads = new Set(
    [...elsewhere]
      .filter(([code]) => !known.has(code))
      .map(([, row]) => labelOf(row.dtl))
      .filter((lead) => /\p{L}/u.test(lead) && !lead.startsWith("#")),
  );
  return new Map(
    [...elsewhere].filter(([, row]) => leads.has(labelOf(row.dtl))),
  );
}

export function rosterChanges(
  previous: Agent[],
  incoming: Agent[],
  elsewhere: Map<string, Leads> = new Map(),
  /** Codes the owner confirmed are really gone. */
  approved: ReadonlySet<string> = new Set(),
) {
  if (!incoming.length) throw new Error("NO_TEAM_ROWS");
  const current = new Map(incoming.map((agent) => [agent.code, agent]));
  const before = new Map(previous.map((agent) => [agent.code, agent]));
  const active = previous.filter((agent) => agent.active);
  const missing = active.filter((agent) => !current.has(agent.code));
  const moved = reassigned(previous, elsewhere);
  const unexplained = missing.filter(
    (agent) => !moved.has(agent.code) && !approved.has(agent.code),
  );
  if (active.length && unexplained.length / active.length > 0.3)
    throw new RosterDrop(
      unexplained.map((agent) => agent.code),
      active.length,
    );
  const agents = [
    ...incoming,
    ...missing.map((agent) => ({
      ...agent,
      ...moved.get(agent.code),
      active: false,
    })),
  ];
  const events = agents.flatMap((agent) => {
    const old = before.get(agent.code);
    const type = !old
      ? "new"
      : old.active && !agent.active
        ? moved.has(agent.code) && !current.has(agent.code)
          ? "moved"
          : "left"
        : !old.active && agent.active
          ? "rejoined"
          : old.active &&
              (labelOf(old.dtl) !== labelOf(agent.dtl) ||
                labelOf(old.tl) !== labelOf(agent.tl))
            ? "moved"
            : null;
    const department =
      old?.active && agent.active && old.account2 !== agent.account2
        ? [
            {
              code: agent.code,
              type: "department",
              detail: (old.account2 || "") + " → " + (agent.account2 || ""),
            },
          ]
        : [];
    return [
      ...department,
      ...(type
        ? [
            {
              code: agent.code,
              type,
              detail:
                type === "moved"
                  ? [old?.dtl, old?.tl].filter(Boolean).join(" / ") +
                    " → " +
                    [agent.dtl, agent.tl].filter(Boolean).join(" / ")
                  : "",
            },
          ]
        : []),
    ];
  });
  return { agents, events };
}
