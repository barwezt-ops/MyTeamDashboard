// The settings the owner controls in the app. Every threshold says whether it
// is set.
import {
  createContext,
  useContext,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import type { V2Settings } from "../../../server/src/v2/settings";
import type { BoardView } from "../../../server/src/v2/board";
import {
  defaultEmailSubject,
  defaultTemplate,
  globalFields,
  rowFields,
} from "../../../server/src/v2/template";
import { noLine } from "../../../server/src/v2/queues";
import {
  defaultMprTemplate,
  mprFields,
} from "../../../server/src/v2/documents";
import { api } from "../api";
import { ErrorNotice, Loading, Section } from "../components/ui";
import { useView } from "../v2/context";
import { useSave } from "../v2/dialogs";
import { Corrections } from "../v2/corrections";

// Apply accepted settings before the success toast, so a later refresh cannot reset the next edit.
const SettingsSaved = createContext<(settings: V2Settings) => void>(() => {});

const show = (value: number | null) => (value === null ? "" : String(value));
/** A stored share as a percentage, without the binary rounding tail. */
const percent = (share: number) => Number((share * 100).toFixed(6));
const read = (value: string) => (value.trim() === "" ? null : Number(value));

function SaveForm({
  title,
  id,
  intro,
  validation,
  values,
  done,
  children,
}: {
  title: string;
  id: string;
  intro?: string;
  validation?: string;
  values: () => Partial<V2Settings>;
  done: string;
  children: ReactNode;
}) {
  const { save, busy, error } = useSave();
  const saved = useContext(SettingsSaved);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (validation) return;
    void save(async () => {
      const next = await api<V2Settings>("/v2/settings", "PATCH", values());
      saved(next);
    }, done);
  }
  return (
    <div id={id}>
      <Section title={title}>
        <form className="record-form panel-body" onSubmit={submit}>
          {intro && <p className="quiet">{intro}</p>}
          {children}
          {validation && (
            <div id={id + "-error"}>
              <ErrorNotice>{validation}</ErrorNotice>
            </div>
          )}
          {error && <ErrorNotice>{error}</ErrorNotice>}
          <div className="button-row">
            <button
              className="primary small"
              disabled={busy || !!validation}
              aria-label={`Save ${title.toLowerCase()}`}
            >
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      </Section>
    </div>
  );
}

const SetTag = ({ set }: { set: boolean }) => (
  <span className={set ? "tag good" : "tag"}>
    {set ? "set by owner" : "not set"}
  </span>
);

const thresholds = [
  [
    "latenessIncidents",
    "Lateness incidents in a cycle",
    "Urgent at or above",
    1,
  ],
  [
    "ignoreMissingUnder",
    "Ignore missing time under __ minutes",
    "Review list only; totals stay the same",
    0,
  ],
  ["missingMinutes", "Missing minutes in a cycle", "Urgent at or above", 1],
  ["missingDays", "Days with missing time", "Urgent at or above", 1],
  ["missingWindowDays", "…within the last days", "Window ending yesterday", 1],
  ["breakConsecutive", "Exceeded breaks in a row", "Urgent at or above", 1],
  ["absentDays", "NCNS/AWOL days in a cycle", "Urgent at or above", 1],
  [
    "wrongShiftMinutes",
    "Wrong shift: minutes early at both ends",
    "Login and logout both this early suggests WFM has the wrong shift",
    1,
  ],
  [
    "shiftLengthHours",
    "Shift length in hours",
    "Used only when the schedule gives no end time",
    1,
  ],
  ["qaBelow", "QA cycle average (%)", "Urgent below", 0],
  ["noQaDays", "Days without a QA evaluation", "Urgent at or above", 1],
] as const;

