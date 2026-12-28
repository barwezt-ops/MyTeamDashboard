// Inbound and outbound do different work, so Home shows one of them at a time.
import type { OutboundSettings } from "../db/outbound.js";
import { labelOf } from "../parse/normalize.js";
import type { DashboardData } from "./data.js";

export const sides = ["inbound", "outbound"] as const;
export type Side = (typeof sides)[number];

type Placed = { account: string; account2: string };

const isOutbound = (value: string, { accounts }: OutboundSettings) =>
  accounts.length
    ? accounts.some((name) => labelOf(name) === labelOf(value))
    : /\boutbound\b/i.test(value);

/** By either roster account. Everyone who is not outbound is inbound. */
export const sideOf = (agent: Placed, settings: OutboundSettings): Side =>
  isOutbound(agent.account, settings) || isOutbound(agent.account2, settings)
    ? "outbound"
    : "inbound";

/**
 * Scored on the outbound measures. KPI rules go by the main account, so
 * outbound work inside another account keeps that account's KPI.
 */
export const hasOutboundKpi = (agent: Placed, settings: OutboundSettings) =>
  isOutbound(agent.account, settings);

/** The same data for one side only. Everything else is calculated from it. */
export function forSide(
  data: DashboardData,
  side: Side,
  settings: OutboundSettings,
): DashboardData {
  const own = new Set(
    data.agents
      .filter((agent) => sideOf(agent, settings) === side)
      .map((agent) => agent.code),
  );
  const mine = <T extends { code: string }>(rows: T[]) =>
    rows.filter((row) => own.has(row.code));
  // A baseline is for the whole line, so a line both sides share has no gap to
  // show here. The Queues screen still shows it.
  const staffing = Object.fromEntries(
    Object.entries(data.settings.staffing).filter(([line]) => {
      const people = data.agents.filter(
        (agent) => agent.active && agent.line === line,
      );
      return people.length
        ? people.every((agent) => own.has(agent.code))
        : side === "inbound";
    }),
  );
  return {
    ...data,
    settings: { ...data.settings, staffing },
    agents: mine(data.agents),
    callDays: mine(data.callDays),
    lineHistory: mine(data.lineHistory),
    // An unmapped status is about the sheet, not about a person.
    flags: data.flags.filter(
      (flag) => flag.kind === "status-map" || own.has(flag.code),
    ),
  };
}

/** What each side of the switch says before it is opened. */
export function sideCounts(data: DashboardData, settings: OutboundSettings) {
  return Object.fromEntries(
    sides.map((side) => {
      const people = data.agents.filter(
        (agent) => agent.active && sideOf(agent, settings) === side,
      );
      const codes = new Set(people.map((agent) => agent.code));
      const urgent = new Set(
        data.flags
          .filter((flag) => flag.severity === "URGENT" && codes.has(flag.code))
          .map((flag) => flag.code),
      );
      return [side, { people: people.length, urgent: urgent.size }];
    }),
  ) as Record<Side, { people: number; urgent: number }>;
}
