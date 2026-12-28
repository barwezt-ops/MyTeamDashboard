// Each KPI next to its target: on a profile, and for a whole side on Home.
import { Link } from "react-router-dom";
import type {
  AgentKpi,
  KpiTarget,
  KpiTargetsView,
} from "../../../server/src/v2/kpi";
import { shortDate } from "../../../server/src/v2/templates";
import { Empty, Section } from "../components/ui";
import { Level } from "./KpiStanding";
import { OutboundNumbersButton } from "./OutboundNumbers";

type Result = { text: string; tone: "good" | "warn" | "bad" | "" };

export function resultOf(
  target: Pick<KpiTarget, "met" | "scored" | "value">,
): Result {
  if (!target.scored) return { text: "Not counted yet", tone: "" };
  if (target.met !== null)
    return target.met
      ? { text: "Met", tone: "good" }
      : { text: "Missed", tone: "bad" };
  return {
    text: target.value === null ? "No data" : "No target",
    tone: "",
  };
}
export const ResultTag = ({ result }: { result: Result }) => (
  <span className={"tag " + result.tone}>{result.text}</span>
);

/** A measure without a target says so instead of "Target no target". */
export const goalText = (goal: string) =>
  /^(no target|team average not)/.test(goal)
    ? goal[0].toUpperCase() + goal.slice(1)
    : "Target " + goal;

const percent = (value: number) => `${Math.round(value * 10) / 10}%`;
const factResults: Record<string, Result> = {
  lost: { text: "KPI lost", tone: "bad" },
  cut: { text: "Losing part", tone: "bad" },
  close: { text: "One step away", tone: "warn" },
  below: { text: "Below target", tone: "warn" },
  ok: { text: "OK", tone: "good" },
};

function Tile({
  name,
  weight,
  value,
  goal,
  note,
  result,
}: {
  name: string;
  weight?: number | null;
  value: string;
  goal?: string;
  note?: string;
  result: Result;
}) {
  return (
    <li className={"kpi-tile " + result.tone}>
      <div className="kpi-tile-head">
        <h3>{name}</h3>
        <ResultTag result={result} />
      </div>
      <strong>{value}</strong>
      {goal && <small>{goalText(goal)}</small>}
      {note && <small>{note}</small>}
      {!!weight && <small>{percent(weight)} of KPI</small>}
    </li>
  );
}

/** What share of the KPI is met, missed and still open. */
function Shares({ kpi }: { kpi: AgentKpi }) {
  const { met, missed, open } = kpi.shares;
  if (!met && !missed) return null;
  const parts = [
    ["met", met, "met"],
    ["missed", missed, "missed"],
    ["open", open, "no result yet"],
  ] as const;
  return (
    <div className="kpi-shares">
      <div className="kpi-bar" aria-hidden="true">
        {parts.map(([key, value]) => (
          <i key={key} className={key} style={{ width: `${value}%` }} />
        ))}
      </div>
      <p>
        {parts
          .filter(([, value]) => value > 0)
          .map(([key, value, label]) => (
            <span key={key} className={key}>
              <b>{percent(value)}</b> {label}
            </span>
          ))}
        <span className="quiet">
          before lateness, breaks and leave. A guide, not a payment.
        </span>
      </p>
    </div>
  );
}

