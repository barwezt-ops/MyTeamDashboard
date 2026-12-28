import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import bcrypt from "bcrypt";
import { afterEach, beforeEach, expect, it } from "vitest";
import { seedCalls } from "../../fixtures/calls.js";
import {
  demoRule,
  demoOutbound,
  demoOutboundRule,
} from "../../fixtures/kpi.js";
import {
  seedOutbound,
  seedTeam,
  teamConfig,
  TEAM_TODAY,
} from "../../fixtures/team.js";
import { openDb, type Db } from "../src/db/db.js";
import { saveKpi, type KpiRule } from "../src/db/kpi.js";
import {
  outboundNumbers,
  outboundSettings,
  outboundWork,
  saveOutbound,
  saveOutboundNumbers,
  type OutboundWork,
} from "../src/db/outbound.js";
import { createApp } from "../src/index.js";
import { createSync } from "../src/sync/service.js";
import { ownerBackup, restoreOwner } from "../src/v2/backup.js";
import { lineChanges } from "../src/v2/board.js";
import { callsView } from "../src/v2/calls.js";
import { dashboardData } from "../src/v2/data.js";
import { homeView } from "../src/v2/home.js";
import { agentKpi, kpiTargetsView } from "../src/v2/kpi.js";
import { draftPoints } from "../src/v2/mpr.js";
import { forSide, sideCounts, sideOf } from "../src/v2/sides.js";

const cycle = "2026-11-21";
const config = teamConfig();
let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
  seedTeam(db);
  seedCalls(db);
  seedOutbound(db);
});
afterEach(() => void db.close());

const data = () => dashboardData(db, config, TEAM_TODAY);
const agent = (code: string) => data().agents.find((row) => row.code === code)!;
const rules: KpiRule[] = [demoRule, demoOutboundRule];
const work = (change: Partial<OutboundWork> = {}): OutboundWork => ({
  settings: demoOutbound,
  numbers: {
    teamAverage: 40,
    people: {
      "99113": { eod: 44, tracker: 97, escalations: 0 },
      "99114": { eod: 31.5, tracker: null, escalations: 2 },
    },
  },
  cycle,
  ...change,
});

it("splits the team by roster account, with everyone else inbound", () => {
  const settings = outboundSettings(db);
  expect(settings).toMatchObject({ accounts: [], tasks: [], trackerMin: null });
  const place = (account: string, account2: string, accounts: string[] = []) =>
    sideOf({ account, account2 }, { ...settings, accounts });
  expect(place("Demo Outbound", "")).toBe("outbound");
  expect(place("Demo Dental", "Dental Work Outbound")).toBe("outbound");
  expect(place("Demo Dental", "Dental/inbound")).toBe("inbound");
  expect(place("Special desk", "", ["special  desk"])).toBe("outbound");
  expect(place("Demo Outbound", "", ["Special desk"])).toBe("inbound");
  expect(sideCounts(data(), settings)).toMatchObject({
    inbound: { people: 12 },
    outbound: { people: 4 },
  });
});

it("builds each Home from its own people only", () => {
  const settings = outboundSettings(db);
  const team = data();
  const [inbound, outbound] = (["inbound", "outbound"] as const).map((side) =>
    forSide(team, side, settings),
  );
  const codes = outbound.agents.map((row) => row.code).sort();
  expect(codes).toEqual(["99113", "99114", "99115", "99116"]);
  expect(inbound.agents).toHaveLength(12);
  expect(inbound.flags.length + outbound.flags.length).toBe(team.flags.length);
  const home = homeView(outbound);
  expect(home.floor.team).toBe(4);
  expect(home.week.rows.every((row) => codes.includes(row.code))).toBe(true);
  // Half of a shared line is not short of the whole line's baseline.
  const line = outbound.agents[0].line!;
  const shared = team.agents.some(
    (row) => row.line === line && !codes.includes(row.code),
  );
  expect(shared).toBe(true);
  const based = {
    ...team,
    settings: { ...team.settings, staffing: { [line]: 16, Empty: 1 } },
  };
  expect(forSide(based, "outbound", settings).settings.staffing).toEqual({});
  expect(forSide(based, "inbound", settings).settings.staffing).toEqual({
    Empty: 1,
  });
});

