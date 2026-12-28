import { Why } from "../v2/Why";
import { LeaverAnswer } from "../v2/People";
import { WrongShift } from "../v2/WrongShift";
import {
  ClosingCard,
  CycleFlagList,
  FlagCycleSelect,
  type Closing,
} from "../v2/Closing";
import { ActionMenu, flagTarget } from "../v2/ActionMenu";
import { BulkActions } from "../v2/Review";
import { useState } from "react";
import type { Changes } from "../../../server/src/db/comfort";
import { SinceLastPaste } from "../v2/Comfort";
import { RosterHold } from "../v2/RosterHold";
import { KpiRiskCard, type KpiRisk } from "../v2/KpiStanding";
import { KpiTargetsCard } from "../v2/KpiDashboard";
import { OutboundNumbersButton } from "../v2/OutboundNumbers";
import { useRemembered } from "../v2/remember";
import type { KpiTargetsView } from "../../../server/src/v2/kpi";
import type { Side } from "../../../server/src/v2/sides";
import { Link, useNavigate } from "react-router-dom";
import { Star } from "lucide-react";
import type { HomeView } from "../../../server/src/v2/home";
import { duration, shortDate } from "../../../server/src/v2/templates";
import {
  Avatar,
  Eyebrow,
  HeatCell,
  HeatLegend,
  InkHero,
  KpiTile,
  ProgressRing,
  Severity,
  Summary,
  UrgentStrip,
} from "../components/design";
import { DataTable, Empty, Section } from "../components/ui";
import { useHead, useShared, useView } from "../v2/context";
import { copy } from "../v2/copy";
import { LoadError, Person, Skeleton, useCopy } from "../v2/parts";
import { copyEod } from "../v2/eod";

const dayName = (date: string) =>
  new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    timeZone: "UTC",
  }).format(new Date(date + "T00:00:00Z"));

function Urgent({ view }: { view: HomeView }) {
  const { openAgent } = useShared();
  const { people } = view.urgent;
  return (
    <UrgentStrip count={people.length}>
      <ul className="urgent-people">
        {people.map((person) => (
          <li key={person.code}>
            <button
              type="button"
              aria-label={`Open ${person.name}: ${person.about.join(", ")}`}
              onClick={() => openAgent(person.code)}
            >
              <strong>{person.name}</strong> {person.about.join(", ")}
            </button>
          </li>
        ))}
      </ul>
    </UrgentStrip>
  );
}

function FirstRow({ view }: { view: HomeView }) {
  const { floor, coaching } = view;
  return (
    <div className="home-row home-first">
      <InkHero
        count={floor.scheduled}
        total={floor.team}
        avatars={floor.avatars}
      >
        {floor.team ? (
          <>
            {!!floor.starts.length && (
              <span className="shift-starts">
                {floor.starts.map((start) => (
                  <span key={start.time}>
                    <b>{start.people}</b> at {start.time}
                  </span>
                ))}
              </span>
            )}
            {floor.away.join(" · ") || "Everyone is scheduled today"}
            {floor.short.map((line) => (
              <span key={line} className="short-line">
                {" "}
                · {line}
              </span>
            ))}
          </>
        ) : (
          "No team schedule for today."
        )}
      </InkHero>
      <section className="home-kpis" aria-label="Key numbers">
        {view.kpis.map((kpi) => (
          <KpiTile
            key={kpi.key}
            label={kpi.label}
            value={kpi.value}
            delta={kpi.delta}
            subline={kpi.subline}
            values={kpi.bars}
            tone={kpi.tone}
          />
        ))}
      </section>
      <section className="panel coaching-card" aria-label="Coaching KPI">
        <Eyebrow>Coaching KPI</Eyebrow>
        <ProgressRing
          done={coaching.done}
          total={coaching.total}
          expected={coaching.expected}
        />
        <p>
          <strong
            className={coaching.behind ? "tone-warn semantic" : undefined}
          >
            {coaching.behind} behind pace
          </strong>{" "}
          · {coaching.atZero} not started
        </p>
        <small>
          {coaching.excused ? `${coaching.excused} excused · ` : ""}
          {coaching.expected
            ? `Gold tick = ${coaching.expected} due by today`
            : `First due ${shortDate(coaching.firstDue)}`}
        </small>
        <Link className="panel-link" to="/coaching">
          Coaching →
        </Link>
      </section>
    </div>
  );
}

