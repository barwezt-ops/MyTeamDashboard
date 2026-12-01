// Synthetic phone facts only; names are supplied by the existing fake roster.
import type { Db } from "../server/src/db/db.js";
import {
  callNumbers,
  storeCallDays,
  type CallDay,
} from "../server/src/v2/callSource.js";
import { readSettings, saveSettings } from "../server/src/v2/settings.js";
export const reportCallTargets = {
  ahtGreenMax: 250,
  ahtRedMin: 300,
  missGreenMax: 0.035,
  missRedMin: 0.05,
};
export function seedCalls(db: Db, targets = true) {
  db.prepare("DELETE FROM call_days").run();
  db.prepare(
    "UPDATE agents SET account2='WH / BH' WHERE code IN ('99101','99102','99103','99104','99106')",
  ).run();
  const facts: CallDay[] = [];
  for (const [code, aht, missed, count] of [
    ["99101", 403, 3, 6],
    ["99102", 240, 0, 6],
    ["99103", 310, 2, 4],
    ["99104", 275, 1, 6],
    ["99106", 293, 0, 6],
  ] as const) {
    for (let i = 0; i < count; i++)
      facts.push({
        ...Object.fromEntries(callNumbers.map((k) => [k, 0])),
        code,
        date: `2026-11-${21 + i}`,
        total_calls: 25,
        missed_calls: missed,
        ring_offers: 28,
        handle_sec: aht * 25,
        ring_sec: 100,
        wrap_sec: 500,
        break_sec: 3600,
        logon_sec: 28800,
        callbacks: 2,
        outbound: 3,
        flag: code === "99101" && i === 5 ? "DATAERR" : "",
        synced_at: "2026-11-26T12:00:00Z",
      } as CallDay);
  }
  facts.push({ ...facts[0], date: "2026-10-21" });
  storeCallDays(db, facts);
  const settings = readSettings(db);
  saveSettings(db, {
    ...settings,
    callTargets: targets
      ? reportCallTargets
      : {
          ahtGreenMax: null,
          ahtRedMin: null,
          missGreenMax: null,
          missRedMin: null,
        },
  });
  db.prepare(
    "INSERT INTO sync_log(job,started_at,finished_at,ok,rows_read,rows_kept,warnings) VALUES('callStats','2026-11-26T12:00:00Z','2026-11-26T12:00:00Z',1,29,29,'[]')",
  ).run();
}
