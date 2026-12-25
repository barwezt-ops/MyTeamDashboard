import { expect, it } from "vitest";
import { openDb } from "../src/db/db.js";
import { saveComfort, syncSummary } from "../src/db/comfort.js";
import { agentsOf, discrepanciesOf } from "../src/db/repo.js";
import {
  prepareAttendancePaste,
  storeAttendancePaste,
} from "../src/sync/attendancePaste.js";
import { dashboardData } from "../src/v2/data.js";
import { profileView } from "../src/v2/profile.js";
import { boardView } from "../src/v2/board.js";
import {
  ladderStanding,
  pasteAdvice,
  quickTags,
  readLine,
  trackPaste,
} from "../src/v2/comfort.js";
import { ownerBackup, restoreOwner } from "../src/v2/backup.js";
import {
  fakePaste,
  fixtureConfig,
  seedAgents,
  type FakeDay,
} from "../../fixtures/v2.js";

const today = "2026-11-26";
const code = "99001";
const config = fixtureConfig();
config.sources.attendance.enabled = true;

function load(db: ReturnType<typeof openDb>, rows: FakeDay[]) {
  const source = fakePaste(rows);
  const paste = prepareAttendancePaste(
    source.attendance,
    source.mtd,
    config,
    agentsOf(db),
  );
  trackPaste(db, config, today, paste, () =>
    storeAttendancePaste(db, paste, today, today + "T10:00:00Z", 21),
  );
}
const late = (date: string, minutes: number): FakeDay => ({
  code,
  date,
  late: minutes,
});
const three = [
  late("2026-11-23", 10),
  late("2026-11-24", 20),
  late("2026-11-25", 30),
];
function setup() {
  const db = openDb(":memory:");
  seedAgents(db, [
    [code, "Avery Sample"],
    ["99002", "Jordan Sample"],
  ]);
  return db;
}

it("says what a new paste added, cleared and changed, and what was read", () => {
  const db = setup();
  try {
    load(db, three.slice(0, 2));
    // The first paste has nothing to compare with.
    expect(syncSummary(db).changes).toBeUndefined();
    expect(readLine(syncSummary(db).read!)).toContain("1 agent, 23 Nov");
    load(db, three);
    expect(syncSummary(db).changes!.new).toContainEqual({
      code,
      name: "Avery S.",
      reason: "3 lateness incidents this cycle",
    });
    load(db, [...three, late("2026-11-22", 5)]);
    expect(syncSummary(db).changes!.changed.length).toBeGreaterThan(0);
    load(
      db,
      [...three, late("2026-11-22", 5)].map((day) => ({ ...day, late: 0 })),
    );
    expect(syncSummary(db).changes!.cleared.map((row) => row.reason)).toContain(
      "4 lateness incidents this cycle",
    );
    expect(discrepanciesOf(db)).toEqual([]);
  } finally {
    db.close();
  }
});

it("explains a refused paste in plain words", () => {
  expect(pasteAdvice("Attendance requires one WFM Status header.")).toContain(
    'keep exactly one column headed "WFM Status"',
  );
  expect(
    pasteAdvice(
      "Attendance contains duplicate team code/date rows. (99001 on 2026-11-23)",
    ),
  ).toContain("delete the repeated row");
});

it("splits lateness, shows the owner's ladder and copies a factual summary", () => {
  const db = setup();
  try {
    load(db, [...three, { code, date: "2026-11-22", status: "Sick" }]);
    const data = dashboardData(db, config, today);
    const ladder = [
      { count: 2, from: 1, to: 15, result: "Demo step A" },
      { count: 3, from: 16, to: null, result: "Demo step B" },
    ];
    const view = profileView(data, code, [], ladder)!;
    expect(view.lateness.split).toBe(
      "Up to 15 min: 1 (10m) · Over 15 min: 2 (50m)",
    );
    expect(view.lateness.ladder).toEqual([
      {
        range: "1 to 15 min",
        count: 1,
        reached: null,
        next: "The next one means: Demo step A.",
      },
      {
        range: "16 min and over",
        count: 2,
        reached: null,
        next: "The next one means: Demo step B.",
      },
    ]);
    expect(ladderStanding([], [])).toEqual([]);
    expect(view.oneOnOne).toContain("Late: 3 times, 1h 0m");
    expect(view.oneOnOne).not.toMatch(/sick/i);
  } finally {
    db.close();
  }
});

it("switches a pattern type off, tags quick filters and survives a backup", () => {
  const db = setup();
  try {
    load(
      db,
      ["2026-11-02", "2026-11-09", "2026-11-16"].map((date) => late(date, 10)),
    );
    const patterns = () =>
      dashboardData(db, config, today).agents.find((a) => a.code === code)!
        .patterns.length;
    expect(patterns()).toBe(1);
    saveComfort(db, { quietPatterns: ["late-weekday"] });
    expect(patterns()).toBe(0);
    const backup = ownerBackup(db);
    saveComfort(db, { quietPatterns: [] });
    restoreOwner(db, backup);
    expect(patterns()).toBe(0);

    load(db, [
      { code, date: "2026-11-25", status: "Annual" },
      { code, date: today },
    ]);
    const data = dashboardData(db, config, today);
    expect(quickTags(data, new Set([code]), () => false).get(code)).toEqual([
      "Back today",
      "Open WFM request",
    ]);
    data.settings.staffing = { "No line recorded": 5 };
    expect(boardView(data).nextFortnight[0]).toMatchObject({ baseline: 5 });
  } finally {
    db.close();
  }
});
