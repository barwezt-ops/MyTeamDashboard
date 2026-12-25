import { phoneRange } from "../../../server/src/v2/calls";
import { useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { ExternalLink, RefreshCw } from "lucide-react";
import {
  mtdMismatchWarning,
  mtdNotPasted,
  type Job,
  type SyncRun,
  type SyncStatus,
} from "../../../server/src/api/dto";
import { mtdMismatch, fullDate } from "../../../server/src/v2/templates";
import { api, message } from "../api";
import { AttendancePreview } from "./AttendancePreview";
import { Backups } from "./Backups";
import { CheckSheetLink } from "./CheckSheetLink";
import {
  DataTable,
  Empty,
  ErrorNotice,
  Loading,
  Section,
} from "../components/ui";
import { SegmentedControl } from "../components/design";
import { useHead } from "../v2/context";
import { OwnerSettings, type SettingsTab } from "./OwnerSettings";
import { AttendanceExclusions, Departures } from "../v2/AttendanceReview";
import { StatusMap } from "./StatusMap";
import { ActivityLog, ReasonSettings } from "../v2/Review";
import { ChecklistSettings } from "../v2/People";
import { FollowupSettings } from "../v2/WfmFollowup";
import { ComfortSettings } from "../v2/Comfort";
import { KpiSettings } from "../v2/KpiSettings";
import { RosterHold } from "../v2/RosterHold";

function result(run: SyncRun | null | undefined) {
  if (run?.ok === true)
    return <span className="sync-badge good">Succeeded</span>;
  if (run?.ok === false) return <span className="sync-badge bad">Failed</span>;
  return (
    <span className="sync-badge waiting">{run ? "Running" : "No runs"}</span>
  );
}
/** The mismatch warning carries codes; the notice above names the agents. */
const warningText = (warning: string) =>
  warning.startsWith("INFO:QUEUE_AGENTS_MISSING:")
    ? warning.slice("INFO:QUEUE_AGENTS_MISSING:".length) +
      " agents not in the queue tab — department still shown from TEAM"
    : warning.startsWith(mtdMismatchWarning)
      ? mtdMismatch(warning.slice(mtdMismatchWarning.length).split(",").length)
      : warning;
const jobNames: Record<string, string> = {
  callStats: "Phone data",
  qa: "QA",
  breakViolations: "Breaks & roaming",
  lineQueue: "Lines & queues",
  rules: "Review checks",
};
const jobName = (job: string) =>
  jobNames[job] ?? job[0].toUpperCase() + job.slice(1);
type ReadConfig = {
  sources?: {
    attendance?: { paste?: { startHour: number; endHour: number } };
  };
};

const tabs: [SettingsTab, string][] = [
  ["sources", "Sources & sync"],
  ["rules", "Rules & targets"],
  ["attendance", "Attendance"],
  ["coaching", "Coaching & people"],
  ["reports", "Reports"],
  ["data", "Backups & activity"],
];
/** Where each linked form lives, so older links still open the right tab. */
const homes: Record<string, SettingsTab> = {
  "#thresholds": "rules",
  "#coaching-target": "rules",
  "#call-targets": "rules",
  "#cycle": "rules",
  "#staffing": "rules",
  "#kpi-rules": "rules",
  "#excluded-final-statuses": "attendance",
  "#departments": "attendance",
  "#status-labels": "attendance",
  "#coaching-lists": "coaching",
  "#report-template": "reports",
  "#email-layout": "reports",
  "#mpr-layout": "reports",
  "#activity": "data",
};

export function Settings({
  status,
  logout,
  dark,
  toggle,
}: {
  status: { data?: SyncStatus; error?: string; reload: () => void };
  logout: () => void;
  dark: boolean;
  toggle: () => void;
}) {
  const [request, setRequest] = useState<Job | null>(null);
  const [error, setError] = useState("");
  const { hash } = useLocation();
  const [params] = useSearchParams();
  const asked = params.get("tab");
  const tab: SettingsTab =
    tabs.find(([key]) => key === asked)?.[0] ?? homes[hash] ?? "sources";
  const loaded = !!status.data;
  useEffect(() => {
    if (!loaded || !hash) return;
    // The forms above the target load first, so wait for them.
    const timer = window.setTimeout(
      () => document.querySelector(hash)?.scrollIntoView(),
      400,
    );
    return () => window.clearTimeout(timer);
  }, [hash, loaded]);
  useHead("Settings");
  if (status.error)
    return <ErrorNotice retry={status.reload}>{status.error}</ErrorNotice>;
  if (!status.data) return <Loading />;
  const data = status.data;
  const qaEnabled = data.sources.some(
    (source) => source.job === "qa" && source.enabled,
  );
  const jobs: Job[] = [
    "roster",
    "daily",
    ...(data.attendancePaste ? (["attendance"] as const) : []),
    ...(qaEnabled ? (["qa"] as const) : []),
    ...(data.sources.some(
      (source) => source.job === "breakViolations" && source.enabled,
    )
      ? (["breakViolations"] as const)
      : []),
    ...(data.sources.some((s) => s.job === "callStats" && s.enabled)
      ? ["callStats" as const]
      : []),
    "all",
  ];
  const time = (stamp: string | null) =>
    stamp
      ? new Intl.DateTimeFormat("en-GB", {
          timeZone: data.timezone,
          dateStyle: "medium",
          timeStyle: "short",
        }).format(new Date(stamp))
      : "—";
  async function run(job: Job) {
    setRequest(job);
    setError("");
    try {
      await api("/sync?job=" + job, "POST");
      status.reload();
    } catch (error) {
      setError(message(error));
    } finally {
      setRequest(null);
    }
  }
  return (
    <>
      <div className="toolbar">
        <nav className="tabs" aria-label="Settings sections">
          {tabs.map(([key, label]) => (
            <Link
              key={key}
              to={"?tab=" + key}
              aria-current={tab === key ? "page" : undefined}
            >
              {label}
            </Link>
          ))}
        </nav>
        <span className="toolbar-end">
          <SegmentedControl
            label="Theme"
            value={dark ? "Dark" : "Light"}
            options={["Light", "Dark"]}
            onChange={(theme) => {
              if ((theme === "Dark") !== dark) toggle();
            }}
          />
          <button className="secondary small" onClick={logout}>
            Sign out
          </button>
        </span>
      </div>
      <div className="stack" id="sources" hidden={tab !== "sources"}>
        <RosterHold />
        {!!data.mtdMismatch?.length && (
          <div className="mismatch" role="status">
            <strong>{mtdMismatch(data.mtdMismatch.length)}</strong>
            <ul>
              {data.mtdMismatch.map((agent) => (
                <li key={agent.code}>
                  <Link to={"/agent/" + encodeURIComponent(agent.code)}>
                    {agent.name} ({agent.code})
                  </Link>
                </li>
              ))}
            </ul>
            <small>
              Compared on the last attendance sync. Nothing was changed.
            </small>
          </div>
        )}
        {data.mtdMissing && (
          <p className="notice" role="status">
            {data.mtdMessage ?? mtdNotPasted}
          </p>
        )}
        {!!data.pasteWarnings?.length && (
          <Section title="Attendance cell warnings">
            <DataTable label="Attendance cell warnings">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Date</th>
                  <th>Tab / column</th>
                  <th>Error</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {data.pasteWarnings.map((warning, i) => (
                  <tr key={i}>
                    <td>{warning.code ?? "Unreadable code"}</td>
                    <td>
                      {warning.date
                        ? fullDate(warning.date)
                        : "Unreadable / no date"}
                    </td>
                    <td>
                      {warning.tab} · {warning.column}
                    </td>
                    <td>{warning.error}</td>
                    <td>
                      {warning.rejected ? "Row refused" : "Cell left blank"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </Section>
        )}
        <Section
          title="Sync now"
          action={<span className="muted">Cairo time</span>}
        >
          <div className="button-row panel-body">
            {jobs.map((job) => (
              <button
                className={job === "all" ? "primary" : "secondary"}
                key={job}
                disabled={!!request || !!data.running}
                onClick={() => void run(job)}
              >
                <RefreshCw
                  size={15}
                  className={data.running === job ? "spin" : ""}
                />
                {jobName(job)}
              </button>
            ))}
          </div>
          {error && <ErrorNotice>{error}</ErrorNotice>}
        </Section>
        <div className="source-cards">
          {data.sources.map((source) => {
            const status = data.jobs[source.job];
            const latest = status?.lastRun;
            return (
              <Section
                key={source.job}
                title={source.label}
                action={
                  source.enabled ? (
                    source.job === "attendance" &&
                    data.attendanceStale &&
                    latest?.ok !== false ? (
                      <span className="sync-badge bad">
                        Attendance paste is stale
                      </span>
                    ) : (
                      result(latest)
                    )
                  ) : (
                    <span className="group-tag">Disabled</span>
                  )
                }
              >
                <div className="panel-body source-details">
                  {source.job === "attendance" && data.pasteCheck && (
                    <p className={data.pasteCheck.ok ? "" : "warnings"}>
                      {data.pasteCheck.text}
                    </p>
                  )}
                  {source.job === "callStats" && (
                    <p>{phoneRange(data.phoneRange)}</p>
                  )}
                  {source.url ? (
                    <a href={source.url} target="_blank" rel="noreferrer">
                      Open source sheet <ExternalLink size={13} />
                    </a>
                  ) : (
                    <span className="muted">Source link not configured</span>
                  )}
                  <dl>
                    <div>
                      <dt>Last success</dt>
                      <dd>{time(status?.lastSuccessAt ?? null)}</dd>
                    </div>
                    <div>
                      <dt>Read / kept</dt>
                      <dd>
                        {latest?.rowsRead ?? "—"} / {latest?.rowsKept ?? "—"}
                      </dd>
                    </div>
                  </dl>
                  {latest?.error && <ErrorNotice>{latest.error}</ErrorNotice>}
                  {latest?.warnings
                    .filter((warning) => warning.startsWith("INFO:"))
                    .map((warning) => (
                      <p className="quiet" key={warning}>
                        {warningText(warning)}
                      </p>
                    ))}
                  {!!latest?.warnings.filter(
                    (warning) => !warning.startsWith("INFO:"),
                  ).length && (
                    <ul className="warnings">
                      {latest.warnings
                        .filter((warning) => !warning.startsWith("INFO:"))
                        .map((warning) => (
                          <li key={warning}>{warningText(warning)}</li>
                        ))}
                    </ul>
                  )}
                </div>
              </Section>
            );
          })}
        </div>
        <div className="owner-settings">
          <AttendancePreview allowUpload={data.attendanceCsvUpload} />
          <CheckSheetLink />
        </div>
        <Section title="Sync log">
          {data.runs.length ? (
            <DataTable label="Recent sync runs">
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Started</th>
                  <th>Finished</th>
                  <th>Result</th>
                  <th>Rows read</th>
                  <th>Rows kept</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {data.runs.map((run) => (
                  <tr key={run.id}>
                    <td>{jobName(run.job)}</td>
                    <td className="nowrap">{time(run.startedAt)}</td>
                    <td className="nowrap">{time(run.finishedAt)}</td>
                    <td>{result(run)}</td>
                    <td>{run.rowsRead ?? "—"}</td>
                    <td>{run.rowsKept ?? "—"}</td>
                    <td>
                      {run.error ||
                        (run.warnings.length
                          ? run.warnings.map(warningText).join(", ")
                          : "—")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          ) : (
            <Empty>No sync jobs have run yet.</Empty>
          )}
        </Section>
        <Section title="Source configuration">
          <details className="panel-body">
            <summary>View configuration</summary>
            <pre>
              {JSON.stringify(
                data.config,
                (_key, value) =>
                  _key === "thresholds" && Object.keys(value).length === 0
                    ? "none set"
                    : value,
                2,
              )}
            </pre>
          </details>
        </Section>
      </div>
      <div hidden={tab === "sources" || tab === "data"}>
        <OwnerSettings
          tab={tab}
          configHours={
            (data.config as ReadConfig).sources?.attendance?.paste ?? null
          }
        />
      </div>
      <div className="stack" hidden={tab !== "rules"}>
        <KpiSettings />
        <ComfortSettings />
      </div>
      <div className="stack" hidden={tab !== "attendance"}>
        <StatusMap />
        <AttendanceExclusions />
        <FollowupSettings />
        <ReasonSettings />
      </div>
      <div className="stack" hidden={tab !== "coaching"}>
        <ChecklistSettings />
        <Departures />
      </div>
      <div className="stack" hidden={tab !== "data"}>
        <Backups />
        <ActivityLog />
      </div>
    </>
  );
}