it("takes the line from the roster sheet once its accounts are mapped", () => {
  const before = data();
  // The queue tab moved this person between two lines.
  expect(lineChanges(before).map((row) => row.text)).toContainEqual(
    expect.stringContaining("Moved from Inbound A to Inbound B"),
  );
  const mapped = structuredClone(config);
  mapped.sources.master.lines = {
    Support: "Inbound",
    "Outbound/Demo Clinic": "Outbound",
  };
  const after = dashboardData(db, mapped, TEAM_TODAY);
  const line = (code: string) =>
    after.agents.find((row) => row.code === code)!.line;
  expect(line("99108")).toBe("Inbound");
  expect(line("99113")).toBe("Outbound");
  expect(lineChanges(after)).toEqual([]);
  // The queue tab still supplies the weekly shifts.
  expect(after.agents.map((row) => row.lineTemplate)).toEqual(
    before.agents.map((row) => row.lineTemplate),
  );
});

it("holds outbound results against the typed numbers", () => {
  const good = agentKpi(agent("99113"), rules, work())!;
  expect(
    good.targets.map((row) => [row.name, row.text, row.goal, row.met, row.gap]),
  ).toEqual([
    ["EOD average", "44", "team average 40", true, "4 over"],
    ["Tracker accuracy", "97%", "at least 95%", true, "2% over"],
    ["Client escalations", "0", "at most 1", true, "1 under"],
  ]);
  expect(good.facts.phone.value).toBe("3 of 3 met");
  const poor = agentKpi(agent("99114"), rules, work())!;
  expect(poor.targets.map((row) => row.met)).toEqual([false, null, false]);
  expect(poor.level).not.toBe("ok");
  expect(poor.shares.missed).toBe(50);
  // Nothing is judged without a target or a number.
  const bare = agentKpi(
    agent("99114"),
    rules,
    work({
      settings: { ...demoOutbound, trackerMin: null, escalationMax: null },
      numbers: {
        teamAverage: null,
        people: { "99114": { eod: 5, tracker: 50, escalations: 9 } },
      },
    }),
  )!;
  expect(bare.targets.map((row) => row.met)).toEqual([null, null, null]);
  expect(bare.targets.map((row) => row.goal)).toEqual([
    "team average not entered",
    "no target set",
    "no target set",
  ]);
  expect(bare.facts.phone.value).toBe("Not measured yet");
  // Inbound people never get the outbound measures.
  const inbound = agentKpi(agent("99101"), rules, work())!;
  expect(inbound.outbound).toBe(false);
  expect(inbound.targets.map((row) => row.metric)).toEqual(["aht", "miss"]);
});

it("does not count outbound measures before their first cycle", () => {
  const later = work({ settings: { ...demoOutbound, from: "2026-12-21" } });
  const kpi = agentKpi(agent("99114"), rules, later)!;
  expect(kpi.startsOn).toBe("2026-12-21");
  expect(kpi.facts.phone).toMatchObject({
    value: "Starts 21 Dec",
    level: "ok",
  });
  expect(kpi.shares.missed).toBe(0);
  expect(draftPoints(agent("99114"), rules, later).join()).not.toContain("EOD");
  expect(draftPoints(agent("99114"), rules, work()).join()).toContain("EOD");
});

it("shows who meets each target, furthest off first", () => {
  const view = kpiTargetsView(data(), rules, work())!;
  const row = (metric: string) =>
    view.rows.find((item) => item.metric === metric)!;
  expect(row("aht")).toMatchObject({ name: "AHT", met: 2, of: 5 });
  expect(row("aht").missed.map((person) => person.code)).toEqual([
    "99101",
    "99103",
    "99106",
  ]);
  expect(row("aht").together).toMatch(/^\d+s$/);
  expect(row("eod")).toMatchObject({ met: 1, of: 2, open: 2, together: null });
  expect(kpiTargetsView(data(), [])).toBeNull();
});

