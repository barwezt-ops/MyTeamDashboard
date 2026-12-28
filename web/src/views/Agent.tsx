import { Why } from "../v2/Why";
import {
  ExcuseDialog,
  LeaveDialog,
  LeaverAnswer,
  PauseDialog,
  PersonPanel,
  usePerson,
  type Person,
} from "../v2/People";
import { MenuList, Popover } from "../components/Popover";
import { WrongShift } from "../v2/WrongShift";
import { ActionMenu, flagTarget } from "../v2/ActionMenu";
import { itemText, ruleNames } from "../v2/ruleNames";
import { Calls } from "../v2/Calls";
import { KpiDashboard } from "../v2/KpiDashboard";
import type { AgentKpi } from "../../../server/src/v2/kpi";
import { MarkDialog, UndoCoaching } from "../v2/coachingOutside";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowUpRight, X } from "lucide-react";
import type { ProfileView } from "../../../server/src/v2/profile";
import { escalationText, mprText } from "../../../server/src/v2/documents";
import {
  duration,
  fullDate,
  shortDate,
} from "../../../server/src/v2/templates";
import { api } from "../api";
import {
  Avatar,
  HeatCell,
  HeatLegend,
  Severity,
  Toast,
} from "../components/design";
import { DataTable, Empty, ErrorNotice, Section } from "../components/ui";
import { BarSeries } from "../v2/charts";
import { SharedContext, useHead, useShared, useView } from "../v2/context";
import {
  DismissDialog,
  DocumentDialog,
  NoteDialog,
  useSave,
  type NoteDraft,
} from "../v2/dialogs";
import { CycleSelect, LoadError, Skeleton, useCopy } from "../v2/parts";
import { copy } from "../v2/copy";

type Profile = ProfileView & {
  cycles: { from: string; to: string }[];
  kpi: AgentKpi | null;
};
type Dialog =
  | { type: "note"; note: NoteDraft }
  | { type: "dismiss"; flag: Profile["flags"][number] }
  | { type: "mpr" | "escalation" | "coached" | "leave" | "pause" | "excuse" }
  | null;

const resultTone: Record<string, string> = {
  kept: "good",
  "not kept": "bad",
  pending: "warn",
};

