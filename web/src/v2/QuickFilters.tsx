import {
  quickFilters,
  type QuickFilter,
} from "../../../server/src/v2/quickFilters";

export function QuickFilters({
  value,
  change,
}: {
  value: string;
  change: (value: "" | QuickFilter) => void;
}) {
  return (
    <div className="quick-filters" role="group" aria-label="Quick filters">
      {quickFilters.map((name) => (
        <button
          key={name}
          type="button"
          className="chip"
          aria-pressed={value === name}
          onClick={() => change(value === name ? "" : name)}
        >
          {name === "New hire" ? "New hires" : name}
        </button>
      ))}
    </div>
  );
}
