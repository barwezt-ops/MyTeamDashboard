import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import bcrypt from "bcrypt";
import { afterAll, beforeAll, expect, it } from "vitest";
import { openDb } from "../src/db/db.js";
import { loadConfig } from "../src/config.js";
import { agentsOf } from "../src/db/repo.js";
import { createApp } from "../src/index.js";
import { createSync } from "../src/sync/service.js";
import {
  prepareAttendancePaste,
  storeAttendancePaste,
} from "../src/sync/attendancePaste.js";
import { refreshAttendanceRules } from "../src/rules/index.js";
import { dashboardData } from "../src/v2/data.js";
import { coachingTotals } from "../src/v2/home.js";
import { ownerBackup, restoreOwner } from "../src/v2/backup.js";
import { ownerBackup as rollbackBackup } from "./fixtures/ownerBackup7f9016c.js";
import { readSettings, saveSettings } from "../src/v2/settings.js";
import {
  fakePaste,
  fixtureConfig,
  seedAgents,
  type FakeDay,
} from "../../fixtures/v2.js";

const today = "2026-11-26";
const config = fixtureConfig();
config.sources.attendance.enabled = true;
const dates = ["2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25"];
const db = openDb(":memory:");
let server: Server;
let base: string;
let cookie: string;

function load(rows: FakeDay[]) {
  const source = fakePaste(rows);
  storeAttendancePaste(
    db,
    prepareAttendancePaste(source.attendance, source.mtd, config, agentsOf(db)),
    today,
    today + "T10:00:00Z",
    21,
  );
  refreshAttendanceRules(db, today, true);
}

