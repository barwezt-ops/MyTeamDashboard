import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import bcrypt from "bcrypt";
import { afterAll, beforeAll, expect, it } from "vitest";
import { openDb } from "../src/db/db.js";
import { createApp } from "../src/index.js";
import { createSync } from "../src/sync/service.js";
import { mtdMismatchWarning } from "../src/api/dto.js";
import type { DashboardData } from "../src/v2/data.js";
import { fixtureConfig, seedAgents, seedV2Fixture } from "../../fixtures/v2.js";

const db = openDb(":memory:");
let server: Server;
let base: string;
let cookie: string;

beforeAll(async () => {
  const config = fixtureConfig();
  const sync = createSync(
    db,
    config,
    "fixture",
    () => new Date("2026-11-20T12:00:00Z"),
  );
  const password = "fixture-v2-password";
  const app = createApp(
    {
      PORT: 3000,
      DATA_DIR: ":memory:",
      SOURCE_MODE: "fixture",
      TZ: "Africa/Cairo",
      DASHBOARD_PASSWORD_HASH: await bcrypt.hash(password, 4),
      SESSION_SECRET: "fixture-v2-api-session-secret-12345",
    },
    config,
    db,
    sync,
  );
  seedV2Fixture(db);
  seedAgents(db, [["99003", "Casey Sample"]]);
  db.prepare(
    "UPDATE agents SET owner_group='covered' WHERE code='99003'",
  ).run();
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

const request = (method: string, path: string, body?: unknown) =>
  fetch(base + "/v2" + path, {
    method,
    headers: {
      Cookie: cookie,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const data = async () =>
  (await (await request("GET", "/data")).json()) as DashboardData;
const agent = async (code = "99001") =>
  (await data()).agents.find((row) => row.code === code)!;

it("validates owner corrections, keeps app precedence and undoes back to the sheet immediately", async () => {
  const path = "/corrections/99001/2026-11-19";
  const secret = "Synthetic local note";
  expect((await request("PUT", path, { label: "Sick", note: "" })).status).toBe(
    400,
  );
  expect(
    (await request("PUT", path, { label: "Guess", note: secret })).status,
  ).toBe(400);
  expect(
    (
      await request("PUT", "/corrections/99003/2026-11-19", {
        label: "Sick",
        note: secret,
      })
    ).status,
  ).toBe(404);
  expect(
    (
      await request("PUT", "/corrections/99001/2026-12-31", {
        label: "Sick",
        note: secret,
      })
    ).status,
  ).toBe(404);
  db.prepare(
    "INSERT INTO attendance_sheet_comments VALUES ('99001','2026-11-19','Annual','annual','PTO',0)",
  ).run();
  try {
    expect(
      (await request("PUT", path, { label: "Sick", note: secret })).status,
    ).toBe(204);
    const row = (await agent()).calendar.find(
      (day) => day.date === "2026-11-19",
    )!;
    expect(row.attendance).toMatchObject({
      status: "Sick",
      correction: { source: "app", note: secret },
    });
    const list = await (await request("GET", "/corrections")).json();
    expect(list).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "99001",
          date: "2026-11-19",
          source: "app",
          used: "Sick",
        }),
      ]),
    );
    expect((await request("DELETE", path)).status).toBe(204);
    expect(
      (await agent()).calendar.find((day) => day.date === "2026-11-19")
        ?.attendance,
    ).toMatchObject({ status: "PTO", correction: { source: "sheet" } });
  } finally {
    db.prepare("DELETE FROM attendance_sheet_comments").run();
    db.prepare("DELETE FROM attendance_corrections").run();
  }
});
it("reports empty current-cycle MTD and owner-only cell warnings without reusing stored totals", async () => {
  const prior = db
    .prepare("SELECT diagnostics FROM attendance_paste_state WHERE id=1")
    .pluck()
    .get() as string;
  const warnings = ["99001", "99003"].map((code) => ({
    tab: "Attendance",
    code,
    date: "2026-11-19",
    column: "Logout Time",
    error: "#VALUE!",
    rejected: false,
  }));
  try {
    db.prepare(
      "UPDATE attendance_paste_state SET diagnostics=? WHERE id=1",
    ).run(
      JSON.stringify({
        cycleStart: "2026-10-21",
        cycleEnd: "2026-11-20",
        mtdAvailable: false,
        warnings,
      }),
    );
    const status = await (
      await fetch(base + "/sync/status", { headers: { Cookie: cookie } })
    ).json();
    expect(status.mtdSyncedOn).toBeNull();
    expect(status.mtdMismatch).toEqual([]);
    expect(status.pasteWarnings).toEqual([warnings[0]]);
    expect((await agent()).counts.source).toBe("daily");
  } finally {
    db.prepare(
      "UPDATE attendance_paste_state SET diagnostics=? WHERE id=1",
    ).run(prior);
  }
});

