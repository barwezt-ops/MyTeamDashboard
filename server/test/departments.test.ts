import { expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { departmentsOf, departmentLabel } from "../src/v2/departments.js";
import { rosterChanges } from "../src/sync/syncRoster.js";
import {
  prepareAttendancePaste,
  attendancePastePreview,
} from "../src/sync/attendancePaste.js";
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db/db.js";
import { sampleMaster } from "./sample.js";

it.each([
  ["Inbound (WH/ BH)", ["WH", "BH"]],
  ["Inbound(PEDS/IM)", ["PEDS", "IM"]],
  ["Inbound (Acute/Vision)", ["Acute", "Vision"]],
  ["Inbound (Vision/ Podiatry)", ["Vision", "Podiatry"]],
  ["Inbound(Training)", ["Training"]],
  ["Inbound (Training)", ["Training"]],
  ["Inbound (WH/ AC)", ["WH", "AC"]],
  ["Dental/inbound", ["Dental"]],
  ["Outbound/Demo Clinic", ["Demo Clinic"]],
  ["Dental Work Outbound", ["Dental Work Outbound"]],
  ["  ", []],
  ["Inbound ()", []],
  [null, []],
  ["Inbound (  Acute   Care / / INBOUND )", ["Acute Care"]],
] as [string | null, string[]][])(
  "departmentsOf(%s) = %j",
  (input, expected) => {
    expect(departmentsOf(input)).toEqual(expected);
    expect(departmentLabel(input)).toBe(
      expected.join(" / ") || "No department",
    );
  },
);
it("records department changes independently of moves, only for active agents", () => {
  const { agents } = sampleMaster();
  const old = agents.find((agent) => agent.active)!;
  const changed = {
    ...old,
    account2: "Inbound (WH/ BH)",
    tl: "Demo Replacement",
  };
  const events = rosterChanges([old], [changed]).events;
  expect(events).toContainEqual({
    code: old.code,
    type: "department",
    detail: old.account2 + " → " + changed.account2,
  });
  expect(events.map((event) => event.type)).toEqual(["department", "moved"]);
  expect(
    rosterChanges([{ ...old, active: false }], [changed]).events.map(
      (event) => event.type,
    ),
  ).toEqual(["rejoined"]);
});
it("warns about unknown paste codes without importing them or their names", () => {
  const config = loadConfig();
  const { agents } = sampleMaster();
  const code = agents[0].code;
  const paste = prepareAttendancePaste(
    [
      { code, date: "2026-11-22", status: "Present" },
      {
        code: "99998",
        date: "2026-11-22",
        name: "Demo Stranger",
        status: "Present",
      },
    ],
    [],
    config,
    agents,
  );
  expect(paste.records.map((row) => row.code)).toEqual([code]);
  expect(paste.unknownCodes).toEqual(["99998"]);
  const warnings = attendancePastePreview(
    paste,
    config,
    "2026-11-22",
  ).warnings.join(" ");
  expect(warnings).toContain(
    "1 codes in the attendance paste aren't on your roster yet — run Sync all",
  );
  expect(warnings).toContain("99998");
  expect(warnings).not.toContain("Demo Stranger");
});
it("migrates roster event constraints without losing earlier rows", () => {
  const directory = mkdtempSync(join(tmpdir(), "departments-"));
  try {
    let db = openDb(directory);
    db.exec(
      "DROP TABLE roster_events; CREATE TABLE roster_events(id INTEGER PRIMARY KEY AUTOINCREMENT,date TEXT,code TEXT,type TEXT CHECK(type IN ('new','left','moved','rejoined')),detail TEXT); INSERT INTO roster_events VALUES(7,'2026-11-22','99001','new','Demo event')",
    );
    db.close();
    db = openDb(directory);
    expect(
      db.prepare("SELECT detail FROM roster_events WHERE id=7").pluck().get(),
    ).toBe("Demo event");
    db.prepare(
      "INSERT INTO roster_events(date,code,type,detail) VALUES(?,?,?,?)",
    ).run("2026-11-23", "99001", "department", "Dental → WH");
    expect(db.prepare("SELECT COUNT(*) FROM roster_events").pluck().get()).toBe(
      2,
    );
    db.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
