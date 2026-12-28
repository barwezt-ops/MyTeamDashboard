import type { Agent } from "../api/dto.js";
import type { Config } from "../config.js";
import { checkColumns, indexOf, pick } from "./columns.js";
import { codeOf, labelOf, parseDate } from "./normalize.js";

export const sensitiveHeader = (header: string) =>
  /phone|email|laptop|american|comment|allow|wfm\s+commen\b|medical\s+per\s+day|internet\s+per\s+day/i.test(
    header,
  );

export function masterHeaderMismatches(rows: string[][], config: Config) {
  const { columns, headerRows, expectHeaders, status } = config.sources.master;
  if (headerRows === 0) return [];
  const header = labelOf(status && rows[0]?.[indexOf(status.column)]);
  const wrong =
    status && (sensitiveHeader(header) || header !== labelOf(status.header));
  const mismatches: string[] = (
    Object.keys(columns) as (keyof typeof columns)[]
  ).filter((field) => {
    const header = labelOf(rows[0]?.[indexOf(columns[field])]);
    const expected = expectHeaders?.[field];
    return (
      sensitiveHeader(header) ||
      (expected !== undefined && header !== labelOf(expected))
    );
  });
  return wrong ? [...mismatches, "status"] : mismatches;
}

/** The line the roster sheet gives someone, when the owner has mapped it. */
export function rosterLine(
  config: Config,
  agent: Pick<Agent, "account" | "account2">,
) {
  const lines = Object.entries(config.sources.master.lines ?? {});
  const named = (value: string) =>
    lines.find(([name]) => labelOf(name) === labelOf(value))?.[1];
  return named(agent.account2) ?? named(agent.account) ?? null;
}

export function parseMaster(rows: string[][], config: Config, today: string) {
  const { columns, headerRows, status } = config.sources.master;
  const left = new Set(status?.left.map(labelOf));
  const [mismatch] = masterHeaderMismatches(rows, config);
  if (mismatch) throw new Error("COLUMN_HEADER_MISMATCH:" + mismatch);
  const warnings = checkColumns(
    rows,
    {
      code: columns.code,
      name: columns.name,
      dtl: columns.dtl,
      tl: columns.tl,
    },
    headerRows,
  );
  const seen = new Set<string>();
  const agents: Agent[] = [];
  /** Codes the tab still lists, but under somebody else. */
  const elsewhere = new Map<string, { dtl: string; tl: string }>();
  const own = labelOf(config.me.rosterName);
  const cover = new Set(config.me.alsoCover.map(labelOf));
  let dropped = 0;
  for (const row of rows.slice(headerRows)) {
    const raw = pick(row, columns);
    const code = codeOf(raw.code);
    if (!code) continue;
    if (seen.has(code)) {
      dropped++;
      continue;
    }
    seen.add(code);
    const leads = [labelOf(raw.dtl), labelOf(raw.tl)];
    const ownerGroup = leads.includes(own)
      ? "mine"
      : leads.some((lead) => cover.has(lead))
        ? "covered"
        : null;
    if (!ownerGroup) {
      elsewhere.set(code, { dtl: raw.dtl, tl: raw.tl });
      continue;
    }
    const lastWorkingDay = parseDate(raw.lastWorkingDay, {
      dateOrder: config.dateOrder,
    });
    agents.push({
      code,
      ownerGroup,
      firstName: raw.name.split(/\s+/)[0],
      fullName: raw.name,
      account: raw.account,
      account2: raw.account2,
      dtl: raw.dtl,
      tl: raw.tl,
      stl: raw.stl,
      title: raw.title,
      hireDate: parseDate(raw.hireDate, { dateOrder: config.dateOrder }),
      lastWorkingDay,
      active:
        (!lastWorkingDay || lastWorkingDay > today) &&
        !(status && left.has(labelOf(row[indexOf(status.column)]))),
    });
  }
  if (dropped) warnings.push("DUPLICATE_CODES_DROPPED:" + dropped);
  return { agents, warnings, elsewhere };
}
