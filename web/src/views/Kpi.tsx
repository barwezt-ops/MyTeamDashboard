// KPI standing, the payroll check and monthly reviews, by cycle.
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { KpiLevel, kpiView } from "../../../server/src/v2/kpi";
import { factKeys, kpiLevels, levelNames } from "../../../server/src/v2/kpi";
import type { mprList } from "../../../server/src/v2/mpr";
import type { PayrollView } from "../../../server/src/v2/payroll";
import { duration, plural, shortDate } from "../../../server/src/v2/templates";
import { CardCell, DataTable, Empty, Section } from "../components/ui";
import { useHead, useView } from "../v2/context";
import { copy, downloadCsv, tableHtml, tableText } from "../v2/copy";
import { Level } from "../v2/KpiStanding";
import { OutboundNumbersButton } from "../v2/OutboundNumbers";
import { MprDialog } from "../v2/MprDialog";
import { CycleSelect, LoadError, Person, Skeleton, useCopy } from "../v2/parts";

type Cycled = { cycle: string; cycles: { from: string; to: string }[] };
const tabs = [
  ["kpi", "KPI standing"],
  ["payroll", "Payroll check"],
  ["mpr", "Monthly reviews"],
] as const;
type Tab = (typeof tabs)[number][0];

const Gone = () => <small className="under-name">No longer on your team</small>;

function Standing({ view }: { view: Cycled & ReturnType<typeof kpiView> }) {
  const [only, setOnly] = useState<KpiLevel | "">("");
  const rows = view.rows.filter((row) => !only || row.level === only);
  if (!view.hasRules)
    return (
      <Section title="KPI standing">
        <Empty>
          No KPI rules yet. Add your company’s rules in{" "}
          <Link to="/settings?tab=rules#kpi-rules">Settings</Link> and this
          shows who is losing part of their KPI, and who is one step from it.
        </Empty>
      </Section>
    );
  return (
    <Section
      title="KPI standing"
      action={
        <span className="kpi-dashboard-head">
          <span className="panel-note">
            {view.phoneThrough
              ? `Phone data to ${shortDate(view.phoneThrough)}`
              : "No phone data for this cycle"}
          </span>
          {view.outbound && <OutboundNumbersButton cycle={view.cycle} />}
        </span>
      }
    >
      <div className="panel-body level-filter" role="group" aria-label="Show">
        <button
          type="button"
          className="chip"
          aria-pressed={!only}
          onClick={() => setOnly("")}
        >
          Everyone {view.rows.length}
        </button>
        {kpiLevels
          .filter((level) => view.counts[level])
          .map((level) => (
            <button
              key={level}
              type="button"
              className="chip"
              aria-pressed={only === level}
              onClick={() => setOnly(only === level ? "" : level)}
            >
              {levelNames[level]} {view.counts[level]}
            </button>
          ))}
      </div>
      <DataTable label="KPI standing" cards>
        <thead>
          <tr>
            <th>Agent</th>
            <th>Standing</th>
            <th>Quality</th>
            <th>Performance</th>
            <th>Lateness</th>
            <th>Breaks</th>
            <th>Leave</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.code} role="row">
              <td role="cell">
                <Person name={row.name} code={row.code} />
                {row.gone ? (
                  <Gone />
                ) : (
                  <small className="under-name">
                    {row.kpi?.rule ?? row.account}
                  </small>
                )}
              </td>
              <CardCell label="Standing">
                <Level level={row.level} />
              </CardCell>
              {factKeys.map((key) => {
                const fact = row.kpi?.facts[key];
                return (
                  <CardCell
                    key={key}
                    label={
                      {
                        quality: "Quality",
                        phone: "Performance",
                        lateness: "Lateness",
                        breaks: "Breaks",
                        leave: "Leave",
                      }[key]
                    }
                    className="kpi-fact"
                  >
                    {fact ? (
                      <div>
                        <span
                          className={
                            fact.level === "lost" || fact.level === "cut"
                              ? "kpi-bad"
                              : fact.level === "ok"
                                ? ""
                                : "kpi-warn"
                          }
                        >
                          {fact.value}
                        </span>
                        {fact.hint && <small>{fact.hint}</small>}
                      </div>
                    ) : (
                      "—"
                    )}
                  </CardCell>
                );
              })}
            </tr>
          ))}
        </tbody>
      </DataTable>
      <div className="panel-body quiet kpi-notes">
        {view.notes.map((note) => (
          <p key={note}>{note}</p>
        ))}
        <p>
          Counts use your corrections and waivers. A half day of leave counts as
          half. This shows your rules, not a payment.{" "}
          <Link to="/settings?tab=rules#kpi-rules">Edit rules</Link>
        </p>
      </div>
    </Section>
  );
}

