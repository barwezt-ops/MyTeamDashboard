import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  missedCallLine,
  handleCallLine,
  volumeCallLine,
  earlyCallLine,
  callClock,
  callDuration,
  breakCallLine,
  logonCallLine,
  callLines,
  callCheckNotes,
  unsetCallTargets,
  callFallbackNote,
  callHeader,
  callAutoFacts,
} from "../src/v2/callWording.js";
import { compareCalls, defaultCallSettings } from "../src/v2/callMetrics.js";
export const goldenCalls = [
  [
    "G1",
    missedCallLine(32, 223, 6),
    "misses about 1 in 7 calls (32 so far, ~5 a day)",
  ],
  [
    "G2",
    missedCallLine(3, 98, 4),
    "misses about 1 in 33 calls (3 so far, less than 1 a day)",
  ],
  [
    "G3",
    handleCallLine(403, 293, 25.5, "WH / BH"),
    "6:43 per call vs 4:53 for WH / BH, ~47 extra min a day, room for ~10 more calls",
  ],
  [
    "G4",
    handleCallLine(252.5, 285.4, 20, "the team"),
    "4:13 per call, 33s quicker than the team (4:45)",
  ],
  [
    "G5",
    volumeCallLine(25.5, [8.4, 35.2, 26.2, 22.3], "WH / BH"),
    "25.5 calls a day, behind 2 of 4 WH / BH agents",
  ],
  [
    "G6",
    volumeCallLine(38.7, [8.4, 35.2, 26.2, 22.3], "the team"),
    "38.7 calls a day, the most on the team",
  ],
  [
    "G7",
    earlyCallLine(4, 102),
    "Too early to judge: 4 days / 102 calls of data (needs 5 days and 50 calls)",
  ],
];
it.each(goldenCalls)("%s exact wording", (_id, actual, expected) =>
  expect(actual).toBe(expected),
);
it("formats duration, near/small/large gap, volume ties/ends and allowance/shift boundaries", () => {
  expect(callClock(252.5)).toBe("4:13");
  expect(callDuration(30300)).toBe("8h 25m");
  expect(callDuration(32400)).toBe("9h");
  expect(callDuration(840)).toBe("14 min");
  expect(handleCallLine(300, 300, 10, "the team")).toBe(
    "5:00 per call, in line with the team (5:00)",
  );
  expect(handleCallLine(185, 200, 1, "the team")).toContain("15s quicker");
  expect(handleCallLine(90, 200, 1, "the team")).toContain("1:50 quicker");
  expect(handleCallLine(215, 200, 1, "the team")).not.toContain("room for");
  expect(volumeCallLine(1, [2, 3], "the team")).toBe(
    "1.0 calls a day, the fewest on the team",
  );
  expect(volumeCallLine(4, [1, 2, 3, 5], "WH")).toBe(
    "4.0 calls a day, ahead of 3 of 4 WH agents",
  );
  expect(volumeCallLine(4, [4, 4], "WH")).toContain("the most in WH");
  expect(volumeCallLine(4, [], "the team")).toBe("4.0 calls a day");
  expect(breakCallLine(3600, null)).toBe("~1h break a day");
  expect(breakCallLine(3600, 60)).toContain("within the 1h allowance");
  expect(breakCallLine(3660, 60)).toContain("1 min over the 1h allowance");
  expect(logonCallLine(28800, null)).toBe("~8h logged in a day");
  expect(logonCallLine(39600, 28800)).toBe(
    "~11h logged in a day on a 8h shift",
  );
  expect(logonCallLine(39601, 28800)).toBe(
    "logon looks wrong (11h a day), likely a data issue",
  );
  expect(missedCallLine(0, 10, 2)).toBe("no missed calls");
  expect(handleCallLine(null, null, null, "WH")).toBe("not enough phone data");
});
it.each<[number, number[], string]>([
  [
    25.5,
    [8.4, 35.2, 26.2, 22.3],
    "25.5 calls a day, behind 2 of 4 agents on the team",
  ],
  [
    30,
    [8.4, 35.2, 26.2, 22.3],
    "30.0 calls a day, ahead of 3 of 4 agents on the team",
  ],
])(
  "uses natural team wording for middle volume rank %s",
  (value, peers, expected) => {
    expect(volumeCallLine(value, peers, "the team")).toBe(expected);
  },
);
it("describes sub-30-second breaks without rounding to zero and retains allowance suffixes", () => {
  for (const seconds of [0, 0.1, 29.99])
    expect(breakCallLine(seconds, null)).toBe("under 1 min break a day");
  expect(breakCallLine(29, 60)).toBe(
    "under 1 min break a day, within the 1h allowance",
  );
  expect(breakCallLine(29, 0)).toBe(
    "under 1 min break a day, 0 min over the 0 min allowance",
  );
  expect(breakCallLine(30, null)).toBe("~1 min break a day");
  expect(breakCallLine(null, 60)).toBe("not enough phone data");
});
it("states no missed calls when enough data exists, retaining the early-data topic-only fact", () => {
  const metrics = compareCalls(
    { code: "99001", account2: "WH" },
    [],
    [],
  ).metrics;
  expect(callAutoFacts(metrics, null, "the team", true)["Missed calls"]).toBe(
    "Missed calls. No missed calls this cycle.",
  );
  expect(callAutoFacts(metrics, null, "the team", false)["Missed calls"]).toBe(
    "Missed calls.",
  );
});
it("keeps one line per metric and no verdict when early; scans every template for banned whole words", () => {
  const c = compareCalls({ code: "99001", account2: "WH" }, [], []);
  expect(callLines(c).map((r) => r.metric)).toEqual([
    "Missed calls",
    "Handle time",
    "Volume",
    "Break",
    "Logon",
  ]);
  expect(callLines(c).every((r) => r.verdict === null && r.note === null)).toBe(
    true,
  );
  const outputs = [
    ...goldenCalls.map((r) => r[1]),
    ...callLines(c).map((r) => r.text),
    ...Object.values(callCheckNotes),
    unsetCallTargets,
    callFallbackNote("WH"),
    callHeader(c),
    ...Object.values(callAutoFacts(c.metrics, null, "the team", false)),
    JSON.stringify(defaultCallSettings),
  ];
  for (const text of outputs)
    expect(text).not.toMatch(
      /\b(?:you|your|lazy|slow|careless|poor|bad|sloppy)\b/i,
    );
  const source = readFileSync("server/src/v2/callWording.ts", "utf8");
  for (const token of source.match(/"[^"\n]*"/g) ?? [])
    expect(token).not.toMatch(
      /\b(?:you|your|lazy|slow|careless|poor|bad|sloppy)\b/i,
    );
});
