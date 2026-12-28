// KPI standing on Home and on a profile.
import { Link } from "react-router-dom";
import {
  levelNames,
  type KpiLevel,
  type kpiRisk,
} from "../../../server/src/v2/kpi";
import { Section } from "../components/ui";
import { Person } from "./parts";

const tones: Record<KpiLevel, string> = {
  lost: "bad",
  cut: "bad",
  close: "warn",
  below: "warn",
  ok: "good",
  none: "",
};
export const Level = ({ level }: { level: KpiLevel }) => (
  <span className={"tag " + tones[level]}>{levelNames[level]}</span>
);

export type KpiRisk = ReturnType<typeof kpiRisk>;
const shown = 5;

/** People losing part of their KPI, or one step from it. */
export function KpiRiskCard({ people }: { people: KpiRisk }) {
  if (!people) return null;
  return (
    <Section
      title="KPI at risk"
      className="home-kpi-risk"
      action={
        <Link className="panel-link" to="/kpi">
          {people.length > shown ? `All ${people.length} →` : "KPI & payroll →"}
        </Link>
      }
    >
      {people.length ? (
        <ul className="facts">
          {people.slice(0, shown).map((row) => (
            <li key={row.code}>
              <div className="risk-head">
                <Person name={row.name} code={row.code} />
                <Level level={row.level} />
              </div>
              {row.reasons.map((reason) => (
                <p className="quiet" key={reason}>
                  {reason}
                </p>
              ))}
            </li>
          ))}
        </ul>
      ) : (
        <p className="panel-body quiet">
          Nobody is losing KPI or one step from it this cycle.
        </p>
      )}
    </Section>
  );
}