const coaching = {
  code: "99001",
  date: "2026-11-20",
  type: "corrective",
  reasons: ["attendance"],
  evidence: ["99001|2026-11-19", "99001|2026-10-21|late"],
  whatHappened: "Synthetic facts",
  whatWasSaid: "Synthetic conversation",
  nextStep: "Logged in by 15:40",
  followUpDate: "2026-11-20",
  acknowledged: true,
  measure: "lateness",
  target: 0,
};

it("requires a session and covers the owner's team only", async () => {
  expect((await fetch(base + "/v2/data")).status).toBe(401);
  expect((await data()).agents.map((row) => row.code).sort()).toEqual([
    "99001",
    "99002",
    "99005",
  ]);
});

it("logs coaching with checked evidence and tracks its follow-up", async () => {
  for (const [change, status] of [
    [{ code: "99003" }, 404],
    [{ date: "2026-11-21" }, 400],
    [{ evidence: ["99002|2026-11-19"] }, 400],
    [{ followUpDate: "2026-11-19" }, 400],
    [{ followUpDate: null }, 400],
    [{ reasons: [] }, 400],
    [{ nextStep: "  " }, 400],
    [{ extra: true }, 400],
  ] as const)
    expect(
      (await request("POST", "/coachings", { ...coaching, ...change })).status,
      JSON.stringify(change),
    ).toBe(status);
  expect((await request("POST", "/coachings", coaching)).status).toBe(201);
  const row = await agent();
  expect(row.coachingDone).toBe(1);
  expect(row.coaching[0].outcome).toMatchObject({ result: "pending" });
  const followUp = row.followUps[0];
  expect(row.flags.some((f) => f.kind === "followup-" + followUp.id)).toBe(
    true,
  );
  expect(
    (await request("PATCH", `/followups/${followUp.id}`, { state: "kept" }))
      .status,
  ).toBe(204);
  expect((await agent()).flags.map((f) => f.kind)).not.toContain(
    "followup-" + followUp.id,
  );
  expect(
    (await request("PATCH", "/followups/999", { state: "kept" })).status,
  ).toBe(404);
});

it("creates, edits and deletes private tagged notes", async () => {
  const note = { date: "2026-11-20", body: "Private sample", tags: ["sample"] };
  expect(
    (await request("POST", "/notes", { ...note, code: "99003" })).status,
  ).toBe(404);
  expect(
    (await request("POST", "/notes", { ...note, code: "99001", body: "" }))
      .status,
  ).toBe(400);
  const created = await request("POST", "/notes", { ...note, code: "99001" });
  expect(created.status).toBe(201);
  const { id } = (await created.json()) as { id: number };
  expect(
    (await request("PATCH", `/notes/${id}`, { ...note, body: "Edited" }))
      .status,
  ).toBe(204);
  expect((await agent()).privateNotes[0]).toMatchObject({
    body: "Edited",
    tags: '["sample"]',
  });
  expect((await request("DELETE", `/notes/${id}`)).status).toBe(204);
  expect((await request("DELETE", `/notes/${id}`)).status).toBe(404);
});

it("merges partial settings and dismisses only the facts it was shown", async () => {
  let response = await request("PATCH", "/settings", {
    staffing: { "Sample inbound": 2 },
  });
  expect(await response.json()).toMatchObject({
    latenessIncidents: 3,
    staffing: { "Sample inbound": 2 },
  });
  response = await request("PATCH", "/settings", { missingMinutes: 30 });
  expect(await response.json()).toMatchObject({
    missingMinutes: 30,
    staffing: { "Sample inbound": 2 },
  });
  for (const bad of [{ missingDays: 2 }, { nonsense: 1 }, { qaBelow: 101 }])
    expect((await request("PATCH", "/settings", bad)).status).toBe(400);

  const flag = (await data()).flags.find((row) => row.kind === "late")!;
  const dismissal = { id: flag.id, token: flag.token, reason: "Discussed" };
  expect(
    (
      await request("POST", "/flags/dismiss", {
        ...dismissal,
        token: "0".repeat(64),
      })
    ).status,
  ).toBe(409);
  expect(
    (await request("POST", "/flags/dismiss", { ...dismissal, reason: " " }))
      .status,
  ).toBe(400);
  expect((await request("POST", "/flags/dismiss", dismissal)).status).toBe(204);
  expect((await data()).flags.map((row) => row.id)).not.toContain(flag.id);
  expect((await agent()).dismissals[0]).toMatchObject({ reason: "Discussed" });
});