function Thresholds({ settings }: { settings: V2Settings }) {
  const [draft, setDraft] = useState(() =>
    Object.fromEntries(thresholds.map(([key]) => [key, show(settings[key])])),
  );
  const [target, setTarget] = useState(String(settings.coachingTarget));
  return (
    <SaveForm
      title="Flags and thresholds"
      id="thresholds"
      intro="Leave a field empty to keep it off. Only a threshold you set can make something urgent."
      done="Thresholds saved."
      values={() => ({
        ...Object.fromEntries(
          thresholds.map(([key]) => [key, read(draft[key])]),
        ),
        coachingTarget: Number(target),
      })}
    >
      <div className="setting-list">
        {thresholds.map(([key, label, help, min]) => (
          <div className="setting" key={key}>
            <label htmlFor={"threshold-" + key}>
              {label}
              <small>{help}</small>
            </label>
            <input
              id={"threshold-" + key}
              type="number"
              min={min}
              max={key === "qaBelow" ? 100 : undefined}
              step={key === "qaBelow" ? "any" : 1}
              value={draft[key]}
              placeholder="Off"
              onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
            />
            <SetTag set={settings[key] !== null} />
          </div>
        ))}
        <div className="setting">
          <label htmlFor="coaching-target">
            Coachings per agent per cycle
            <small>Your KPI. Pace follows from it.</small>
          </label>
          <input
            id="coaching-target"
            type="number"
            min={1}
            max={31}
            required
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          />
          <SetTag set />
        </div>
      </div>
    </SaveForm>
  );
}

const hours = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
const hourLabel = (hour: number) => String(hour).padStart(2, "0") + ":00";