export function KpiDashboard({
  kpi,
  account,
  cycle,
}: {
  kpi: AgentKpi | null;
  account: string;
  cycle: string;
}) {
  if (!kpi)
    return (
      <Section title="KPI dashboard">
        <Empty>
          No KPI rules for {account || "this account"} yet.{" "}
          <Link to="/settings?tab=rules#kpi-rules">Add them in Settings</Link>
        </Empty>
      </Section>
    );
  const { standing, weight } = kpi.quality;
  const { quality, lateness, breaks, leave } = kpi.facts;
  const measured = [
    ...(standing ? [!standing.next] : []),
    ...kpi.targets.flatMap((target) =>
      target.scored && target.met !== null ? [target.met] : [],
    ),
  ];
  const qualityResult: Result = !standing
    ? { text: "No data", tone: "" }
    : !standing.next
      ? { text: "Met", tone: "good" }
      : standing.pays
        ? { text: `Pays ${standing.pays}%`, tone: "warn" }
        : { text: "Missed", tone: "bad" };
  return (
    <Section
      title="KPI dashboard"
      className="kpi-dashboard"
      action={
        <span className="kpi-dashboard-head">
          {!!measured.length && (
            <span className="panel-note">
              {measured.filter(Boolean).length} of {measured.length} targets met
            </span>
          )}
          <Level level={kpi.level} />
          {kpi.outbound && <OutboundNumbersButton cycle={cycle} />}
        </span>
      }
    >
      <div className="panel-body">
        <Shares kpi={kpi} />
        {kpi.startsOn && (
          <p className="quiet">
            The outbound measures count from {shortDate(kpi.startsOn)}.
          </p>
        )}
        <ul className="kpi-tiles" aria-label={`KPI results, ${kpi.rule}`}>
          <Tile
            name="Quality"
            weight={weight}
            value={quality.value}
            note={quality.hint}
            result={qualityResult}
          />
          {kpi.targets.map((target) => (
            <Tile
              key={target.metric}
              name={target.name}
              weight={target.weight}
              value={target.text}
              goal={target.goal}
              note={
                target.metric === "hold"
                  ? "Not in the phone data"
                  : target.gap || undefined
              }
              result={resultOf(target)}
            />
          ))}
          {(
            [
              ["Lateness", lateness],
              ["Breaks", breaks],
              ["Leave", leave],
            ] as const
          ).map(([name, fact]) => (
            <Tile
              key={name}
              name={name}
              value={fact.value}
              note={fact.hint}
              result={factResults[fact.level]}
            />
          ))}
        </ul>
        {!kpi.targets.length && (
          <p className="quiet">
            {kpi.rule} has no phone targets, so calls are not scored.
          </p>
        )}
      </div>
    </Section>
  );
}

/** Home: how many people meet each target, and who does not. */
export function KpiTargetsCard({
  view,
  outbound,
}: {
  view: KpiTargetsView;
  outbound: boolean;
}) {
  return (
    <Section
      title="KPI targets"
      className="kpi-targets"
      action={
        <Link className="panel-link" to="/kpi">
          Everyone →
        </Link>
      }
    >
      {view?.rows.length ? (
        <>
          {view.startsOn && (
            <p className="panel-body quiet">
              The outbound measures count from {shortDate(view.startsOn)}.
            </p>
          )}
          <ul className="kpi-tiles panel-body">
            {view.rows.map((row) => (
              <li key={row.metric} className="kpi-tile">
                <div className="kpi-tile-head">
                  <h3>{row.name}</h3>
                  {row.together && <span>{row.together} together</span>}
                </div>
                <strong>
                  {row.of ? `${row.met} of ${row.of} met` : "No results yet"}
                </strong>
                <small>{goalText(row.goal)}</small>
                {row.of > 0 && (
                  <div className="kpi-bar" aria-hidden="true">
                    <i
                      className="met"
                      style={{ width: `${(row.met / row.of) * 100}%` }}
                    />
                    <i
                      className="missed"
                      style={{ width: `${100 - (row.met / row.of) * 100}%` }}
                    />
                  </div>
                )}
                {!!row.missed.length && (
                  <small className="kpi-missed">
                    Missed:{" "}
                    {row.missed.slice(0, 3).map((person, i) => (
                      <span key={person.code}>
                        {i ? ", " : ""}
                        <Link to={"/agent/" + person.code}>
                          {person.name} {person.text}
                        </Link>
                      </span>
                    ))}
                    {row.missed.length > 3 &&
                      ` and ${row.missed.length - 3} more`}
                  </small>
                )}
                {row.of > 0 && row.open > 0 && (
                  <small>{row.open} without a result yet</small>
                )}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <Empty>
          No KPI rules for {outbound ? "outbound" : "these accounts"} yet.{" "}
          <Link to="/settings?tab=rules#kpi-rules">Add them in Settings</Link>
        </Empty>
      )}
    </Section>
  );
}