function Payroll({ view }: { view: Cycled & PayrollView }) {
  const run = useCopy();
  const open = view.rows.filter((row) => row.open.length);
  const days = open.reduce((sum, row) => sum + row.open.length, 0);
  const total = (
    row: PayrollView["rows"][number],
    key: "late" | "missing" | "break",
  ) => {
    const own = Math.round(row.own[key]);
    const wfm = Math.round(row.wfm[key]);
    return (
      <div>
        {own ? duration(own) : "—"}
        {own !== wfm && (
          <small className="kpi-warn">WFM {wfm ? duration(wfm) : "0m"}</small>
        )}
      </div>
    );
  };
  return (
    <>
      <Section
        title="Still wrong in the WFM sheet"
        action={
          !!days && (
            <button
              type="button"
              className="secondary small"
              onClick={() =>
                run(
                  () =>
                    copy(tableText(view.openTable), tableHtml(view.openTable)),
                  "List copied.",
                )
              }
            >
              Copy list
            </button>
          )
        }
      >
        {days ? (
          <>
            <p className="panel-body quiet">
              Payroll reads WFM’s sheet. {plural(days, "day")} for{" "}
              {plural(open.length, "person", "people")} would still be counted
              against them.
            </p>
            <DataTable label="Still wrong in the WFM sheet" cards>
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Date</th>
                  <th>WFM sheet shows</th>
                  <th>Should be</th>
                  <th>WFM</th>
                </tr>
              </thead>
              <tbody>
                {open.flatMap((row) =>
                  row.open.map((day) => (
                    <tr key={row.code + day.date} role="row">
                      <td role="cell">
                        <Person name={row.name} code={row.code} />
                      </td>
                      <CardCell label="Date" className="nowrap">
                        {shortDate(day.date)}
                      </CardCell>
                      <CardCell label="WFM sheet shows">{day.wfm}</CardCell>
                      <CardCell label="Should be">{day.yours}</CardCell>
                      <CardCell label="WFM">
                        <span
                          className={
                            "tag " + (day.state === "Waiting" ? "" : "warn")
                          }
                        >
                          {day.state}
                        </span>
                      </CardCell>
                    </tr>
                  )),
                )}
              </tbody>
            </DataTable>
            <p className="panel-body kpi-notes">
              <Link className="panel-link" to="/attendance?view=wfm">
                Chase WFM →
              </Link>
            </p>
          </>
        ) : (
          <Empty>WFM’s sheet matches everything you corrected or waived.</Empty>
        )}
      </Section>
      <Section
        title="Totals by person"
        action={
          <div className="button-row">
            <button
              type="button"
              className="secondary small"
              onClick={() =>
                run(
                  () => copy(tableText(view.table), tableHtml(view.table)),
                  "Totals copied.",
                )
              }
            >
              Copy table
            </button>
            <button
              type="button"
              className="secondary small"
              onClick={() =>
                downloadCsv(`payroll-check-${view.cycle}.csv`, view.table)
              }
            >
              CSV
            </button>
          </div>
        }
      >
        {view.rows.length ? (
          <DataTable label="Totals by person" cards>
            <thead>
              <tr>
                <th>Agent</th>
                <th className="numeric">Days worked</th>
                <th className="numeric">Late</th>
                <th className="numeric">Late time</th>
                <th className="numeric">Missing</th>
                <th className="numeric">Breaks over</th>
                <th>Leave</th>
              </tr>
            </thead>
            <tbody>
              {view.rows.map((row) => (
                <tr key={row.code} role="row">
                  <td role="cell">
                    <Person name={row.name} code={row.code} />
                    {row.gone && <Gone />}
                  </td>
                  <CardCell label="Days worked" className="numeric">
                    {row.worked}
                  </CardCell>
                  <CardCell label="Late" className="numeric">
                    {row.lateCount || "—"}
                  </CardCell>
                  <CardCell label="Late time" className="numeric kpi-fact">
                    {total(row, "late")}
                  </CardCell>
                  <CardCell label="Missing" className="numeric kpi-fact">
                    {total(row, "missing")}
                  </CardCell>
                  <CardCell label="Breaks over" className="numeric kpi-fact">
                    {total(row, "break")}
                  </CardCell>
                  <CardCell label="Leave">{row.leave || "—"}</CardCell>
                </tr>
              ))}
            </tbody>
          </DataTable>
        ) : (
          <Empty>No recorded days in this cycle.</Empty>
        )}
      </Section>
    </>
  );
}

