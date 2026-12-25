// One decision for every read model. Source values and owner records stay intact.
import type { AttendanceDay, Status } from "../api/dto.js";
import {
  correctedDay,
  commentWaivers,
  workStatus,
  type Correction,
} from "../db/corrections.js";
import { labelOf } from "./normalize.js";
import { commentStatus } from "./commentStatus.js";
import { attendancePasteStatusMap, parseStatus } from "./status.js";

export type RowContext = {
  leave: string;
  leaveStatus?: Status;
  wfmComment: string;
  login?: string | null;
  logout?: string | null;
  tlComment?: string;
  statusMapped?: boolean;
};
export const wfmAnswer = (text: string): "Waiting" | "Refused" | "Answered" =>
  !text.trim() || /pending/i.test(text)
    ? "Waiting"
    : /refused|rejected|declined|not approved|cannot/i.test(text)
      ? "Refused"
      : "Answered";
export type Decision = {
  rule: 1 | 2 | 3 | 4 | 5 | 6;
  reason: string;
  wfmRaw: string;
  leave: string;
  halfLeave: string | null;
  answer: ReturnType<typeof wfmAnswer>;
  conflict: boolean;
  unknownLeave: boolean;
};
const realClock = (value: string | null | undefined) =>
  !!value && /^(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value);

export function effectiveDay(
  row: AttendanceDay,
  correction?: Omit<
    Correction,
    "wfmRaw" | "wfmStatus" | "wfmMissing" | "state"
  >,
  context?: RowContext,
  map: Record<string, Status> = attendancePasteStatusMap,
): AttendanceDay {
  const leave = context?.leave?.trim() ?? "";
  const mapped = parseStatus(leave, map).status;
  const leaveStatus =
    mapped === "Unknown" && !Object.hasOwn(map, labelOf(leave))
      ? (context?.leaveStatus ?? mapped)
      : mapped;
  const half = /^(?:1st|2nd) half\b/i.test(leave);
  const full = !!leave && !half;
  const answer = wfmAnswer(context?.wfmComment ?? "");
  const noShow = /^(?:ncns|awol)?$/i.test(row.raw.trim());
  const finalStatus = /^(?:terminated|dropped|resigned|not hired)$/i.test(
    row.raw.trim(),
  );
  let rule: Decision["rule"] = 6;
  let reason = context?.statusMapped ? "Owner status mapping" : "WFM status";
  const noteText = context?.tlComment ?? correction?.note ?? "";
  if (noteText && correction?.source !== "app") {
    const parsed = commentStatus(noteText, map, row.status, row.raw);
    // Retain a configured label the stored source knew when it is absent from this read map.
    if (!correction?.label || Object.hasOwn(map, correction.label))
      correction = {
        source: "sheet",
        note: noteText,
        label: parsed.label,
        status: parsed.status,
        ...(parsed.ambiguous
          ? { warning: "names more than one status, not corrected" }
          : {}),
      };
  }
  let selected = correction;
  const repeated =
    !correction?.label && commentStatus(noteText, map).status === row.status;

  if (correction?.source === "app") {
    rule = 1;
    reason = "App correction";
  } else if (finalStatus) {
    rule = 2;
    reason = "WFM leaver or Not Hired status";
    selected = undefined;
  } else if (
    correction?.label &&
    answer !== "Refused" &&
    (answer === "Waiting" || (noShow && !leave))
  ) {
    rule = answer === "Waiting" ? 3 : 4;
    reason =
      rule === 3
        ? "TL comment; WFM waiting"
        : "WFM answered, sheet not changed";
  } else {
    // Explanations remain local. Settled status repeats and Confirmed are not explanations.
    selected =
      repeated ||
      correction?.label ||
      /\bconfirmed\b/i.test(context?.tlComment ?? correction?.note ?? "")
        ? undefined
        : correction;
    if (noShow && full) {
      rule = 5;
      reason =
        leaveStatus === "Unknown"
          ? `Leave: ${leave}, not mapped yet`
          : "leave column";
      selected = {
        source: "leave",
        label: leave,
        status: leaveStatus,
        note: "",
      };
    }
  }
  // Equal clocks (00:00 / 00:00) are an empty sheet cell, not worked time.
  const conflict =
    full &&
    realClock(context?.login) &&
    realClock(context?.logout) &&
    context?.login !== context?.logout &&
    rule !== 1 &&
    rule !== 2;
  if (conflict) {
    selected = {
      source: "leave",
      label: "Present",
      status: "Present",
      note: "",
    };
    reason = "Leave on file but worked. Check with WFM.";
  }
  const note =
    context?.tlComment ??
    (correction?.source === "sheet" ? correction.note : "");
  const waivers = answer === "Refused" ? undefined : commentWaivers(note);
  if (waivers && (waivers.late || waivers.missing || waivers.break))
    selected = {
      ...(selected ?? { source: "sheet", label: null, status: null, note }),
      waivers,
    };
  else if (selected?.waivers) selected = { ...selected, waivers: undefined };
  if (answer === "Refused" && selected?.source === "sheet")
    selected = undefined;
  if (
    /waive/i.test(noteText) &&
    !waivers?.late &&
    !waivers?.missing &&
    !waivers?.break &&
    !selected?.label &&
    answer !== "Refused"
  )
    selected = {
      source: "sheet",
      label: null,
      status: null,
      note: noteText,
      warning: "Waiver target unclear, not applied",
    };
  const result = { ...correctedDay(row, selected) };
  if (
    (half && workStatus(result.status)) ||
    rule === 2 ||
    [
      "PTO",
      "UPL",
      "Sick",
      "Casual",
      "Off Day",
      "Inactive",
      "Not Hired",
      "On Hold",
    ].includes(result.status)
  )
    result.missing = null;
  return {
    ...result,
    effective: {
      rule,
      reason,
      wfmRaw: row.raw,
      leave,
      halfLeave: half ? leave : null,
      answer,
      conflict,
      unknownLeave: full && leaveStatus === "Unknown",
    },
  };
}
