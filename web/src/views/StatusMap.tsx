import { useState } from "react";
import type { StatusMapView } from "../../../server/src/v2/statusMap";
import { statuses } from "../../../server/src/api/dto";
import { DataTable, ErrorNotice, Loading, Section } from "../components/ui";
import { useView } from "../v2/context";
import { useSave } from "../v2/dialogs";
import { api } from "../api";
function Mapping({
  label,
  status,
  count,
}: {
  label: string;
  status: string;
  count: number;
}) {
  const [draft, setDraft] = useState(status);
  const { save, busy, error } = useSave();
  return (
    <tr id={`map-${encodeURIComponent(label)}`}>
      <td className="mono">{label}</td>
      <td>{count}</td>
      <td>
        <select
          aria-label={`Counts as for ${label}`}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        >
          {statuses.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      </td>
      <td>
        <button
          type="button"
          className="secondary small"
          disabled={busy || draft === status}
          onClick={() =>
            void save(
              () => api("/v2/status-map", "PUT", { label, status: draft }),
              "Status mapping saved.",
            )
          }
        >
          {status === "Unknown" ? "Map it" : "Save mapping"}
        </button>
        {error && <ErrorNotice>{error}</ErrorNotice>}
      </td>
    </tr>
  );
}
export function StatusMap() {
  const result = useView<StatusMapView>("/v2/status-map");
  const view = result.data;
  const labels = view
    ? [
        ...new Set([
          ...view.seen.map((row) => row.label),
          ...view.entries.map(([label]) => label),
        ]),
      ].sort()
    : [];
  return (
    <div id="status-labels">
      <Section title="Status labels">
        <p className="panel-intro">
          Your mappings beat the config and apply to recorded history. Unknown
          leave stays out of the no-show count.
        </p>
        {!view ? (
          result.error ? (
            <ErrorNotice retry={result.reload}>{result.error}</ErrorNotice>
          ) : (
            <Loading />
          )
        ) : (
          <>
            <h3 className="panel-subhead">Seen but not mapped</h3>
            {view.unmapped.length ? (
              <ul className="panel-body">
                {[
                  ...new Set(
                    view.unmapped.map((row) => row.label.toLowerCase()),
                  ),
                ].map((label) => (
                  <li key={label}>
                    {label} ·{" "}
                    <a href={`#map-${encodeURIComponent(label)}`}>Map it</a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="panel-intro">
                Every status seen for your team is mapped.
              </p>
            )}
            <DataTable label="Status map">
              <thead>
                <tr>
                  <th>Label in the sheet</th>
                  <th>Days seen</th>
                  <th>Counts as</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {labels.map((label) => (
                  <Mapping
                    key={
                      label +
                      (view.entries.find(([key]) => key === label)?.[1] ??
                        "Unknown")
                    }
                    label={label}
                    status={
                      view.seen.find((row) => row.label === label)?.status ??
                      view.entries.find(([key]) => key === label)?.[1] ??
                      "Unknown"
                    }
                    count={
                      view.seen.find((row) => row.label === label)?.count ?? 0
                    }
                  />
                ))}
              </tbody>
            </DataTable>
          </>
        )}
      </Section>
    </div>
  );
}