function Header({
  view,
  drawer,
  person,
  open,
}: {
  view: Profile;
  drawer: boolean;
  person?: Person;
  open: (dialog: Dialog) => void;
}) {
  const { agent } = view;
  const copyText = useCopy();
  const coach = (tab: string) =>
    `/coaching?agent=${encodeURIComponent(agent.code)}&view=${tab}`;
  const leave = () => window.dispatchEvent(new Event("dashboard:close-drawer"));
  const facts = [
    ["Code", agent.code],
    ["Department", agent.department],
    ["Line", agent.line],
    ["Shift", agent.shift],
    ["Account", agent.account],
    [
      "Hired",
      agent.hireDate &&
        [fullDate(agent.hireDate), agent.tenure].filter(Boolean).join(" · "),
    ],
    ["HR status", agent.status],
  ].filter(([, value]) => value);
  return (
    <section className="panel profile-head" aria-label="Agent">
      <div className="profile-identity">
        <span aria-hidden="true">
          <Avatar name={agent.shortName} code={agent.code} />
        </span>
        {drawer && <h2>{agent.shortName}</h2>}
        {agent.newHire && <span className="tag warn">{agent.newHire}</span>}
        <div className="profile-actions">
          <Link className="primary small" to={coach("log")} onClick={leave}>
            Log coaching
          </Link>
          <Link className="secondary small" to={coach("prep")} onClick={leave}>
            Prep coaching
          </Link>
          <button
            type="button"
            className="secondary small"
            onClick={() =>
              void copyText(() => copy(view.oneOnOne), "1:1 summary copied.")
            }
          >
            Copy 1:1 summary
          </button>
          <Popover label={`More for ${agent.shortName}`} button="More">
            {(close) => (
              <MenuList
                close={close}
                items={[
                  {
                    label: "Mark coached",
                    onSelect: () => open({ type: "coached" }),
                  },
                  {
                    label: "Add note",
                    onSelect: () =>
                      open({
                        type: "note",
                        note: { date: view.today, body: "", tags: [] },
                      }),
                  },
                  {
                    label: "MPR prep",
                    onSelect: () => open({ type: "mpr" }),
                  },
                  {
                    label: "Draft escalation",
                    onSelect: () => open({ type: "escalation" }),
                  },
                  ...(person && !person.departure
                    ? [
                        {
                          label: "Pause",
                          onSelect: () => open({ type: "pause" }),
                        },
                        ...(person.excused
                          ? []
                          : [
                              {
                                label: "Excuse from coaching",
                                onSelect: () => open({ type: "excuse" }),
                              },
                            ]),
                        {
                          label: "Mark as left",
                          danger: true,
                          onSelect: () => open({ type: "leave" }),
                        },
                      ]
                    : []),
                ]}
              />
            )}
          </Popover>
          {drawer && (
            <Link
              className="panel-link"
              to={"/agent/" + encodeURIComponent(agent.code)}
              onClick={leave}
            >
              Full profile <ArrowUpRight size={13} />
            </Link>
          )}
        </div>
      </div>
      <dl>
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd
              title={
                label === "Department" ? agent.departmentTooltip : undefined
              }
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Incidents({ view }: { view: Profile }) {
  return (
    <Section
      title="Breaks & roaming"
      action={<span className="panel-note">{view.cycleLabel}</span>}
    >
      <ul className="facts">
        {view.incidents.map((row) => (
          <li key={row.id}>
            <p>{row.line}</p>
            {row.disputed && <p className="quiet">{row.disputed}</p>}
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Calendar({ view }: { view: Profile }) {
  const [chosen, setChosen] = useState("");
  const day = view.calendar.find((cell) => cell.date === chosen);
  return (
    <Section
      title="This cycle, day by day"
      action={<span className="panel-note">{view.cycleLabel}</span>}
    >
      <div className="panel-body">
        <ol className="calendar-month">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((name) => (
            <li className="weekday" key={name} aria-hidden="true">
              {name}
            </li>
          ))}
          {view.calendar.map((cell, index) => (
            <li
              key={cell.date}
              style={
                index
                  ? undefined
                  : { gridColumnStart: new Date(cell.date).getUTCDay() + 1 }
              }
            >
              <button
                type="button"
                className={cell.planned ? "grid-cell is-planned" : "grid-cell"}
                title={cell.incidents.join("\n") || undefined}
                aria-pressed={chosen === cell.date}
                aria-label={`${shortDate(cell.date)}: ${cell.planned ? "planned " : ""}${cell.correction ? cell.label : (cell.status ?? "No record")}`}
                onClick={() => setChosen(chosen === cell.date ? "" : cell.date)}
              >
                <span aria-hidden="true">
                  <HeatCell status={cell.status} />
                </span>
                <small aria-hidden="true">{Number(cell.date.slice(8))}</small>
                {cell.mark && (
                  <b className="cell-text" aria-hidden="true">
                    {cell.mark}
                  </b>
                )}
                {!!cell.incidents.length && (
                  <i className="incident-marker" aria-hidden="true" />
                )}
                {cell.correction && (
                  <i className="correction-mark" aria-hidden="true" />
                )}
              </button>
            </li>
          ))}
        </ol>
        {day && (
          <div className="day-card" role="status">
            <strong>{shortDate(day.date)}</strong>
            <Why code={view.agent.code} dates={[day.date]} />
            <dl className="day-details">
              {day.details.map(([label, value], index) => (
                <div key={label + index}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        <HeatLegend />
        <h3>Next 7 days</h3>
        <ul className="chips">
          {view.next7.map((next) => (
            <li
              key={next.date}
              className={next.status === "Scheduled" ? "chip on" : "chip"}
            >
              {shortDate(next.date)} · {next.plan}
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}

function Coaching({ view }: { view: Profile }) {
  const { save, error } = useSave();
  const { timeline, done, target } = view.coaching;
  return (
    <Section
      title="Coaching timeline"
      action={
        <span className="panel-note">
          {done} of {target} this cycle
        </span>
      }
    >
      <div className="panel-body">
        {error && <ErrorNotice>{error}</ErrorNotice>}
        {timeline.length ? (
          <ol className="timeline">
            {timeline.map((row) => (
              <li key={row.id}>
                <div className="timeline-head">
                  <strong>{shortDate(row.date)}</strong>
                  <span className="tag">{row.type}</span>
                  {row.source === "outside" && (
                    <span className="tag">Logged outside the app</span>
                  )}
                  <Link
                    className="secondary small"
                    to={
                      "/coaching?view=log&agent=" +
                      view.agent.code +
                      "&edit=" +
                      row.id
                    }
                    onClick={() =>
                      window.dispatchEvent(new Event("dashboard:close-drawer"))
                    }
                  >
                    {row.source === "outside" ? "Add details" : "Edit"}
                  </Link>
                  {row.source === "outside" && <UndoCoaching id={row.id} />}
                  <span className="quiet">{row.reasons.join(", ")}</span>
                </div>
                <p>{row.whatHappened}</p>
                {row.whatWasSaid && <p className="quiet">{row.whatWasSaid}</p>}
                <p>
                  <b>Agreed:</b> {row.nextStep}
                </p>
                <p className="step">
                  <span
                    className={"tag " + (resultTone[row.step.result] ?? "")}
                  >
                    {row.step.result}
                  </span>
                  {row.step.text}
                  {!row.acknowledged && (
                    <span className="quiet">Not yet acknowledged.</span>
                  )}
                </p>
                {row.followUp?.state === "open" && (
                  <div className="button-row">
                    {(["done", "kept", "not kept"] as const).map((state) => (
                      <button
                        key={state}
                        type="button"
                        className="secondary small"
                        aria-label={`Mark the ${shortDate(row.date)} follow-up ${state}`}
                        onClick={() =>
                          void save(
                            () =>
                              api(
                                `/v2/followups/${row.followUp!.id}`,
                                "PATCH",
                                { state },
                              ),
                            "Follow-up updated.",
                          )
                        }
                      >
                        Mark {state}
                      </button>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <Empty>No coaching recorded for this agent.</Empty>
        )}
      </div>
    </Section>
  );
}

function Notes({
  view,
  open,
}: {
  view: Profile;
  open: (dialog: Dialog) => void;
}) {
  const { save, error } = useSave();
  const [removing, setRemoving] = useState<number | null>(null);
  return (
    <Section
      title="Private notes"
      action={
        <button
          type="button"
          className="secondary small"
          onClick={() =>
            open({
              type: "note",
              note: { date: view.today, body: "", tags: [] },
            })
          }
        >
          New note
        </button>
      }
    >
      <div className="panel-body">
        {error && <ErrorNotice>{error}</ErrorNotice>}
        {view.notes.length ? (
          <ul className="notes">
            {view.notes.map((note) => (
              <li key={note.id}>
                <div className="timeline-head">
                  <strong>{shortDate(note.date)}</strong>
                  {note.tags.map((tag) => (
                    <span className="tag" key={tag}>
                      {tag}
                    </span>
                  ))}
                </div>
                <p>{note.body}</p>
                <div className="button-row">
                  <button
                    type="button"
                    className="secondary small"
                    onClick={() => open({ type: "note", note })}
                  >
                    Edit
                  </button>
                  {removing === note.id ? (
                    <button
                      type="button"
                      className="danger small"
                      onClick={() =>
                        void save(
                          () => api(`/v2/notes/${note.id}`, "DELETE"),
                          "Note deleted.",
                        )
                      }
                    >
                      Confirm delete
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="secondary small"
                      onClick={() => setRemoving(note.id)}
                    >
                      Delete
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>No private notes.</Empty>
        )}
        {!!view.earlierNotes.length && (
          <>
            <h3>Earlier notes</h3>
            <ul className="notes">
              {view.earlierNotes.map((note) => (
                <li key={note.id}>
                  <div className="timeline-head">
                    <strong>{shortDate(note.date)}</strong>
                    {note.followUpDate && (
                      <span className="quiet">
                        Follow-up {shortDate(note.followUpDate)}
                      </span>
                    )}
                  </div>
                  <p>{note.whatHappened}</p>
                  {note.whatWasSaid && (
                    <p className="quiet">{note.whatWasSaid}</p>
                  )}
                  {note.nextStep && (
                    <p>
                      <b>Agreed:</b> {note.nextStep}
                    </p>
                  )}
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={note.done}
                      onChange={() =>
                        void save(
                          () =>
                            api(`/notes/${note.id}`, "PATCH", {
                              done: !note.done,
                            }),
                          "Note updated.",
                        )
                      }
                    />
                    Done
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Section>
  );
}

function Details({ view, drawer }: { view: Profile; drawer: boolean }) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = () => setDialog(null);
  const [all, setAll] = useState(false);
  const person = usePerson(view.agent.code);
  const trend = (key: "lateMinutes" | "missingMinutes" | "qa") =>
    view.trends.map((row) => ({ label: row.label, value: row[key] }));
  const history = all ? view.discrepancies : view.discrepancies.slice(0, 8);
  // A measure no one has a value for says nothing.
  const scores = view.scorecard.filter(
    (row) => row.value !== "—" || row.team !== "—",
  );
  const nothing = [
    !view.flags.length && "open flags",
    !view.incidents.length && "break or roaming violations",
    !view.patterns.length && "repeating pattern",
    !view.discrepancies.length && "discrepancies",
  ].filter((text) => typeof text === "string");
  return (
    <div className={drawer ? "profile in-drawer" : "profile"}>
      <Header
        view={view}
        drawer={drawer}
        person={person.data}
        open={setDialog}
      />
      <PersonPanel code={view.agent.code} result={person} />
      <KpiDashboard
        kpi={view.kpi}
        account={view.agent.account}
        cycle={view.cycle.from}
      />
      <div className="profile-columns">
        <div className="stack">
          {!!view.flags.length && (
            <Section title="Open flags">
              <ul className="flag-list">
                {view.flags.map((flag) => (
                  <li key={flag.id}>
                    {flag.state === "explained" ? (
                      <span className="tag">Explained</span>
                    ) : (
                      <Severity level={flag.severity} />
                    )}
                    <div>
                      <strong>
                        {flag.href ? (
                          <Link to={flag.href}>{flag.reason}</Link>
                        ) : (
                          flag.reason
                        )}
                      </strong>
                      <small>{flag.detail}</small>
                      <Why code={view.agent.code} dates={flag.dates ?? []} />
                    </div>
                    {flag.worked && (
                      <WrongShift
                        code={view.agent.code}
                        name={view.agent.shortName}
                        worked={flag.worked}
                      />
                    )}
                    {flag.kind === "leaver" && (
                      <LeaverAnswer
                        code={view.agent.code}
                        name={view.agent.shortName}
                        since={flag.dates![0]}
                      />
                    )}
                    {flag.state !== "explained" && (
                      <ActionMenu
                        target={flagTarget(flag, view.agent.shortName)}
                        today={view.today}
                      />
                    )}
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <Section
            title="Cycle scorecard"
            action={
              <span className="panel-note">Against the team average</span>
            }
          >
            <dl className="scorecard">
              {scores.map((row) => (
                <div key={row.key}>
                  <dt>{row.label}</dt>
                  <dd>
                    <strong>{row.value}</strong>
                    <small>Team {row.team}</small>
                    {row.note && <small>{row.note}</small>}
                  </dd>
                </div>
              ))}
            </dl>
            <div className="panel-body">
              <p>Lateness: {view.lateness.split}</p>
              {!!view.lateness.ladder.length && (
                <ul className="facts" aria-label="Lateness ladder">
                  {view.lateness.ladder.map((row) => (
                    <li key={row.range}>
                      <p>
                        {row.range}: {row.count} this cycle.
                        {row.reached && ` Reached: ${row.reached}.`} {row.next}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Section>
          <Calendar view={view} />
          <Coaching view={view} />
          {!!view.discrepancies.length && (
            <Section
              title="Discrepancy history"
              action={
                view.discrepancies.length > 8 && (
                  <button
                    type="button"
                    className="panel-link"
                    onClick={() => setAll(!all)}
                  >
                    {all
                      ? "Show fewer"
                      : `Show all ${view.discrepancies.length}`}
                  </button>
                )
              }
            >
              <DataTable label="Discrepancy history">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>What</th>
                    <th>State</th>
                    <th>TL comment</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((row) => (
                    <tr key={row.id}>
                      <td className="nowrap">{shortDate(row.date)}</td>
                      <td>
                        {ruleNames[row.ruleId] ?? row.ruleId}
                        {row.missing &&
                          row.missing !== ruleNames[row.ruleId] && (
                            <small className="quiet block">
                              {itemText(row.ruleId, row.missing)}
                            </small>
                          )}
                        {row.attendanceLabel?.includes(" · ") && (
                          <small className="correction-note">
                            {row.attendanceLabel}
                          </small>
                        )}
                        <Why code={view.agent.code} dates={[row.date]} />
                      </td>
                      <td>{row.explanation ? "Explained" : row.state}</td>
                      <td>{row.explanation || row.tlComment || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </Section>
          )}
        </div>
        <div className="stack">
          <Calls key={view.agent.code} calls={view.calls} />
          {!!view.incidents.length && <Incidents view={view} />}
          <Section title="Last 6 cycles">
            <div className="trend-grid">
              <BarSeries
                title="Late time"
                bars={trend("lateMinutes")}
                format={duration}
              />
              <BarSeries
                title="Missing time"
                bars={trend("missingMinutes")}
                format={duration}
              />
              {view.qa.connected ||
              view.trends.some((row) => row.qa !== null) ? (
                <BarSeries
                  title="QA average"
                  bars={trend("qa")}
                  format={(value) => value + "%"}
                  floor={60}
                />
              ) : (
                <Empty>QA is not connected.</Empty>
              )}
            </div>
          </Section>
          {!!view.patterns.length && (
            <Section title="Patterns">
              <ul className="facts">
                {view.patterns.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            </Section>
          )}
          <Notes view={view} open={setDialog} />
          {!!nothing.length && (
            <p className="quiet profile-nothing">
              Nothing recorded: {nothing.join(", ")}.
            </p>
          )}
        </div>
      </div>
      {!!view.dismissed.length && (
        <details className="panel dismissed">
          <summary>Dismissed flags ({view.dismissed.length})</summary>
          <ul className="facts">
            {view.dismissed.map((row) => {
              const [, from, kind] = row.id.split("|");
              return (
                <li key={row.id}>
                  Cycle from {shortDate(from)} · {kind} · dismissed{" "}
                  {shortDate(row.at)}: {row.reason}
                </li>
              );
            })}
          </ul>
        </details>
      )}
      {dialog?.type === "note" && (
        <NoteDialog code={view.agent.code} note={dialog.note} close={close} />
      )}
      {dialog?.type === "coached" && (
        <MarkDialog code={view.agent.code} today={view.today} close={close} />
      )}
      {dialog?.type === "leave" && (
        <LeaveDialog
          code={view.agent.code}
          name={view.agent.shortName}
          close={close}
        />
      )}
      {dialog?.type === "pause" && (
        <PauseDialog
          code={view.agent.code}
          name={view.agent.shortName}
          today={view.today}
          close={close}
        />
      )}
      {dialog?.type === "excuse" && (
        <ExcuseDialog
          code={view.agent.code}
          name={view.agent.shortName}
          close={close}
        />
      )}
      {dialog?.type === "dismiss" && (
        <DismissDialog
          flag={dialog.flag}
          name={view.agent.shortName}
          close={close}
        />
      )}
      {(dialog?.type === "mpr" || dialog?.type === "escalation") && (
        <DocumentDialog
          title={dialog.type === "mpr" ? "MPR prep" : "Escalation draft"}
          text={(notes) =>
            (dialog.type === "mpr" ? mprText : escalationText)(view, notes)
          }
          close={close}
        />
      )}
    </div>
  );
}

function AgentProfile({ code, drawer }: { code: string; drawer: boolean }) {
  const [params, setParams] = useSearchParams();
  const cycle = drawer ? null : params.get("cycle");
  const result = useView<Profile>(
    "/v2/agents/" +
      encodeURIComponent(code) +
      (cycle ? `?cycle=${encodeURIComponent(cycle)}` : ""),
  );
  const view = result.data;
  if (!view)
    return result.error ? (
      <LoadError
        title="Agent profile"
        error={result.error}
        retry={result.reload}
      />
    ) : (
      <Skeleton className="screen-size" label="agent profile" />
    );
  return (
    <>
      {!drawer && (
        <>
          <PageTitle view={view} />
          <div className="toolbar">
            <CycleSelect
              cycles={view.cycles}
              value={view.cycle.from}
              onChange={(from) => setParams({ cycle: from })}
            />
            <span className="toolbar-end">
              <Link className="panel-link" to="/team">
                ← Team
              </Link>
            </span>
          </div>
        </>
      )}
      <Details view={view} drawer={drawer} />
    </>
  );
}

function PageTitle({ view }: { view: Profile }) {
  useHead(view.agent.shortName || view.agent.code);
  return null;
}

/** A modal drawer hides the page's toast, so it shows its own. */
function DrawerNotices({ children }: { children: ReactNode }) {
  const shared = useShared();
  const [toast, setToast] = useState("");
  const done = useCallback(() => setToast(""), []);
  const value = useMemo(() => ({ ...shared, notify: setToast }), [shared]);
  return (
    <SharedContext.Provider value={value}>
      {children}
      {toast && <Toast close={done}>{toast}</Toast>}
    </SharedContext.Provider>
  );
}

export function Agent({ code, close }: { code?: string; close?: () => void }) {
  const params = useParams();
  const id = code ?? params.code ?? "";
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!close || !dialog.current) return;
    const element = dialog.current;
    const trigger = document.activeElement;
    element.showModal();
    window.addEventListener("dashboard:close-drawer", close);
    return () => {
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus();
      window.removeEventListener("dashboard:close-drawer", close);
    };
  }, [close]);
  if (!close) return <AgentProfile key={id} code={id} drawer={false} />;
  return (
    <dialog
      ref={dialog}
      className="drawer"
      aria-label="Agent profile"
      onCancel={(event) => {
        // A dialog opened inside the drawer handles its own Escape.
        if (event.target === dialog.current) close();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) close();
      }}
    >
      <div className="drawer-inner">
        <button
          className="icon-button drawer-close"
          onClick={close}
          aria-label="Close agent profile"
        >
          <X size={20} />
        </button>
        <DrawerNotices>
          <AgentProfile code={id} drawer />
        </DrawerNotices>
      </div>
    </dialog>
  );
}