function Cycle({
  settings,
  configHours,
}: {
  settings: V2Settings;
  configHours: { startHour: number; endHour: number } | null;
}) {
  const [start, setStart] = useState(String(settings.cycleStartDay));
  const own = settings.attendanceHours;
  const [custom, setCustom] = useState(!!own);
  const [from, setFrom] = useState(own?.start ?? configHours?.startHour ?? 0);
  const [to, setTo] = useState(own?.end ?? configHours?.endHour ?? 24);
  return (
    <SaveForm
      title="Cycle and attendance reads"
      id="cycle"
      done="Cycle settings saved."
      values={() => ({
        cycleStartDay: Number(start),
        attendanceHours: custom ? { start: from, end: to } : null,
      })}
    >
      <label>
        Cycle start day of the month
        <input
          type="number"
          min={1}
          max={28}
          required
          value={start}
          onChange={(e) => setStart(e.target.value)}
        />
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={custom}
          onChange={(e) => setCustom(e.target.checked)}
        />
        Choose attendance read hours here
      </label>
      {custom ? (
        <div className="form-pair">
          <label>
            Read from
            <select value={from} onChange={(e) => setFrom(+e.target.value)}>
              {hours(0, 23).map((hour) => (
                <option key={hour} value={hour}>
                  {hourLabel(hour)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Until
            <select value={to} onChange={(e) => setTo(+e.target.value)}>
              {hours(0, 24).map((hour) => (
                <option key={hour} value={hour}>
                  {hourLabel(hour)}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : (
        <p className="quiet">
          {configHours
            ? `From the config file: ${hourLabel(configHours.startHour)} to ${hourLabel(configHours.endHour)}, Cairo time.`
            : "Hourly reads apply to the attendance paste workbook, which is not configured."}
        </p>
      )}
    </SaveForm>
  );
}

function Staffing({
  settings,
  lines,
}: {
  settings: V2Settings;
  lines: string[];
}) {
  const names = [
    ...new Set([...lines, ...Object.keys(settings.staffing)]),
  ].sort();
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      Object.entries(settings.staffing).map(([line, n]) => [line, String(n)]),
    ),
  );
  return (
    <SaveForm
      title="Staffing baselines"
      id="staffing"
      intro="The number of people each line needs per day. Gaps are shown only where you set one."
      done="Staffing baselines saved."
      values={() => ({
        staffing: Object.fromEntries(
          names.flatMap((line) => {
            const value = read(draft[line] ?? "");
            return value === null ? [] : [[line, value]];
          }),
        ),
      })}
    >
      {names.length ? (
        <div className="setting-list">
          {names.map((line, i) => (
            <div className="setting" key={line}>
              <label htmlFor={"staffing-" + i}>{line}</label>
              <input
                id={"staffing-" + i}
                type="number"
                min={0}
                step={1}
                placeholder="Off"
                value={draft[line] ?? ""}
                onChange={(e) => setDraft({ ...draft, [line]: e.target.value })}
              />
              <SetTag set={settings.staffing[line] !== undefined} />
            </div>
          ))}
        </div>
      ) : (
        <p className="quiet">
          Lines appear here once the line and queue tab has been read.
        </p>
      )}
    </SaveForm>
  );
}

function ReportTemplate({ settings }: { settings: V2Settings }) {
  const [text, setText] = useState(settings.reportTemplate);
  return (
    <SaveForm
      title="Report layout"
      id="report-template"
      intro="Paste your end-of-day layout once, then replace sample values with placeholders. Leave empty to use the default. Agent names are never included: name placeholders read Agent."
      done="Report layout saved."
      values={() => ({ reportTemplate: text })}
    >
      <label>
        Layout
        <textarea
          aria-label="Report layout"
          className="document-text template-text"
          maxLength={20000}
          value={text}
          placeholder={defaultTemplate}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <details className="placeholders">
        <summary>Placeholders</summary>
        <p>
          A line with a <code>{"{row.…}"}</code> placeholder repeats for every
          agent. A line with <code>{"{exception.…}"}</code> repeats only for
          agents with an exception.
        </p>
        <p className="mono">
          {globalFields.map((field) => `{${field}}`).join(" ")}
        </p>
        <p className="mono">
          {rowFields.map((field) => `{row.${field}}`).join(" ")}
        </p>
      </details>
      <div className="button-row">
        <button
          type="button"
          className="secondary small"
          onClick={() => setText(defaultTemplate)}
        >
          Start from the default
        </button>
        <SetTag set={!!settings.reportTemplate.trim()} />
      </div>
    </SaveForm>
  );
}

function EmailLayout({ settings }: { settings: V2Settings }) {
  const [account, setAccount] = useState(settings.reportAccount);
  const [subject, setSubject] = useState(settings.emailSubject);
  return (
    <SaveForm
      title="Attendance email"
      id="email-layout"
      intro="The subject above the attendance table on Reports. {account} and {D Month YYYY} are filled in."
      done="Attendance email saved."
      values={() => ({ reportAccount: account, emailSubject: subject })}
    >
      <label>
        Account
        <input
          maxLength={200}
          value={account}
          onChange={(e) => setAccount(e.target.value)}
        />
      </label>
      <label>
        Subject layout
        <input
          maxLength={300}
          value={subject}
          placeholder={defaultEmailSubject}
          onChange={(e) => setSubject(e.target.value)}
        />
      </label>
      <div className="button-row">
        <SetTag set={!!settings.reportAccount} />
      </div>
    </SaveForm>
  );
}

function MprLayout({ settings }: { settings: V2Settings }) {
  const [text, setText] = useState(settings.mprTemplate);
  return (
    <SaveForm
      title="MPR layout"
      id="mpr-layout"
      intro="The MPR preparation text. Leave empty to use the default."
      done="MPR layout saved."
      values={() => ({ mprTemplate: text })}
    >
      <label>
        Layout
        <textarea
          aria-label="MPR layout"
          className="document-text template-text"
          maxLength={20000}
          value={text}
          placeholder={defaultMprTemplate}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <details className="placeholders">
        <summary>MPR placeholders</summary>
        <p className="mono">
          {mprFields.map((field) => `{${field}}`).join(" ")}
        </p>
        <p>{"{notes}"} stays empty unless you tick “Include private notes”.</p>
      </details>
      <div className="button-row">
        <button
          type="button"
          className="secondary small"
          onClick={() => setText(defaultMprTemplate)}
        >
          Start from the default
        </button>
        <SetTag set={!!settings.mprTemplate.trim()} />
      </div>
    </SaveForm>
  );
}

function ExcludedStatuses({ settings }: { settings: V2Settings }) {
  const [text, setText] = useState(settings.excludedFinalStatuses.join("\n"));
  return (
    <SaveForm
      title="Excluded final statuses"
      id="excluded-final-statuses"
      intro="One final status per line. These incidents remain visible but do not count or raise flags."
      done="Excluded statuses saved."
      values={() => ({
        excludedFinalStatuses: text
          .split("\n")
          .map((value) => value.trim())
          .filter(Boolean),
      })}
    >
      <label>
        Final statuses not counted
        <textarea
          rows={4}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
    </SaveForm>
  );
}

function DepartmentNames({ settings }: { settings: V2Settings }) {
  const [text, setText] = useState(
    Object.entries(settings.departmentNames)
      .map(([key, name]) => key + "=" + name)
      .join("\n"),
  );
  const invalid = text
    .split("\n")
    .some((line) => line.trim() && !line.includes("="));
  return (
    <SaveForm
      title="Department names"
      id="departments"
      validation={invalid ? "Use CODE=Full name on each line" : undefined}
      intro="One code=full name per line. Used for tooltips only; labels always come from TEAM Account 2."
      done="Department names saved."
      values={() => ({
        departmentNames: Object.fromEntries(
          text
            .split("\n")
            .filter((line) => line.trim())
            .map((line) => {
              const at = line.indexOf("=");
              return at < 0
                ? [line.trim(), ""]
                : [line.slice(0, at).trim(), line.slice(at + 1).trim()];
            }),
        ),
      })}
    >
      <label>
        Abbreviation legend
        <textarea
          rows={6}
          aria-invalid={invalid}
          aria-describedby={invalid ? "departments-error" : undefined}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
    </SaveForm>
  );
}

function CoachingSettings({ settings }: { settings: V2Settings }) {
  const [lists, setLists] = useState(() =>
    Object.fromEntries(
      Object.entries(settings.coachingLists).map(([key, values]) => [
        key,
        values.join("\n"),
      ]),
    ),
  );
  const [days, setDays] = useState(settings.followUpDays);
  return (
    <SaveForm
      title="Coaching lists"
      id="coaching-lists"
      done="Coaching lists saved."
      values={() => ({
        coachingLists: Object.fromEntries(
          Object.entries(lists).map(([key, value]) => [
            key,
            value
              .split("\n")
              .map((v) => v.trim())
              .filter(Boolean),
          ]),
        ) as V2Settings["coachingLists"],
        followUpDays: days,
      })}
    >
      {Object.entries(lists).map(([key, value]) => (
        <label key={key}>
          {
            (
              {
                objective: "Objective",
                couldBeBetter: "What could be better",
                wentWell: "What went well",
                actionItems: "Action items",
                support: "Support needed",
                expectations: "Expectations",
              } as Record<string, string>
            )[key]
          }
          <textarea
            value={value}
            onChange={(e) =>
              setLists((old) => ({ ...old, [key]: e.target.value }))
            }
          />
          <small className="quiet">
            One item per line. No patient details.
          </small>
        </label>
      ))}
      <label>
        Follow-up days
        <input
          type="number"
          min={0}
          max={365}
          step={1}
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
        />
      </label>
    </SaveForm>
  );
}

function CallSettings({ settings }: { settings: V2Settings }) {
  const [draft, setDraft] = useState({
    ...settings.callTargets,
    missGreenMax:
      settings.callTargets.missGreenMax === null
        ? null
        : percent(settings.callTargets.missGreenMax),
    missRedMin:
      settings.callTargets.missRedMin === null
        ? null
        : percent(settings.callTargets.missRedMin),
  });
  const [days, setDays] = useState(settings.callMinDays),
    [calls, setCalls] = useState(settings.callMinCalls),
    [allowance, setAllowance] = useState(settings.breakAllowanceMin);
  const invalid = [
    [draft.ahtGreenMax, draft.ahtRedMin],
    [draft.missGreenMax, draft.missRedMin],
  ].some(
    ([green, red]) =>
      (green === null) !== (red === null) ||
      (green !== null && red !== null && green > red),
  );
  return (
    <SaveForm
      title="Call targets"
      id="call-targets"
      intro="Leave targets empty to keep verdicts off. Missed-call targets use percentages."
      validation={
        invalid
          ? "Set both green and red targets for each metric, with green no higher than red."
          : undefined
      }
      done="Call targets saved."
      values={() => ({
        callTargets: {
          ...draft,
          missGreenMax:
            draft.missGreenMax === null ? null : draft.missGreenMax / 100,
          missRedMin: draft.missRedMin === null ? null : draft.missRedMin / 100,
        },
        callMinDays: days,
        callMinCalls: calls,
        breakAllowanceMin: allowance,
      })}
    >
      <button
        type="button"
        className="secondary small"
        onClick={() =>
          setDraft({
            ahtGreenMax: 250,
            ahtRedMin: 300,
            missGreenMax: 3.5,
            missRedMin: 5,
          })
        }
      >
        Use the Agent Report's targets
      </button>
      <div className="setting-list">
        {(
          [
            ["ahtGreenMax", "AHT on track at or below (sec)"],
            ["ahtRedMin", "AHT needs coaching at or above (sec)"],
            ["missGreenMax", "Missed calls on track at or below (%)"],
            ["missRedMin", "Missed calls need coaching at or above (%)"],
          ] as const
        ).map(([key, label]) => (
          <div className="setting" key={key}>
            <label htmlFor={"calls-" + key}>{label}</label>
            <input
              id={"calls-" + key}
              type="number"
              min={0}
              max={key.startsWith("miss") ? 100 : undefined}
              step="any"
              value={show(draft[key])}
              onChange={(e) =>
                setDraft({ ...draft, [key]: read(e.target.value) })
              }
            />
            <SetTag set={draft[key] !== null} />
          </div>
        ))}
      </div>
      <label>
        Minimum phone days
        <input
          type="number"
          min={1}
          required
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
        />
      </label>
      <label>
        Minimum answered calls
        <input
          type="number"
          min={1}
          required
          value={calls}
          onChange={(e) => setCalls(Number(e.target.value))}
        />
      </label>
      <label>
        Break allowance (min)
        <input
          type="number"
          min={0}
          step="any"
          value={show(allowance)}
          onChange={(e) => setAllowance(read(e.target.value))}
        />
      </label>
    </SaveForm>
  );
}

export type SettingsTab =
  "sources" | "rules" | "attendance" | "coaching" | "reports" | "data";

export function OwnerSettings({
  tab,
  configHours,
}: {
  tab: SettingsTab;
  configHours: { startHour: number; endHour: number } | null;
}) {
  const settings = useView<V2Settings>("/v2/settings");
  const queues = useView<BoardView>("/v2/queues");
  const error = settings.error || queues.error;
  if (error && (!settings.data || !queues.data))
    return (
      <ErrorNotice
        retry={() => {
          settings.reload();
          queues.reload();
        }}
      >
        {error}
      </ErrorNotice>
    );
  if (!settings.data || !queues.data) return <Loading />;
  const saved = settings.data;
  // Each form resets only when its own saved values change, so saving one
  // keeps what is being typed in the others.
  const key = (...fields: (keyof V2Settings)[]) =>
    JSON.stringify(fields.map((field) => [field, saved[field]]));
  return (
    <SettingsSaved.Provider value={(next) => settings.update(() => next)}>
      {/* Hidden rather than removed, so changing tab keeps unsaved typing. */}
      <div className="owner-settings" hidden={tab !== "rules"}>
        <Thresholds
          key={key(...thresholds.map(([field]) => field), "coachingTarget")}
          settings={saved}
        />
        <CallSettings
          key={key(
            "callTargets",
            "callMinDays",
            "callMinCalls",
            "breakAllowanceMin",
          )}
          settings={saved}
        />
        <Cycle
          key={key("cycleStartDay", "attendanceHours")}
          settings={saved}
          configHours={configHours}
        />
        <Staffing
          key={key("staffing")}
          settings={saved}
          lines={queues.data.board
            .map((queue) => queue.line)
            .filter((line) => line !== noLine)}
        />
      </div>
      <div className="owner-settings" hidden={tab !== "attendance"}>
        <ExcludedStatuses key={key("excludedFinalStatuses")} settings={saved} />
        <DepartmentNames key={key("departmentNames")} settings={saved} />
        <Corrections />
      </div>
      <div className="owner-settings" hidden={tab !== "coaching"}>
        <CoachingSettings
          key={key("coachingLists", "followUpDays")}
          settings={saved}
        />
      </div>
      <div className="owner-settings" hidden={tab !== "reports"}>
        <ReportTemplate key={key("reportTemplate")} settings={saved} />
        <EmailLayout
          key={key("reportAccount", "emailSubject")}
          settings={saved}
        />
        <MprLayout key={key("mprTemplate")} settings={saved} />
      </div>
    </SettingsSaved.Provider>
  );
}
