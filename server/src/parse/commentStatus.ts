import type { Status } from "../api/dto.js";
import { labelOf } from "./normalize.js";

/** Whole labels only. Consume longer labels before their nested shorter labels. */
export function commentStatus(
  note: string,
  map: Record<string, Status>,
  wfmStatus: Status = "Unknown",
  wfmRaw?: string,
) {
  if (!note.trim()) return { label: null, status: null, explained: false };
  let remaining = labelOf(note);
  const found = new Set<string>();
  for (const label of Object.keys(map).sort((a, b) => b.length - a.length)) {
    if (!label || map[label] === "Unknown") continue;
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = new RegExp(
      `(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`,
      "gu",
    );
    remaining = remaining.replace(match, () => {
      if (
        wfmRaw === undefined
          ? map[label] !== wfmStatus
          : label !== labelOf(wfmRaw)
      )
        found.add(label);
      return " ";
    });
  }
  const label = found.size === 1 ? [...found][0] : null;
  return {
    label,
    status: label ? map[label] : null,
    explained: found.size !== 1,
    ...(found.size > 1 ? { ambiguous: true } : {}),
  };
}

/** Every distinct status label a comment names, for the owner to choose from. */
export function commentLabels(note: string, map: Record<string, Status>) {
  let remaining = labelOf(note);
  return Object.keys(map)
    .sort((a, b) => b.length - a.length)
    .filter((label) => {
      const match = new RegExp(
        `(?<![\\p{L}\\p{N}])${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`,
        "gu",
      );
      if (!match.test(remaining)) return false;
      remaining = remaining.replace(match, " ");
      return true;
    });
}