/** This cycle's totals, each next to the same point last cycle. */
function SoFar({ view }: { view: HomeView }) {
  const { soFar, calls, followUps } = view;
  if (!soFar) return null;
  return (
    <section className="panel so-far" aria-label="This cycle so far">
      <header>
        <h2>This cycle so far</h2>
        <small>
          {soFar.days === 1 ? "1 day" : `${soFar.days} days`} of results,
          compared with the same days last cycle
        </small>
      </header>
      <dl>
        {soFar.items.map((item) => (
          <div key={item.key}>
            <dt>{item.label}</dt>
            <dd>
              <strong>{item.value}</strong> {item.detail}
            </dd>
            <dd className={`change tone-${item.tone}`}>
              <span className="semantic">{item.change}</span>
            </dd>
          </div>
        ))}
        <div>
          <dt>Follow-ups due</dt>
          <dd>
            <strong>{followUps}</strong>
          </dd>
          <dd className="change">
            <Link to="/coaching?view=followups">
              {followUps ? "Close them →" : "All clear"}
            </Link>
          </dd>
        </div>
        {calls && (
          <div>
            <dt>Missed calls</dt>
            <dd>
              <strong>{calls.missRate}</strong>{" "}
              {calls.answered ? `AHT ${calls.aht}` : ""}
            </dd>
            <dd className="change">
              {!calls.answered
                ? "no phone data for this cycle yet"
                : calls.needs.length
                  ? calls.needs.map((row, i) => (
                      <span key={row.code + row.metric}>
                        {i ? ", " : ""}
                        <Link to={"/agent/" + row.code + "#calls"}>
                          {row.name} ({row.metric.toLowerCase()})
                        </Link>
                      </span>
                    ))
                  : `${calls.answered} answered`}
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}

/** Where a flag's button leads. */
const actionPath = (flag: HomeView["needs"][number]) =>
  flag.href
    ? flag.href
    : flag.action === "Coach"
      ? `/coaching?view=prep&agent=${encodeURIComponent(flag.code)}`
      : flag.action === "Review" && flag.kind.includes("followup")
        ? "/coaching?view=followups"
        : "";

type Need = HomeView["needs"][number];

/** One entry per person, most urgent first, each with everything about them. */
const byPerson = (needs: Need[]) => {
  const people = new Map<string, Need[]>();
  for (const flag of needs) {
    const key = flag.kind === "status-map" ? flag.id : flag.code;
    people.set(key, [...(people.get(key) ?? []), flag]);
  }
  return [...people.values()];
};

/** People on the list, and items for each, before it is expanded. */
const peopleShown = 6;
const itemsShown = 2;

function NeedsYou({ view }: { view: HomeView }) {
  const { openAgent } = useShared();
  const navigate = useNavigate();
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [past, setPast] = useState("");
  const [all, setAll] = useState(false);
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const urgent = view.needs.filter((flag) => flag.severity === "URGENT");
  const people = byPerson(view.needs);
  const open = view.needs.length + (view.paceSummary ? 1 : 0);
  const item = (flag: Need) => (
    <li key={flag.id} className="need">
      <input
        type="checkbox"
        aria-label={`Select ${flag.name}: ${flag.reason}`}
        checked={ticked.has(flag.id)}
        onChange={() => {
          const next = new Set(ticked);
          if (!next.delete(flag.id)) next.add(flag.id);
          setTicked(next);
        }}
      />
      <div>
        <div>{flag.reason}</div>
        <small>{flag.detail}</small>{" "}
        <Why code={flag.code} dates={flag.dates ?? []} />
      </div>
      <span className="need-actions">
        {flag.worked ? (
          <WrongShift code={flag.code} name={flag.name} worked={flag.worked} />
        ) : flag.kind === "leaver" ? (
          <LeaverAnswer
            code={flag.code}
            name={flag.name}
            since={flag.dates![0]}
          />
        ) : (
          <button
            type="button"
            className="secondary small"
            aria-label={`${flag.action} ${flag.name}: ${flag.reason}`}
            onClick={() => {
              const path = actionPath(flag);
              if (path) navigate(path);
              else openAgent(flag.code);
            }}
          >
            {flag.action}
          </button>
        )}
        <ActionMenu target={flagTarget(flag, flag.name)} today={view.today} />
      </span>
    </li>
  );
  return (
    <Section
      title="Needs you"
      className="home-needs"
      action={
        <span className="panel-note need-head">
          {!past && `${urgent.length} urgent · ${open} open`}
          <FlagCycleSelect value={past} onChange={setPast} />
        </span>
      }
    >
      <BulkActions
        targets={view.needs
          .filter((flag) => ticked.has(flag.id))
          .map((flag) => flagTarget(flag, flag.name))}
        today={view.today}
        done={() => setTicked(new Set())}
      />
      {past ? (
        <CycleFlagList cycle={past} />
      ) : open ? (
        <>
          <ul className="needs-list">
            {(all ? people : people.slice(0, peopleShown)).map((flags) => {
              const [first] = flags;
              const team = first.kind === "status-map";
              const shown =
                all || opened.has(first.code)
                  ? flags
                  : flags.slice(0, itemsShown);
              const hidden = flags.length - shown.length;
              return (
                <li key={first.id} className="need-person">
                  <span aria-hidden="true">
                    <Avatar name={first.name} code={first.code} />
                  </span>
                  <div>
                    <div className="need-name">
                      {team ? (
                        <strong>{first.name}</strong>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openAgent(first.code)}
                        >
                          {first.name}
                        </button>
                      )}
                      <Severity level={first.severity} />
                    </div>
                    <ul>{shown.map(item)}</ul>
                    {hidden > 0 && (
                      <button
                        type="button"
                        className="need-more"
                        aria-label={`Show ${hidden} more for ${first.name}`}
                        onClick={() =>
                          setOpened(new Set(opened).add(first.code))
                        }
                      >
                        {hidden} more
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
            {view.paceSummary && (
              <li className="need-person">
                <span className="need-icon" aria-hidden="true">
                  2×
                </span>
                <div>
                  <div className="need-name">
                    <strong>Coaching pace</strong> <Severity level="SOON" />
                  </div>
                  <div className="need-pace">
                    <div>
                      <div>{view.paceSummary.reason}</div>
                      <small>{view.paceSummary.detail}</small>
                    </div>
                    <Link className="secondary small" to="/coaching">
                      View
                    </Link>
                  </div>
                </div>
              </li>
            )}
          </ul>
          {(people.length > peopleShown ||
            people.some((flags) => flags.length > itemsShown)) && (
            <button
              type="button"
              className="show-all"
              aria-expanded={all}
              onClick={() => {
                setAll(!all);
                setOpened(new Set());
              }}
            >
              {all
                ? "Show fewer"
                : `Show all ${view.needs.length} for ${people.length} people`}
            </button>
          )}
        </>
      ) : (
        <Empty>Nothing needs you right now.</Empty>
      )}
    </Section>
  );
}

function Week({ view }: { view: HomeView }) {
  const { openAgent } = useShared();
  const { days, rows, caption } = view.week;
  return (
    <Section
      title="The week"
      className="home-week"
      action={
        <Link className="panel-link" to="/attendance">
          Full cycle →
        </Link>
      }
    >
      {rows.length ? (
        <>
          <div
            className="week-grid"
            role="group"
            aria-label={"The week: " + caption}
          >
            <div className="week-row week-days" aria-hidden="true">
              <span />
              {days.map((date) => (
                <small key={date}>{dayName(date)}</small>
              ))}
            </div>
            {rows.map((row) => (
              <div className="week-row" key={row.code}>
                <button
                  type="button"
                  className="week-name"
                  onClick={() => openAgent(row.code)}
                >
                  {row.name}
                </button>
                {row.cells.map((cell) => (
                  <HeatCell
                    key={cell.date}
                    status={cell.status}
                    label={`${row.name}, ${dayName(cell.date)} ${shortDate(cell.date)}: ${cell.label ?? cell.status ?? "No record"}`}
                  />
                ))}
              </div>
            ))}
          </div>
          <div className="panel-foot-legend">
            <HeatLegend />
          </div>
        </>
      ) : (
        <Empty>No team members to show.</Empty>
      )}
    </Section>
  );
}

function Queues({ view }: { view: HomeView }) {
  return (
    <Section title="Queues today" className="home-queues">
      {view.queues.length ? (
        <div className="queue-list">
          {view.queues.map((queue) => (
            <div className="queue" key={queue.line}>
              <div className="queue-head">
                <h3>{queue.line}</h3>
                <span className={queue.short ? "short" : ""}>
                  {queue.scheduled} of {queue.total}
                  {queue.short ? ` · ${queue.short} short` : ""}
                </span>
              </div>
              <div className="queue-bar" aria-hidden="true">
                <i
                  className={queue.short ? "short" : ""}
                  style={{
                    width: `${queue.total ? (queue.scheduled / queue.total) * 100 : 0}%`,
                  }}
                />
              </div>
              <ul className="chips">
                {queue.agents.map((agent) => (
                  <li
                    key={agent.code}
                    className={agent.state === "on" ? "chip on" : "chip"}
                  >
                    {agent.name}
                    {agent.state !== "on" && ` · ${agent.state}`}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <Empty>No schedule for today.</Empty>
      )}
    </Section>
  );
}

function Exceptions({ view }: { view: HomeView }) {
  const run = useCopy();
  const title =
    view.reportLabel === "yesterday"
      ? "Yesterday, in exceptions"
      : `${view.reportLabel}, in exceptions`;
  const cell = (label: string, value: string | null, tone: string) => (
    <td
      role="cell"
      data-label={label}
      className={"numeric mono " + (value ? tone : "quiet")}
    >
      {value ?? "—"}
    </td>
  );
  return (
    <Section
      title={title}
      className="home-exceptions"
      action={
        view.hasReport ? (
          <button
            type="button"
            className="secondary small"
            onClick={() => run(() => copyEod(view.reportDay), "Report copied.")}
          >
            Copy for EOD
          </button>
        ) : undefined
      }
    >
      {view.exceptions.length ? (
        <DataTable label={title} cards>
          <thead>
            <tr>
              <th>Agent</th>
              <th>Status</th>
              <th>Login</th>
              <th className="numeric">Late</th>
              <th className="numeric">Missing</th>
              <th className="numeric">Break</th>
              <th>
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {view.exceptions.map((row) => (
              <tr key={row.code} role="row">
                <td role="cell">
                  <Person name={row.name} code={row.code} />
                  {row.line && <small className="under-name">{row.line}</small>}
                </td>
                <td role="cell">
                  <span
                    className={
                      "tag " +
                      (row.status === "Present"
                        ? "good"
                        : row.status === "NCNS" ||
                            row.status === "AWOL" ||
                            row.status === "Absent"
                          ? "bad"
                          : "info")
                    }
                  >
                    {row.status}
                  </span>
                  {row.waivers.map((label) => (
                    <small className="correction-note" key={label}>
                      {label}
                    </small>
                  ))}
                  {row.note && (
                    <small className="correction-note">{row.note}</small>
                  )}
                </td>
                <td role="cell" data-label="Login" className="mono">
                  {row.login ?? "—"}
                </td>
                {cell("Late", row.late, "warn")}
                {cell("Missing", row.missing, "bad")}
                {cell("Break", row.break, "warn")}
                <td role="cell">
                  <span className="day-tools">
                    <Why code={row.code} dates={[view.reportDay]} />
                    <ActionMenu
                      target={{
                        type: "day",
                        code: row.code,
                        name: row.name,
                        what: shortDate(view.reportDay),
                        dates: [view.reportDay],
                        parts: ["late", "missing", "break", "absence"],
                      }}
                      today={view.today}
                    />
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : (
        <Empty>
          {view.hasReport
            ? `No exceptions ${view.reportLabel === "yesterday" ? "yesterday" : "on " + view.reportLabel}.`
            : "No attendance reported yet."}
        </Empty>
      )}
    </Section>
  );
}

function Lateness({ view }: { view: HomeView }) {
  const { bars, average, caption } = view.lateness;
  const max = Math.max(1, ...bars.map((bar) => bar.minutes ?? 0));
  const description = bars
    .map(
      (bar) =>
        `${shortDate(bar.date)} ${bar.minutes === null ? "not reported" : duration(bar.minutes)}`,
    )
    .join(", ");
  return (
    <Section title="Lateness" className="home-lateness">
      <Summary>{caption}</Summary>
      {bars.some((bar) => bar.minutes !== null) ? (
        <>
          <div
            className="trend"
            role="img"
            aria-label={`Team late minutes per day. ${description}.`}
          >
            {average !== null && average > 0 && (
              <>
                <span
                  className="trend-average"
                  style={{ bottom: `${(average / max) * 100}%` }}
                >
                  <small>avg {duration(average)}</small>
                </span>
              </>
            )}
            {bars.map((bar, i) => (
              <i
                key={bar.date}
                className={
                  i === bars.length - 1
                    ? "latest"
                    : (bar.minutes ?? 0) > (average ?? 0)
                      ? "above"
                      : ""
                }
                style={{ height: `${((bar.minutes ?? 0) / max) * 100}%` }}
                title={`${shortDate(bar.date)}: ${bar.minutes === null ? "not reported" : duration(bar.minutes)}`}
              />
            ))}
          </div>
          <div className="trend-axis" aria-hidden="true">
            <span>{shortDate(bars[0].date)}</span>
            <span>{shortDate(bars[bars.length - 1].date)}</span>
          </div>
        </>
      ) : (
        <Empty>No lateness to chart yet.</Empty>
      )}
    </Section>
  );
}

/** Names on the shout-out card before it is expanded. */
const namesShown = 4;

function ShoutOut({ view }: { view: HomeView }) {
  const run = useCopy();
  const { caption, people, text } = view.shoutout;
  const [all, setAll] = useState(false);
  const hidden = people.length - namesShown;
  return (
    <section className="shout home-shout" aria-label="Worth a shout-out">
      <h2>
        <Star size={16} fill="currentColor" aria-hidden="true" /> Worth a
        shout-out
      </h2>
      <p>{caption}</p>
      <ul>
        {(all ? people : people.slice(0, namesShown)).map((person) => (
          <li key={person.code}>
            <span aria-hidden="true">
              <Avatar {...person} />
            </span>
            {person.name}
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <button
          type="button"
          className="shout-more"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? "Show fewer" : `and ${hidden} more`}
        </button>
      )}
      {!!people.length && (
        <button
          type="button"
          onClick={() => run(() => copy(text), "Shout-out copied.")}
        >
          Copy shout-out
        </button>
      )}
    </section>
  );
}

type SideView = HomeView & {
  side: Side;
  sides: Record<Side, { people: number; urgent: number }>;
  tasks: string[];
  cycle: string;
  kpiTargets: KpiTargetsView;
  closing: Closing;
  kpiRisk: KpiRisk;
  sinceLast: Changes | null;
  readLine: string | null;
};

const sideNames = { inbound: "Inbound", outbound: "Outbound" } as const;

function SideSwitch({
  side,
  view,
  choose,
}: {
  side: Side;
  view?: SideView;
  choose: (side: Side) => void;
}) {
  return (
    <div className="segmented side-switch" role="group" aria-label="Team side">
      {(["inbound", "outbound"] as const).map((key) => (
        <button
          key={key}
          type="button"
          aria-pressed={side === key}
          onClick={() => choose(key)}
        >
          {sideNames[key]}
          {view && ` · ${view.sides[key].people}`}
          {!!view?.sides[key].urgent && <b> {view.sides[key].urgent} urgent</b>}
        </button>
      ))}
    </div>
  );
}

/** What the outbound team works through every day. */
function OutboundWork({ view }: { view: SideView }) {
  return (
    <Section
      title="Outbound tasks"
      className="outbound-work"
      action={<OutboundNumbersButton cycle={view.cycle} />}
    >
      {view.tasks.length ? (
        <ul className="chips panel-body outbound-tasks">
          {view.tasks.map((task) => (
            <li className="chip" key={task}>
              {task}
            </li>
          ))}
        </ul>
      ) : (
        <Empty>
          No daily tasks listed yet.{" "}
          <Link to="/settings?tab=rules#kpi-rules">Add them in Settings</Link>
        </Empty>
      )}
    </Section>
  );
}

export function Home() {
  const [side, setSide] = useRemembered<Side>("home-side", "inbound");
  const result = useView<SideView>("/v2/home?side=" + side);
  return (
    <>
      <SideSwitch side={side} view={result.data} choose={setSide} />
      <HomeSide key={side} result={result} />
    </>
  );
}

function HomeSide({
  result,
}: {
  result: ReturnType<typeof useView<SideView>>;
}) {
  const view = result.data;
  useHead(undefined, view?.summary);
  if (!view)
    return result.error ? (
      <LoadError title="Home" error={result.error} retry={result.reload} />
    ) : (
      <>
        <div className="home-row home-first">
          <Skeleton className="tall" label="today's floor" />
          <Skeleton className="tall" label="key numbers" />
          <Skeleton className="tall" label="coaching" />
        </div>
        <div className="home-split">
          <Skeleton className="panel-size" label="needs you" />
          <Skeleton className="panel-size" label="the week" />
        </div>
      </>
    );
  const outbound = view.side === "outbound";
  if (outbound && !view.sides.outbound.people)
    return (
      <>
        <RosterHold />
        <Section title="Outbound">
          <Empty>
            Nobody on your roster has an outbound account yet. People appear
            here once your roster sheet lists them under one.
          </Empty>
        </Section>
      </>
    );
  return (
    <>
      <RosterHold />
      <Urgent view={view} />
      <FirstRow view={view} />
      {outbound && <OutboundWork view={view} />}
      <KpiTargetsCard view={view.kpiTargets} outbound={outbound} />
      <SoFar view={view} />
      <div className="home-split">
        <div className="stack">
          <NeedsYou view={view} />
          <KpiRiskCard people={view.kpiRisk} />
          <Exceptions view={view} />
        </div>
        <div className="home-stack">
          <Week view={view} />
          <Queues view={view} />
          <Lateness view={view} />
          <ShoutOut view={view} />
        </div>
      </div>
      {(view.scheduleNotice ||
        view.sinceLast ||
        view.readLine ||
        view.closing) && (
        <Section title="Housekeeping" className="housekeeping">
          {view.closing && <ClosingCard card={view.closing} />}
          <SinceLastPaste changes={view.sinceLast} read={view.readLine} />
          {view.scheduleNotice && (
            <p className="notice-line">
              {view.scheduleNotice}{" "}
              <Link className="panel-link" to="/schedule">
                Edit schedule
              </Link>
            </p>
          )}
        </Section>
      )}
    </>
  );
}