function Reviews({ view }: { view: Cycled & ReturnType<typeof mprList> }) {
  const [open, setOpen] = useState<{ code: string; name: string } | null>(null);
  const done = view.rows.filter((row) => row.doneOn).length;
  return (
    <Section
      title={`${view.month} reviews`}
      action={
        <span className="panel-note">
          {done} of {view.rows.length} done
        </span>
      }
    >
      {view.rows.length ? (
        <DataTable label={`${view.month} reviews`} cards>
          <thead>
            <tr>
              <th>Agent</th>
              <th>Account</th>
              <th>KPI</th>
              <th>Cycle before</th>
              <th>Status</th>
              <th>
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {view.rows.map((row) => (
              <tr key={row.code} role="row">
                <td role="cell">
                  <Person name={row.name} code={row.code} />
                </td>
                <CardCell label="Account">{row.account || "—"}</CardCell>
                <CardCell label="KPI">{row.kpi || "—"}</CardCell>
                <CardCell label="Cycle before">{row.lastKpi || "—"}</CardCell>
                <CardCell label="Status">
                  <span
                    className={
                      "tag " + (row.doneOn ? "good" : row.started ? "info" : "")
                    }
                  >
                    {row.doneOn
                      ? `Done ${shortDate(row.doneOn)}`
                      : row.started
                        ? "Draft saved"
                        : "Not started"}
                  </span>
                </CardCell>
                <td role="cell" className="row-actions">
                  <button
                    type="button"
                    className="secondary small"
                    aria-label={`${row.started ? "Open" : "Write"} MPR for ${row.name}`}
                    onClick={() => setOpen(row)}
                  >
                    {row.started ? "Open" : "Write MPR"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : (
        <Empty>No active agents.</Empty>
      )}
      {open && (
        <MprDialog
          code={open.code}
          name={open.name}
          cycle={view.cycle}
          close={() => setOpen(null)}
        />
      )}
    </Section>
  );
}

function Panel({
  tab,
  cycle,
  setCycle,
}: {
  tab: Tab;
  cycle: string;
  setCycle: (from: string) => void;
}) {
  const result = useView<Cycled>(
    `/v2/${tab}` + (cycle ? "?cycle=" + cycle : ""),
  );
  const view = result.data;
  if (!view)
    return result.error ? (
      <LoadError
        title="KPI & payroll"
        error={result.error}
        retry={result.reload}
      />
    ) : (
      <Skeleton className="screen-size" label="KPI and payroll" />
    );
  return (
    <>
      <div className="toolbar">
        <CycleSelect
          cycles={view.cycles}
          value={view.cycle}
          onChange={setCycle}
        />
      </div>
      {tab === "kpi" ? (
        <Standing view={view as Cycled & ReturnType<typeof kpiView>} />
      ) : tab === "payroll" ? (
        <Payroll view={view as Cycled & PayrollView} />
      ) : (
        <Reviews view={view as Cycled & ReturnType<typeof mprList>} />
      )}
    </>
  );
}

const summaries: Record<Tab, string> = {
  kpi: "Who is losing part of their KPI, and who is one step from it.",
  payroll: "Settle these before payroll closes, not after.",
  mpr: "Write the review, copy the email and keep track of who is done.",
};

export function Kpi() {
  const [params, setParams] = useSearchParams();
  const tab = tabs.find(([key]) => key === params.get("view"))?.[0] ?? "kpi";
  const cycle = params.get("cycle") ?? "";
  useHead("KPI & payroll", summaries[tab]);
  return (
    <>
      <nav className="tabs" aria-label="KPI and payroll sections">
        {tabs.map(([key, label]) => (
          <Link
            key={key}
            to={"?view=" + key + (cycle ? "&cycle=" + cycle : "")}
            aria-current={tab === key ? "page" : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>
      <Panel
        key={tab}
        tab={tab}
        cycle={cycle}
        setCycle={(from) => setParams({ view: tab, cycle: from })}
      />
    </>
  );
}
