// The one "⋯" menu used on every flag, review item, exception row and day.
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { plusDays } from "../../../server/src/parse/normalize";
import { shortDate } from "../../../server/src/v2/templates";
import { api, message, useApi } from "../api";
import { Modal } from "../components/design";
import { ErrorNotice } from "../components/ui";
import { useShared } from "./context";
import { DayEditor } from "./DayEditor";
import { LeaveDialog, PauseDialog } from "./People";
import { SendToWfm } from "./SendToWfm";

export type Part = "late" | "missing" | "break" | "absence";
export const partNames: Record<Part, string> = {
  late: "Late",
  missing: "Missing time",
  break: "Break",
  absence: "Absence",
};
export type ActionTarget = {
  type: "flag" | "discrepancy" | "day";
  id?: string;
  token?: string;
  code: string;
  name: string;
  what: string;
  dates: string[];
  /** Parts "Not an issue" removes. Empty when it does not apply. */
  parts: Part[];
  /** A cleared day whose source values changed. */
  changed?: boolean;
  /** The team schedule list can only be hidden. */
  hideOnly?: boolean;
  /** Leaver questions have their own buttons instead of this menu. */
  answered?: boolean;
};

export const flagTarget = (
  flag: {
    id: string;
    token: string;
    code: string;
    kind: string;
    reason: string;
    dates?: string[];
    parts?: Part[];
  },
  name: string,
): ActionTarget => ({
  type: "flag",
  id: flag.id,
  token: flag.token,
  code: flag.code,
  name,
  what: flag.reason,
  dates: flag.dates ?? [],
  parts: flag.parts ?? [],
  changed: flag.kind.startsWith("changed-"),
  hideOnly: flag.kind === "status-map",
  answered: flag.kind.startsWith("leaver"),
});

