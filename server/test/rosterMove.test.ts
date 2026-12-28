import { afterEach, expect, it, vi } from "vitest";
import { coveredConfig } from "./sample.js";
import { openDb } from "../src/db/db.js";
import { agentsOf, eventsOf, lastRun } from "../src/db/repo.js";
import {
  approveRoster,
  rosterHold,
  rosterHoldView,
} from "../src/db/rosterHold.js";
import { createSync } from "../src/sync/service.js";
import * as fixtures from "../src/fetch/fixtures.js";

afterEach(() => vi.restoreAllMocks());

const header =
  "Hiring Date,Code,Name,Account,Account 2,Client Name,Deputy Team Leader,Team Leader,Senior TL,Operations Manager,Title,American Name,Last working day".split(
    ",",
  );
const person = (code: number, lead: string) => [
  "1/12/2025",
  String(code),
  `Person ${code}`,
  "Support",
  "Inbound",
  "",
  lead,
  "Sample Manager",
  "",
  "",
  "Agent",
  "",
  "",
];
const range = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => from + i);
/** Another lead's own people, never on this team. */
const others = range(99500, 8).map((code) => person(code, "Other Lead"));

function setup() {
  let rows: string[][] = [];
  vi.spyOn(fixtures, "readFixture").mockImplementation(() => ({
    bytes: 0,
    rows: [header, ...rows],
  }));
  const config = coveredConfig();
  config.me.alsoCover = [];
  const db = openDb(":memory:");
  const sync = createSync(
    db,
    config,
    "fixture",
    () => new Date("2026-11-23T09:00:00Z"),
  );
  return {
    db,
    run: (next: string[][]) => {
      rows = next;
      return sync.start("roster")!;
    },
    active: () =>
      agentsOf(db)
        .filter((agent) => agent.active)
        .map((agent) => agent.code),
  };
}
const team = range(99201, 22);
const stay = team.slice(9);
const join = range(99301, 5);

it("accepts a big reshuffle when the tab shows who has them now", async () => {
  const { db, run, active } = setup();
  expect(
    await run([...team.map((code) => person(code, "Demo Lead")), ...others]),
  ).toBe(true);
  expect(active()).toHaveLength(22);
  // 9 of 22 (41%) go to another lead and 5 people join.
  expect(
    await run([
      ...stay.map((code) => person(code, "Demo Lead")),
      ...join.map((code) => person(code, "Demo Lead")),
      ...team.slice(0, 9).map((code) => person(code, "Other Lead")),
      ...others,
    ]),
  ).toBe(true);
  expect(active().sort()).toEqual([...stay, ...join].map(String).sort());
  const moved = eventsOf(db, "2026-11-01").filter(
    (event) => event.type === "moved",
  );
  expect(moved).toHaveLength(9);
  expect(moved[0].detail).toBe(
    "Demo Lead / Sample Manager → Other Lead / Sample Manager",
  );
  expect(rosterHold(db)).toBeNull();
  // Nobody is moved twice by the next sync.
  await run([...stay, ...join].map((code) => person(code, "Demo Lead")));
  expect(
    eventsOf(db, "2026-11-01").filter((event) => event.type === "moved"),
  ).toHaveLength(9);
  db.close();
});

it("still refuses when the owner's own name changed or people vanished", async () => {
  const { db, run, active } = setup();
  await run([...team.map((code) => person(code, "Demo Lead")), ...others]);
  // A respelled name takes only this team's people with it.
  for (const lead of ["Demo Leed", "", "#REF!"]) {
    expect(
      await run([
        ...stay.map((code) => person(code, "Demo Lead")),
        ...team.slice(0, 9).map((code) => person(code, lead)),
        ...others,
        ...(lead === "#REF!" ? [person(99600, "#REF!")] : []),
      ]),
    ).toBe(false);
    expect(lastRun(db, "roster")?.error).toBe("ROSTER_DROP_SUSPICIOUS");
    expect(active()).toHaveLength(22);
  }
  expect(rosterHoldView(db)).toMatchObject({
    total: 22,
    people: team
      .slice(0, 9)
      .map((code) => ({ code: String(code), name: `Person ${code}` })),
  });
  db.close();
});

it("lets the owner confirm a refused drop, for exactly those people", async () => {
  const { db, run, active } = setup();
  await run(team.map((code) => person(code, "Demo Lead")));
  const next = stay.map((code) => person(code, "Demo Lead"));
  expect(await run(next)).toBe(false);
  expect(approveRoster(db, ["99201"])).toBe(false);
  expect(approveRoster(db, team.slice(0, 9).map(String))).toBe(true);
  expect(rosterHoldView(db)).toBeNull();
  // Someone else going missing as well is not covered by that answer.
  expect(await run(next.slice(8))).toBe(false);
  expect(rosterHoldView(db)?.people).toHaveLength(8);
  expect(active()).toHaveLength(22);
  await run(next);
  approveRoster(db, rosterHold(db)!.codes);
  expect(await run(next)).toBe(true);
  expect(active()).toHaveLength(13);
  expect(rosterHold(db)).toBeNull();
  db.close();
});