it("names the team agents whose MTD and daily rows disagree", async () => {
  const log = db.prepare(
    "INSERT INTO sync_log(job,started_at,finished_at,ok,warnings) VALUES ('attendance',?,?,?,?)",
  );
  const run = (ok: number, warnings: string[]) =>
    log.run(
      "2026-11-20T10:00:00Z",
      "2026-11-20T10:00:00Z",
      ok,
      JSON.stringify(warnings),
    );
  const status = async () =>
    (await (
      await fetch(base + "/sync/status", { headers: { Cookie: cookie } })
    ).json()) as { mtdMismatch: unknown[] };
  // Covered agents are left out of the owner's team view.
  run(1, ["no change", mtdMismatchWarning + "99001,99003"]);
  // A failed read leaves the data, and so the warning, as it was.
  run(0, []);
  expect((await status()).mtdMismatch).toEqual([
    { code: "99001", name: "Avery Sample" },
  ]);
  run(1, []);
  expect((await status()).mtdMismatch).toEqual([]);
});

it("creates and edits owner template details and refuses other-team edits", async () => {
  const body = {
    code: "99001",
    date: "2026-11-20",
    type: "corrective",
    reasons: ["attendance"],
    evidence: [],
    whatHappened: "Synthetic",
    whatWasSaid: "",
    nextStep: "Synthetic",
    followUpDate: null,
    acknowledged: false,
    couldBeBetter: "Synthetic fact",
    wentWell: "Ownership",
    actionItems: ["First", "Second"],
    support: "SME session",
  };
  const created = await request("POST", "/coachings", body);
  expect(created.status).toBe(201);
  const { id } = await created.json();
  expect(
    (
      await request("PATCH", "/coachings/" + id, {
        ...body,
        couldBeBetter: "Updated fact",
        actionItems: ["Updated step"],
      })
    ).status,
  ).toBe(200);
  expect(
    db.prepare("SELECT * FROM coachings WHERE id=?").get(id),
  ).toMatchObject({
    what_happened: "Updated fact",
    next_step: "Updated step",
  });
  expect(
    (await request("PATCH", "/coachings/" + id, { ...body, code: "99003" }))
      .status,
  ).toBe(404);
  db.prepare("DELETE FROM coaching_details WHERE coaching_id=?").run(id);
  db.prepare("DELETE FROM coachings WHERE id=?").run(id);
});