beforeAll(async () => {
  const sync = createSync(
    db,
    config,
    "fixture",
    () => new Date(today + "T12:00:00Z"),
  );
  const password = "fixture-people-password";
  const app = createApp(
    {
      PORT: 3000,
      DATA_DIR: ":memory:",
      SOURCE_MODE: "fixture",
      TZ: "Africa/Cairo",
      DASHBOARD_PASSWORD_HASH: await bcrypt.hash(password, 4),
      SESSION_SECRET: "fixture-people-session-secret-12345",
    },
    config,
    db,
    sync,
  );
  seedAgents(db, [
    ["99001", "Avery Sample"],
    ["99002", "Jordan Sample"],
    ["99003", "Casey Sample"],
  ]);
  saveSettings(db, { ...readSettings(db), latenessIncidents: 3 });
  load(
    ["99001", "99002"].flatMap((code) =>
      dates.map((date) => ({ code, date, late: 5 })),
    ),
  );
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api";
  const login = await fetch(base + "/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  cookie = login.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
});

const request = async (method: string, path: string, body?: unknown) => {
  const response = await fetch(base + "/v2" + path, {
    method,
    headers: {
      Cookie: cookie,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: response.status,
    body: response.status === 204 ? null : await response.json(),
  };
};
const data = () => dashboardData(db, config, today);
const agent = (code: string) => data().agents.find((row) => row.code === code)!;
const kinds = (code: string) => agent(code).flags.map((flag) => flag.kind);

it("marks a leaver, keeps history, works the checklist and brings them back", async () => {
  expect(kinds("99001")).toContain("late");
  const target = coachingTotals(data()).total;
  const marked = await request("PUT", "/departures/99001", {
    lastWorkingDay: "2026-11-23",
    kind: "Resigned",
    note: "private departure note",
  });
  expect(marked.status).toBe(200);
  const gone = agent("99001");
  expect(gone.active).toBe(false);
  expect(gone.left).toMatchObject({ date: "2026-11-23", type: "Resigned" });
  // Days after the last working day are not theirs; earlier ones stay.
  expect(gone.calendar.filter((day) => day.attendance)).toHaveLength(2);
  expect(kinds("99001")).toEqual(["leaver-checklist"]);
  expect(coachingTotals(data()).total).toBeLessThan(target);
  expect(
    db
      .prepare(
        "SELECT COUNT(*) FROM discrepancies WHERE code='99001' AND state='open' AND date>'2026-11-23'",
      )
      .pluck()
      .get(),
  ).toBe(0);

  const person = (await request("GET", "/people/99001")).body as {
    stillListed: boolean;
    email: { headers: string[]; rows: string[][] };
    checklist: { item: string; state: string }[];
  };
  expect(person.stillListed).toBe(true);
  expect(person.email.headers).toContain("Request type");
  expect(person.email.rows[0]).toContain("Resigned");
  expect(person.checklist).toHaveLength(7);
  for (const row of person.checklist)
    await request("PUT", "/departures/99001/checks", {
      item: row.item,
      state: "done",
    });
  expect(kinds("99001")).toEqual([]);

  const backup = JSON.stringify(ownerBackup(db));
  expect(backup).not.toContain("private departure note");
  expect((await request("DELETE", "/departures/99001")).status).toBe(200);
  expect(agent("99001").active).toBe(true);
  expect(kinds("99001")).toContain("late");
});

it("asks when WFM shows someone terminated and stops flags from that date", async () => {
  load([{ code: "99002", date: "2026-11-25", status: "Terminated" }]);
  expect(kinds("99002")).toEqual(["leaver"]);
  expect(agent("99002").flags[0].reason).toContain("since 25 Nov");
  expect(
    (
      await request("POST", "/departures/99002/still-here", {
        since: "2026-11-25",
      })
    ).status,
  ).toBe(200);
  expect(kinds("99002")).toContain("late");
});

it("pauses an agent and excuses another from the coaching target", async () => {
  const before = coachingTotals(data());
  expect(
    (
      await request("PUT", "/pauses/99001", {
        from: "2026-11-21",
        reason: "Maternity",
      })
    ).status,
  ).toBe(200);
  expect(kinds("99001")).toEqual([]);
  // Attendance still shows.
  expect(agent("99001").calendar.some((day) => day.attendance)).toBe(true);
  expect(
    (await request("PUT", "/excused/99002", { reason: "Joined late" })).status,
  ).toBe(200);
  const totals = coachingTotals(data());
  expect(totals.excused).toBe(2);
  expect(totals.total).toBe(before.total - 2 * totals.target);
  expect(kinds("99002")).not.toContain("pace");
  expect((await request("DELETE", "/pauses/99001/2026-11-21")).status).toBe(
    200,
  );
  await request("PUT", "/excused/99002", { reason: "" });
  expect(coachingTotals(data()).excused).toBe(0);
});

it("adds an agent by hand and restores them from a backup", async () => {
  const added = await request("POST", "/agents", {
    code: "99009",
    name: "Riley Sample",
    line: "Demo line",
    hireDate: "2026-11-24",
  });
  expect(added.status).toBe(200);
  expect(agent("99009")).toMatchObject({
    handAdded: true,
    line: "Demo line",
    active: true,
  });
  expect(
    (await request("POST", "/agents", { code: "99009", name: "Again" })).status,
  ).toBe(400);
  // Days before the hire date never count as missing.
  load([{ code: "99009", date: "2026-11-22", missing: 90 }]);
  expect(agent("99009").counts.missingMinutes).toBe(0);
  const backup = ownerBackup(db);
  db.prepare("DELETE FROM agents WHERE code='99009'").run();
  db.transaction(() => restoreOwner(db, backup))();
  expect(agentsOf(db).some((row) => row.code === "99009")).toBe(true);
  // The previous release must still read the database after a rollback.
  expect(() => rollbackBackup(db)).not.toThrow();
});

it("keeps a hand-added agent through a roster sync that does not list them", async () => {
  const roster = openDb(":memory:");
  const sync = createSync(
    roster,
    loadConfig(),
    "fixture",
    () => new Date(today + "T12:00:00Z"),
  );
  expect(await sync.start("roster")).toBe(true);
  seedAgents(roster, [["99009", "Riley Sample"]]);
  roster
    .prepare(
      "INSERT INTO owner_agents(code,first_name,full_name) VALUES ('99009','Riley','Riley Sample')",
    )
    .run();
  expect(await sync.start("roster")).toBe(true);
  expect(agentsOf(roster).find((row) => row.code === "99009")?.active).toBe(
    true,
  );
  roster.close();
});
