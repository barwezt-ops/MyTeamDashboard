// Invented KPI rules for tests and screenshots. Real rules stay on the owner's PC.
import type { KpiRule } from "../server/src/db/kpi.js";
import type { OutboundSettings } from "../server/src/db/outbound.js";

export const demoRule: KpiRule = {
  name: "Demo support",
  accounts: ["Support"],
  qualityWeight: 40,
  qaTiers: [
    { from: 95, pays: 100 },
    { from: 90, pays: 60 },
    { from: 87, pays: 20 },
  ],
  targets: [
    { metric: "aht", max: 280, weight: 30 },
    { metric: "miss", max: 4, weight: 30 },
  ],
  lateness: [
    { count: 3, cut: 10, note: "" },
    { count: 6, cut: 100, note: "HR meeting" },
  ],
  breakGrace: 20,
  breaks: [{ minutes: 60, cut: 5, note: "" }],
  leaveLoss: 4,
  prorateAfter: 2,
  prorateDays: 22,
  ignoreLeave: ["forced"],
  note: "Part-time agents are not prorated.",
};

export const demoOutboundRule: KpiRule = {
  ...demoRule,
  name: "Demo outbound",
  accounts: ["Demo Outbound"],
  qualityWeight: 30,
  targets: [],
  note: "",
};
export const demoOutbound: OutboundSettings = {
  accounts: [],
  from: null,
  tasks: ["Demo confirmations", "Demo voicemails", "Demo rescheduling"],
  eodWeight: 40,
  trackerWeight: 20,
  trackerMin: 95,
  escalationWeight: 10,
  escalationMax: 1,
};