it("marks outside coaching, updates KPI and pace, preserves source on edit and undoes only outside rows", async () => {
  const before = await agent();
  const marked = await request("POST", "/coachings/outside", {
    code: "99001",
    date: "2026-11-20",
    note: "Synthetic outside conversation",
  });
  expect(marked.status).toBe(201);
  const { id } = await marked.json();
  const after = await agent();
  expect(after.coachingDone).toBe(before.coachingDone + 1);
  expect(
    after.flags.filter((f) => f.kind === "pace").length,
  ).toBeLessThanOrEqual(before.flags.filter((f) => f.kind === "pace").length);
  expect(
    db.prepare("SELECT * FROM coachings WHERE id=?").get(id),
  ).toMatchObject({
    what_happened: "Synthetic outside conversation",
    next_step: "\u2014",
  });
  expect(
    db
      .prepare("SELECT source FROM coaching_details WHERE coaching_id=?")
      .get(id),
  ).toEqual({ source: "outside" });
  const view = await (await request("GET", "/coaching")).json();
  expect(
    view.fairness.find((a: { code: string }) => a.code === "99001").cycle
      .outside,
  ).toBe(1);
  expect(
    (
      await request("PATCH", "/coachings/" + id, {
        code: "99001",
        date: "2026-11-20",
        type: "corrective",
        reasons: ["attendance"],
        evidence: [],
        whatHappened: "Synthetic detail",
        whatWasSaid: "",
        nextStep: "First",
        followUpDate: "2026-11-27",
        acknowledged: false,
        couldBeBetter: "Synthetic detail",
        wentWell: "Ownership",
        actionItems: ["First"],
        source: "app",
      })
    ).status,
  ).toBe(200);
  expect(
    db
      .prepare("SELECT source FROM coaching_details WHERE coaching_id=?")
      .get(id),
  ).toEqual({ source: "outside" });
  expect((await request("DELETE", "/coachings/" + id)).status).toBe(204);
  expect((await agent()).coachingDone).toBe(before.coachingDone);
  expect(
    db.prepare("SELECT 1 FROM coaching_details WHERE coaching_id=?").get(id),
  ).toBeUndefined();
  expect(
    db.prepare("SELECT 1 FROM coaching_followups WHERE coaching_id=?").get(id),
  ).toBeUndefined();
  const app = await request("POST", "/coachings", {
    code: "99001",
    date: "2026-11-20",
    type: "corrective",
    reasons: ["attendance"],
    evidence: [],
    whatHappened: "Synthetic",
    whatWasSaid: "",
    nextStep: "First",
    followUpDate: null,
    acknowledged: false,
  });
  const appId = (await app.json()).id;
  expect((await request("DELETE", "/coachings/" + appId)).status).toBe(400);
  expect(
    (
      await request("POST", "/coachings/outside", {
        code: "99003",
        date: "2026-11-20",
      })
    ).status,
  ).toBe(404);
  expect(
    (
      await request("POST", "/coachings/outside", {
        code: "99001",
        date: "2099-01-01",
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await request("POST", "/coachings/outside", {
        code: "99001",
        date: "2026-11-20",
        note: "One\nTwo",
      })
    ).status,
  ).toBe(400);
  db.prepare("DELETE FROM coaching_details WHERE coaching_id=?").run(appId);
  db.prepare("DELETE FROM coachings WHERE id=?").run(appId);
});

it("refuses closed follow-up date changes with the exact outcome message and still permits open dates", async () => {
  const body = {
    code: "99001",
    date: "2026-11-20",
    type: "corrective",
    reasons: ["attendance"],
    evidence: [],
    whatHappened: "Synthetic fact",
    whatWasSaid: "",
    nextStep: "Synthetic step",
    followUpDate: "2026-11-27",
    acknowledged: false,
  };
  const created = await request("POST", "/coachings", body),
    id = (await created.json()).id;
  expect(created.status).toBe(201);
  try {
    for (const state of ["done", "kept", "not kept"]) {
      db.prepare(
        "UPDATE coaching_followups SET state=? WHERE coaching_id=?",
      ).run(state, id);
      for (const followUpDate of [null, "2026-11-28"]) {
        const response = await request("PATCH", "/coachings/" + id, {
          ...body,
          followUpDate,
        });
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({
          error: "This follow-up already has an outcome",
        });
      }
      expect(
        (
          await request("PATCH", "/coachings/" + id, {
            ...body,
            whatHappened: "Allowed synthetic edit",
          })
        ).status,
      ).toBe(200);
      expect(
        db
          .prepare(
            "SELECT date,state FROM coaching_followups WHERE coaching_id=?",
          )
          .get(id),
      ).toEqual({ date: body.followUpDate, state });
    }
    db.prepare(
      "UPDATE coaching_followups SET state='open' WHERE coaching_id=?",
    ).run(id);
    expect(
      (
        await request("PATCH", "/coachings/" + id, {
          ...body,
          followUpDate: "2026-11-28",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await request("PATCH", "/coachings/" + id, {
          ...body,
          followUpDate: null,
        })
      ).status,
    ).toBe(200);
  } finally {
    db.prepare("DELETE FROM coaching_details WHERE coaching_id=?").run(id);
    db.prepare("DELETE FROM coaching_followups WHERE coaching_id=?").run(id);
    db.prepare("DELETE FROM coachings WHERE id=?").run(id);
  }
});

it("validates the missing-days/window pair before either settings save and returns its inline error", async () => {
  const initial = await (await request("GET", "/settings")).json();
  const rows = () => ({
    legacy: db.prepare("SELECT * FROM owner_settings ORDER BY key").all(),
    preferences: db
      .prepare("SELECT * FROM coaching_preferences ORDER BY id")
      .all(),
  });
  try {
    for (const pair of [
      { missingDays: 3, missingWindowDays: null },
      { missingDays: null, missingWindowDays: 5 },
    ]) {
      const before = rows();
      const response = await request("PATCH", "/settings", {
        ...pair,
        followUpDays: 19,
      });
      expect(response.status).toBe(400);
      expect((await response.json()).error).toContain(
        "Set both missing days and its window",
      );
      expect(rows()).toEqual(before);
    }
    const badPreferences = rows();
    expect(
      (
        await request("PATCH", "/settings", {
          missingDays: 3,
          missingWindowDays: 5,
          followUpDays: 1.5,
        })
      ).status,
    ).toBe(400);
    expect(rows()).toEqual(badPreferences);
    expect(
      (
        await request("PATCH", "/settings", {
          missingDays: 3,
          missingWindowDays: 5,
          followUpDays: 19,
        })
      ).status,
    ).toBe(200);
    expect(await (await request("GET", "/settings")).json()).toMatchObject({
      missingDays: 3,
      missingWindowDays: 5,
      followUpDays: 19,
    });
  } finally {
    expect((await request("PATCH", "/settings", initial)).status).toBe(200);
  }
});