/** Saves one action and offers Undo for ten seconds. */
export function useAct() {
  const { notify, changed } = useShared();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(path: string, body: object, done: string) {
    setBusy(true);
    setError("");
    try {
      const result = await api<{ batch?: string }>(path, "POST", body);
      notify(done, result.batch);
      changed();
      return true;
    } catch (error) {
      setError(message(error));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { run, busy, error };
}

export const targetBody = (target: ActionTarget, dates = target.dates) => ({
  type: target.type,
  code: target.code,
  ...(target.id ? { id: target.id } : {}),
  ...(target.token ? { token: target.token } : {}),
  dates,
});

export function RemindChoices({
  today,
  busy,
  choose,
}: {
  today: string;
  busy: boolean;
  choose: (until: string) => void;
}) {
  const [date, setDate] = useState("");
  return (
    <div className="action-chips" role="group" aria-label="Remind me">
      {(
        [
          ["Tomorrow", 1],
          ["In 3 days", 3],
          ["Next week", 7],
        ] as const
      ).map(([label, days]) => (
        <button
          key={label}
          type="button"
          className="secondary small"
          disabled={busy}
          onClick={() => choose(plusDays(today, days))}
        >
          {label}
        </button>
      ))}
      <label>
        On a date
        <input
          type="date"
          min={plusDays(today, 1)}
          value={date}
          onChange={(event) => setDate(event.target.value)}
        />
      </label>
      <button
        type="button"
        className="secondary small"
        disabled={busy || !date}
        onClick={() => choose(date)}
      >
        Set
      </button>
    </div>
  );
}

export function ReasonChips({
  busy,
  choose,
}: {
  busy: boolean;
  choose: (reason: string) => void;
}) {
  const reasons = useApi<string[]>("/v2/reasons");
  return (
    <div className="action-chips" role="group" aria-label="Reason">
      {(reasons.data ?? []).map((reason) => (
        <button
          key={reason}
          type="button"
          className="secondary small"
          disabled={busy}
          onClick={() => choose(reason)}
        >
          {reason}
        </button>
      ))}
      {reasons.error && (
        <ErrorNotice retry={reasons.reload}>{reasons.error}</ErrorNotice>
      )}
    </div>
  );
}

function Actions({
  target,
  today,
  close,
  edit,
}: {
  target: ActionTarget;
  today: string;
  close: () => void;
  edit: () => void;
}) {
  const [step, setStep] = useState<"" | "clear" | "hide" | "remind">("");
  const [person, setPerson] = useState<"" | "leave" | "pause" | "wfm">("");
  const [dates, setDates] = useState(target.dates);
  const [parts, setParts] = useState<Part[]>(target.parts);
  const [note, setNote] = useState("");
  const navigate = useNavigate();
  const { run, busy, error } = useAct();
  async function send(
    action: string,
    done: string,
    extra: Record<string, unknown> = {},
  ) {
    if (
      await run(
        "/v2/actions",
        {
          action,
          targets: [
            targetBody(target, action === "clear" ? dates : target.dates),
          ],
          ...extra,
        },
        done,
      )
    )
      close();
  }
  const canClear =
    !target.hideOnly &&
    (target.type === "discrepancy" || !!target.parts.length) &&
    (target.type !== "flag" || !!target.dates.length);
  const toggle = <T,>(list: T[], value: T) =>
    list.includes(value)
      ? list.filter((item) => item !== value)
      : [...list, value];
  if (person === "leave")
    return <LeaveDialog code={target.code} name={target.name} close={close} />;
  if (person === "wfm")
    return (
      <SendToWfm
        code={target.code}
        name={target.name}
        dates={target.dates}
        today={today}
        close={close}
      />
    );
  if (person === "pause")
    return (
      <PauseDialog
        code={target.code}
        name={target.name}
        today={today}
        close={close}
      />
    );
  return (
    <Modal title="Actions" close={close}>
      <div className="record-form">
        <p>
          <strong>{target.name}</strong> · {target.what}
        </p>
        {error && <ErrorNotice>{error}</ErrorNotice>}
        {target.changed ? (
          <div className="button-row">
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void send("keep", "Kept as not an issue.")}
            >
              Keep
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void send("reopen", "Reopened.")}
            >
              Reopen
            </button>
          </div>
        ) : (
          <>
            <div className="action-list">
              {canClear && (
                <button
                  type="button"
                  className="secondary"
                  aria-expanded={step === "clear"}
                  onClick={() => setStep("clear")}
                >
                  Not an issue
                </button>
              )}
              {target.type !== "day" && (
                <>
                  <button
                    type="button"
                    className="secondary"
                    aria-expanded={step === "hide"}
                    onClick={() => setStep("hide")}
                  >
                    Hide this
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    aria-expanded={step === "remind"}
                    onClick={() => setStep("remind")}
                  >
                    Remind me later
                  </button>
                </>
              )}
              {!target.hideOnly && (
                <button type="button" className="secondary" onClick={edit}>
                  Correct the day
                </button>
              )}
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  close();
                  navigate(
                    `/coaching?view=prep&agent=${encodeURIComponent(target.code)}`,
                  );
                }}
              >
                Coach
              </button>
              {!target.hideOnly && (
                <>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setPerson("wfm")}
                  >
                    Send to WFM
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setPerson("leave")}
                  >
                    Mark as left
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setPerson("pause")}
                  >
                    Pause
                  </button>
                </>
              )}
            </div>
            {step === "clear" && (
              <>
                {target.dates.length > 1 && (
                  <fieldset className="action-checks">
                    <legend>Days</legend>
                    {target.dates.map((date) => (
                      <label key={date} className="check">
                        <input
                          type="checkbox"
                          checked={dates.includes(date)}
                          onChange={() => setDates(toggle(dates, date))}
                        />
                        {shortDate(date)}
                      </label>
                    ))}
                  </fieldset>
                )}
                {target.parts.length > 1 && (
                  <fieldset className="action-checks">
                    <legend>What is not an issue</legend>
                    {target.parts.map((part) => (
                      <label key={part} className="check">
                        <input
                          type="checkbox"
                          checked={parts.includes(part)}
                          onChange={() => setParts(toggle(parts, part))}
                        />
                        {partNames[part]}
                      </label>
                    ))}
                  </fieldset>
                )}
                <label>
                  Note (optional)
                  <input
                    value={note}
                    maxLength={10000}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </label>
                <p className="quiet">Pick a reason to save.</p>
                <ReasonChips
                  busy={
                    busy ||
                    (!!target.dates.length && !dates.length) ||
                    (!!target.parts.length && !parts.length)
                  }
                  choose={(reason) =>
                    void send("clear", "Marked as not an issue.", {
                      reason,
                      ...(parts.length ? { parts } : {}),
                      ...(note ? { note } : {}),
                    })
                  }
                />
              </>
            )}
            {step === "hide" && (
              <>
                <p className="quiet">
                  Counts stay the same. It returns only if a new day is added.
                </p>
                <ReasonChips
                  busy={busy}
                  choose={(reason) => void send("hide", "Hidden.", { reason })}
                />
              </>
            )}
            {step === "remind" && (
              <RemindChoices
                today={today}
                busy={busy}
                choose={(until) =>
                  void send("remind", "Reminder set.", { until })
                }
              />
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

export function ActionMenu({
  target,
  today,
}: {
  target: ActionTarget;
  today: string;
}) {
  const [open, setOpen] = useState<"" | "menu" | "edit">("");
  if (target.answered) return null;
  return (
    <span onClick={(event) => event.stopPropagation()}>
      <button
        type="button"
        className="action-more"
        aria-label={`More actions for ${target.name}: ${target.what}`}
        onClick={() => setOpen("menu")}
      >
        ⋯
      </button>
      {open === "menu" && (
        <Actions
          target={target}
          today={today}
          close={() => setOpen("")}
          edit={() => setOpen("edit")}
        />
      )}
      {open === "edit" && (
        <DayEditor
          codes={[target.code]}
          from={target.dates[0] ?? today}
          to={target.dates[0] ?? today}
          close={() => setOpen("")}
        />
      )}
    </span>
  );
}
