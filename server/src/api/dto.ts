export const halfDayStatuses = [
  "1st Half Annual",
  "2nd Half Annual",
  "1st Half UPL",
  "2nd Half UPL",
  "1st Half Forced Annual",
  "2nd Half Forced Annual",
  "1st Half Forced UPL",
  "2nd Half Forced UPL",
] as const;
export const statuses = [
  "Scheduled",
  "Off Day",
  "PTO",
  "UPL",
  "Sick",
  "Casual",
  "Present",
  "Absent",
  "On Hold",
  "Not Hired",
  "Inactive",
  ...halfDayStatuses,
  "Unknown",
] as const;
export type Status = (typeof statuses)[number];
export type Code = string;
export type Scope = "mine" | "covered" | "all";
export type RuleId = "D1" | "D2" | "D3" | "D4" | "D5" | "D6" | "D7";
export type Job =
  | "roster"
  | "daily"
  | "all"
  | "attendance"
  | "qa"
  | "breakViolations"
  | "callStats";
export interface Agent {
  code: Code;
  firstName: string;
  fullName: string;
  account: string;
  account2: string;
  dtl: string;
  tl: string;
  stl: string;
  title: string;
  hireDate: string | null;
  lastWorkingDay: string | null;
  ownerGroup: "mine" | "covered";
  active: boolean;
}
export interface ScheduleDay {
  code: Code;
  date: string;
  raw: string;
  status: Status;
  shiftStart: string | null;
  shiftEnd?: string;
  /** Where the plan came from. Absent means the dated schedule tab. */
  source?: "you" | "pattern" | "attendance";
}
export interface AttendanceDay {
  code: Code;
  date: string;
  raw: string;
  status: Status;
  missing: string | null;
  correction?: import("../db/corrections.js").Correction;
  effective?: import("../parse/effectiveDay.js").Decision;
  cleared?: import("../db/overrides.js").Cleared;
}
export interface Discrepancy {
  id: string;
  code: Code;
  date: string;
  ruleId: RuleId;
  severity: "action" | "info";
  missing: string;
  source: "schedule" | "attendance" | "roster";
  state: "open" | "ack" | "resolved";
  tlComment: string;
  createdAt: string;
  updatedAt: string;
}
export interface DiscrepancyRow extends Discrepancy {
  members?: { code: string; name: string }[];
  explanation?: string;
  attendanceLabel?: string;
  firstName: string;
  /** First name and last initial, for the screen. */
  shortName?: string;
  tl: string;
  account: string;
}
export interface NoteInput {
  date: string;
  whatHappened: string;
  whatWasSaid: string;
  nextStep: string;
  followUpDate: string | null;
  done: boolean;
}
export interface Note extends NoteInput {
  id: number;
  code: Code;
  createdAt: string;
}
export interface TodayData {
  date: string;
  attendanceEnabled: boolean;
  counts: Record<
    | "scheduled"
    | "present"
    | "off"
    | "leave"
    | "unplanned"
    | "excluded"
    | "unknown"
    | "notOnSchedule",
    number
  >;
  agents: {
    agent: Omit<Agent, "fullName">;
    schedule: ScheduleDay | null;
    attendance: AttendanceDay | null;
  }[];
  coverage: { shiftStart: string; count: number }[];
  openActions: DiscrepancyRow[];
  confirmReturn: DiscrepancyRow[];
  followUpsDue: Note[];
}
export interface AgentProfile {
  agent: Agent;
  next7: ScheduleDay[];
  history: {
    date: string;
    schedule: ScheduleDay | null;
    attendance: AttendanceDay | null;
  }[];
  discrepancies: DiscrepancyRow[];
  notes: Note[];
  fixedOffDays: string[];
}
export interface RosterEvent {
  id: number;
  date: string;
  code: Code;
  type: "new" | "left" | "moved" | "rejoined" | "department";
  detail: string;
  firstName: string;
}
export interface SyncRun {
  id: number;
  job: string;
  startedAt: string;
  finishedAt: string | null;
  ok: boolean | null;
  rowsRead: number | null;
  rowsKept: number | null;
  warnings: string[];
  error: string | null;
}
/** Sync warning that carries the codes whose MTD and daily rows disagree. */
export const mtdMismatchWarning = "MTD_DAILY_MISMATCH:";
export const mtdNotPasted = "MTD for this cycle not pasted yet";
export const mtdDifferentCycle = "MTD tab looks like a different cycle";
export interface SyncStatus {
  phoneRange?: { from: string | null; to: string | null };
  mtdMissing?: boolean;
  mtdMessage?: string;
  pasteWarnings?: AttendanceCellWarning[];
  /** Team agents whose MTD lateness differs from their daily rows. */
  mtdMismatch?: { code: Code; name: string }[];
  attendanceThrough?: string | null;
  /** Working days with no attendance, or fewer people than the day before. */
  pasteCheck?: { ok: boolean; text: string } | null;
  missingDays?: { date: string; text: string }[];
  mtdSyncedOn?: string | null;
  jobs: Record<
    string,
    { lastRun: SyncRun | null; lastSuccessAt: string | null }
  >;
  sources: {
    label: string;
    url: string | null;
    job: string;
    enabled: boolean;
  }[];
  runs: SyncRun[];
  running: Job | null;
  attendanceCsvUpload: boolean;
  attendancePaste?: boolean;
  attendanceStale?: boolean;
  timezone: string;
  config: unknown;
  date: string;
  window: { from: string; to: string };
}
export interface AttendanceCellWarning {
  tab: "Attendance" | "MTD";
  code: string | null;
  date: string | null;
  column: string;
  error: string;
  rejected: boolean;
}
export const trendStatuses = [
  "Sick",
  "Casual",
  "UPL",
  "PTO",
  "Absent",
  "Off Day",
] as const;
export type TrendStatus = (typeof trendStatuses)[number];
export interface TrendsData {
  agents: {
    code: Code;
    firstName: string;
    counts: Record<TrendStatus, number>;
    discrepancies: number;
    badges: { status: Status; count: number; days: number }[];
  }[];
  totals: Record<TrendStatus, number>;
  daily: ({ date: string } & Record<Status, number>)[];
}