it("marks each period and day of calls against the KPI", () => {
  const view = callsView(data(), agent("99101"), "this", demoRule);
  expect(view.targets!.map((row) => [row.metric, row.met])).toEqual([
    ["aht", false],
    ["miss", false],
  ]);
  expect(view.days[0].kpi).toEqual({
    met: false,
    text: "AHT 403s, Missed calls 10.7%",
  });
  const good = callsView(data(), agent("99102"), "this", demoRule);
  expect(good.targets!.every((row) => row.met)).toBe(true);
  expect(good.days[0].kpi).toEqual({ met: true, text: "All met" });
  // The coaching flag says on track while the stricter KPI is missed.
  const strict: KpiRule = {
    ...demoRule,
    targets: [{ metric: "aht", max: 200, weight: 30 }],
  };
  const verdict = (rule?: KpiRule) =>
    callsView(data(), agent("99102"), "this", rule).lines[1].verdict;
  expect(verdict()).toBe("On track");
  expect(verdict(strict)).toBeNull();
  // No rules at all is different from rules without phone targets.
  expect(callsView(data(), agent("99101")).targets).toBeNull();
  expect(
    callsView(data(), agent("99101"), "this", demoOutboundRule).targets,
  ).toEqual([]);
});

it("keeps outbound settings and numbers in backups", () => {
  saveOutbound(db, demoOutbound);
  saveOutboundNumbers(db, cycle, work().numbers);
  // Someone missing from the form keeps their numbers.
  saveOutboundNumbers(db, cycle, {
    teamAverage: 42,
    people: { "99113": { eod: 45, tracker: null, escalations: null } },
  });
  expect(outboundNumbers(db, cycle)).toMatchObject({
    teamAverage: 42,
    people: { "99113": { eod: 45 }, "99114": { eod: 31.5 } },
  });
  expect(outboundNumbers(db, "2026-10-21").people).toEqual({});
  const backup = ownerBackup(db);
  const other = openDb(":memory:");
  restoreOwner(other, backup);
  expect(outboundWork(other, cycle)).toEqual(outboundWork(db, cycle));
  restoreOwner(other, {
    ...backup,
    outboundPreferences: undefined,
    outboundNumbers: undefined,
  });
  expect(outboundSettings(other).tasks).toEqual(demoOutbound.tasks);
  other.close();
});

it("serves both Homes and checks what is typed", async () => {
  const password = "fixture-outbound-password";
  const now = () => new Date(TEAM_TODAY + "T12:00:00Z");
  const server: Server = createApp(
    {
      PORT: 3000,
      DATA_DIR: ":memory:",
      SOURCE_MODE: "fixture",
      TZ: "Africa/Cairo",
      DASHBOARD_PASSWORD_HASH: await bcrypt.hash(password, 4),
      SESSION_SECRET: "fixture-outbound-session-secret-12345",
    },
    config,
    db,
    createSync(db, config, "fixture", now),
  ).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const send = (method: string, path: string, body?: unknown) =>
    fetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  try {
    const login = await send("POST", "/login", { password });
    headers.Cookie = login.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    saveKpi(db, { rules });
    const home = async (query: string) =>
      (await send("GET", "/v2/home" + query)).json();
    expect(await home("")).toMatchObject({ side: "inbound", tasks: [] });
    expect((await send("GET", "/v2/home?side=both")).status).toBe(400);
    expect(
      (await send("PUT", "/v2/outbound-settings", demoOutbound)).status,
    ).toBe(200);
    expect(await home("?side=outbound")).toMatchObject({
      side: "outbound",
      calls: null,
      tasks: demoOutbound.tasks,
      floor: { team: 4 },
    });
    const current = (await home("")).cycle as string;
    const form = await (await send("GET", "/v2/outbound-numbers")).json();
    expect(form.people.map((row: { code: string }) => row.code).sort()).toEqual(
      ["99113", "99114", "99115", "99116"],
    );
    const put = async (on: string, code: string, tracker = 90) =>
      (
        await send("PUT", "/v2/outbound-numbers/" + on, {
          teamAverage: 40,
          people: { [code]: { eod: 41, tracker, escalations: 0 } },
        })
      ).status;
    expect(await put(current, "99113")).toBe(204);
    expect(await put(current, "99113", 101)).toBe(400);
    expect(await put(current, "88888")).toBe(404);
    expect(await put("2026-11-22", "99113")).toBe(400);
    expect(await put("2099-11-21", "99113")).toBe(400);
    const profile = await (await send("GET", "/v2/agents/99113")).json();
    expect(profile.kpi.targets[0]).toMatchObject({ text: "41", met: true });
    expect((await send("GET", "/v2/agents/88888")).status).toBe(404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
