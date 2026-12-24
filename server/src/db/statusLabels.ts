import type { Db } from "./db.js";
import type { Status } from "../api/dto.js";
import { attendancePasteStatusMap } from "../parse/status.js";
export function statusLabels(
  db: Db,
  base: Record<string, Status> = attendancePasteStatusMap,
) {
  const exists = db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='status_label_mappings'",
    )
    .get();
  return {
    ...base,
    ...Object.fromEntries(
      exists
        ? (
            db
              .prepare("SELECT label,status FROM status_label_mappings")
              .all() as { label: string; status: Status }[]
          ).map((r) => [r.label, r.status])
        : [],
    ),
  };
}
