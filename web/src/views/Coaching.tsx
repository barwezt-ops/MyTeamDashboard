import { MarkCoached, UndoCoaching } from "../v2/coachingOutside";
import { coachingEmail } from "../../../server/src/v2/coachingEmail";
import {
  followUpDate,
  followUpPrefill,
  topicReason,
  topicMeasure,
  removeFact,
} from "../../../server/src/v2/coachingTemplate";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { CoachingView, PrepView } from "../../../server/src/v2/coaching";
import {
  coachingTypes,
  measures,
  reasons,
} from "../../../server/src/v2/choices";
import {
  documentationTable,
  coachingExport,
} from "../../../server/src/v2/documents";
import { plural, shortDate } from "../../../server/src/v2/templates";
import { api } from "../api";
import { Avatar, ProgressRing, SegmentedControl } from "../components/design";
import { DataTable, Empty, ErrorNotice, Section } from "../components/ui";
import { useHead, useShared, useView } from "../v2/context";
import { CycleSelect } from "../v2/parts";
import { copy, downloadCsv, tableHtml, tableText } from "../v2/copy";
import { useSave } from "../v2/dialogs";
import { LoadError, Person, Skeleton, useCopy } from "../v2/parts";

type Go = (
  view: string,
  agent?: string,
  extra?: Record<string, string>,
) => void;

const tabs = [
  ["overview", "Overview"],
  ["prep", "Prep sheet"],
  ["log", "Log coaching"],
  ["followups", "Follow-ups"],
  ["history", "History"],
  ["fairness", "Fairness"],
] as const;

function Overview({ view, go }: { view: CoachingView; go: Go }) {
  const { totals } = view;
  return (
    <>
      <section className="panel coaching-overview" aria-label="Team pace">
        <div className="big-ring">
          <ProgressRing
            done={totals.done}
            total={totals.total}
            expected={totals.expected}
          />
        </div>
        <dl>
          <div>
            <dt>Days left in the cycle</dt>
            <dd>{view.daysToFinish}</dd>
          </div>
          <div>
            <dt>Still to do</dt>
            <dd>{totals.due}</dd>
          </div>
          <div>
            <dt>Behind pace</dt>
            <dd>{totals.behind}</dd>
          </div>
          {!!totals.excused && (
            <div>
              <dt>No target this cycle</dt>
              <dd>{totals.excused} excused</dd>
            </div>
          )}
        </dl>
        <p className="summary">{view.pace}</p>
      </section>
      <Section
        title="Who needs it most"
        action={
          <span className="panel-note">
            Open flags first, then fewest this cycle, then longest ago
          </span>
        }
      >
        {view.agents.length ? (
          <ul className="agent-cards">
            {view.agents.map((agent) => (
              <li key={agent.code}>
                <div className="agent-who">
                  <Person name={agent.name} code={agent.code} />
                  <small>
                    {agent.last
                      ? `Last ${shortDate(agent.last)}`
                      : "Not coached yet"}
                    {agent.flags
                      ? ` · ${plural(agent.flags, "open flag")}`
                      : ""}
                  </small>
                </div>
                <div className="agent-pace">
                  <div
                    className="coaching-bars"
                    role="img"
                    aria-label={`${agent.done} of ${totals.target} coachings`}
                  >
                    {Array.from({ length: totals.target }, (_, i) => (
                      <i key={i} className={i < agent.done ? "done" : ""} />
                    ))}
                    <span>
                      {agent.done} of {totals.target}
                    </span>
                  </div>
                  {(agent.exempt ||
                    agent.behind ||
                    agent.done >= totals.target) && (
                    <span
                      className={
                        agent.exempt
                          ? "tag"
                          : agent.done >= totals.target
                            ? "tag good"
                            : "tag warn"
                      }
                    >
                      {agent.exempt === "paused"
                        ? "Paused"
                        : agent.exempt === "excused"
                          ? "Excused"
                          : agent.exempt === "leaving"
                            ? "Leaving?"
                            : agent.done >= totals.target
                              ? "Coached"
                              : "Due"}
                    </span>
                  )}
                </div>
                <div
                  role="group"
                  aria-label="Suggested topics"
                  className="chips agent-topics"
                >
                  {agent.suggestedTopics.map((topic) => (
                    <button
                      key={topic}
                      type="button"
                      className="chip"
                      onClick={() =>
                        go("log", agent.code, {
                          topics: JSON.stringify([topic]),
                        })
                      }
                    >
                      {topic}
                    </button>
                  ))}
                </div>
                <div className="agent-actions">
                  <button
                    type="button"
                    className="secondary small"
                    aria-label={`Prep ${agent.name}`}
                    onClick={() => go("prep", agent.code)}
                  >
                    Prep
                  </button>
                  <button
                    type="button"
                    className="secondary small"
                    aria-label={`Log coaching for ${agent.name}`}
                    onClick={() => go("log", agent.code)}
                  >
                    Log
                  </button>
                  <MarkCoached
                    code={agent.code}
                    today={view.today}
                    name={agent.name}
                  />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>No active agents.</Empty>
        )}
      </Section>
    </>
  );
}

function AgentSelect({
  view,
  value,
  onChange,
  required = false,
}: {
  view: CoachingView;
  value: string;
  onChange: (code: string) => void;
  required?: boolean;
}) {
  const sorted = [...view.choices].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <label>
      <span>Agent</span>
      <select
        aria-label="Agent"
        value={value}
        required={required}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Choose an agent</option>
        {sorted.map((agent) => (
          <option key={agent.code} value={agent.code}>
            {agent.name} · {agent.code}
          </option>
        ))}
      </select>
    </label>
  );
}

function PrepSheet({ code, go }: { code: string; go: Go }) {
  const result = useView<PrepView>(
    "/v2/coaching/prep/" + encodeURIComponent(code),
  );
  const [evidence, setEvidence] = useState<string[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const prep = result.data;
  if (!prep)
    return result.error ? (
      <LoadError
        title="Prep sheet"
        error={result.error}
        retry={result.reload}
      />
    ) : (
      <Skeleton className="screen-size" label="prep sheet" />
    );
  const reason = (chosen ?? prep.suggested[0]) as (typeof reasons)[number];
  return (
    <div className="prep">
      <Section
        title={prep.name}
        action={
          <div className="button-row">
            <span className="panel-note">
              {prep.done} of {prep.target} this cycle
            </span>
            <button
              type="button"
              className="primary small"
              onClick={() =>
                go("log", prep.code, {
                  topics: JSON.stringify(prep.suggestedTopics),
                  evidence: JSON.stringify(evidence),
                })
              }
            >
              Log this coaching
            </button>
          </div>
        }
      >
        <div className="prep-facts">
          {prep.sections.map((section) => (
            <article key={section.title}>
              <h3>{section.title}</h3>
              <p>{section.summary}</p>
              {!!section.lines.length && (
                <ul>
                  {section.lines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              )}
            </article>
          ))}
        </div>
      </Section>
      {!!prep.evidence.length && (
        <Section title="Linked evidence">
          {prep.evidence.map((item) => (
            <label className="check" key={item.id}>
              <input
                type="checkbox"
                checked={evidence.includes(item.id)}
                onChange={(e) =>
                  setEvidence((old) =>
                    e.target.checked
                      ? [...old, item.id]
                      : old.filter((id) => id !== item.id),
                  )
                }
              />
              {item.label}
            </label>
          ))}
        </Section>
      )}
      <Section
        title="Questions to ask"
        action={
          <SegmentedControl
            label="Reason"
            value={reason}
            options={[...reasons]}
            onChange={setChosen}
          />
        }
      >
        <ul className="facts">
          {prep.prompts[reason].map((prompt) => (
            <li key={prompt}>{prompt}</li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

/** Recorded incidents in the cycle of the coaching date. */
function Evidence({
  code,
  date,
  selected,
  onToggle,
}: {
  code: string;
  date: string;
  selected: string[];
  onToggle: (id: string, on: boolean) => void;
}) {
  const result = useView<PrepView>(
    `/v2/coaching/prep/${encodeURIComponent(code)}?cycle=${date}`,
  );
  if (result.error)
    return <ErrorNotice retry={result.reload}>{result.error}</ErrorNotice>;
  if (!result.data) return <p className="quiet">Loading incidents…</p>;
  if (!result.data.evidence.length)
    return <p className="quiet">No incidents recorded in this cycle.</p>;
  return result.data.evidence.map((item) => (
    <label className="check" key={item.id}>
      <input
        type="checkbox"
        checked={selected.includes(item.id)}
        onChange={(e) => onToggle(item.id, e.target.checked)}
      />
      {item.label}
    </label>
  ));
}

const measureLabels: Record<string, string> = {
  none: "Not measured from data",
  lateness: "Lateness incidents",
  missing: "Missing minutes",
  breaks: "Days with an exceeded break",
};

function MultiText({
  label,
  choices,
  value,
  change,
}: {
  label: string;
  choices: string[];
  value: string;
  change: (value: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [selected, setSelected] = useState<string[]>(() =>
    choices.filter((choice) => value.split("\n").includes(choice)),
  );
  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="button-row">
        {choices.map((choice) => (
          <button
            key={choice}
            type="button"
            className="secondary small"
            aria-pressed={selected.includes(choice)}
            onClick={() => {
              const on = !selected.includes(choice);
              setSelected((old) =>
                on ? [...old, choice] : old.filter((item) => item !== choice),
              );
              change(
                on
                  ? [value, choice].filter(Boolean).join("\n")
                  : removeFact(value, choice),
              );
            }}
          >
            {choice}
          </button>
        ))}
        <button
          type="button"
          className="secondary small"
          onClick={() => ref.current?.focus()}
        >
          Other…
        </button>
      </div>
      <label>
        <span className="visually-hidden">{label}</span>
        <textarea
          ref={ref}
          aria-label={label}
          value={value}
          onChange={(e) => change(e.target.value)}
        />
      </label>
      <small className="quiet">No patient details.</small>
    </fieldset>
  );
}

function queryList(value: string | null): string[] {
  try {
    const list: unknown = JSON.parse(value || "[]");
    return Array.isArray(list)
      ? list.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function LogForm({
  view,
  code,
  go,
}: {
  view: CoachingView;
  code: string;
  go: Go;
}) {
  const [params] = useSearchParams();
  const prep = useView<PrepView>(
    "/v2/coaching/prep/" + encodeURIComponent(code),
  );
  const editing = view.history.find(
    (row) => String(row.id) === params.get("edit"),
  );
  const previous = params.get("previous")
    ? view.history.find((row) => String(row.id) === params.get("previous"))
    : undefined;
  const key =
    code +
    "|" +
    (editing?.id ?? "") +
    "|" +
    (params.get("topics") ?? "") +
    "|" +
    (previous?.id ?? "");
  return (
    <Section title={editing ? "Edit coaching" : "Log coaching"}>
      <div className="log-agent">
        <AgentSelect
          view={view}
          value={code}
          required
          onChange={(next) => go("log", next)}
        />
      </div>
      {code ? (
        prep.data ? (
          <TemplateForm
            key={key}
            view={view}
            prep={prep.data}
            editing={editing}
            previous={previous}
            go={go}
            params={params}
          />
        ) : prep.error ? (
          <ErrorNotice retry={prep.reload}>{prep.error}</ErrorNotice>
        ) : (
          <Skeleton className="screen-size" label="coaching facts" />
        )
      ) : (
        <Empty>Choose an agent to log coaching.</Empty>
      )}
    </Section>
  );
}

function TemplateForm({
  view,
  prep,
  editing,
  previous,
  go,
  params,
}: {
  view: CoachingView;
  prep: PrepView;
  editing?: CoachingView["history"][number];
  previous?: CoachingView["history"][number];
  go: Go;
  params: URLSearchParams;
}) {
  const lists = view.settings.coachingLists;
  const initialTopics = editing?.topics ?? queryList(params.get("topics"));
  const initialFacts = initialTopics
    .map((topic) => prep.facts[topic])
    .filter(Boolean);
  if (
    initialTopics.some((topic) => topicReason(topic) === "quality") &&
    prep.qaFact
  )
    initialFacts.push(prep.qaFact);
  const last = previous
    ? {
        date: previous.date,
        actionItems: previous.actionItems?.join("; ") ?? previous.nextStep,
        outcome: previous.step,
      }
    : prep.previous;
  const [draft, setDraft] = useState(() => ({
    date: editing?.date ?? view.today,
    type: editing?.type ?? (previous ? "follow-up" : "corrective"),
    objective: editing?.objective ?? lists.objective[0] ?? "",
    wentWell: editing?.wentWell ?? editing?.whatWasSaid ?? "",
    couldBeBetter:
      editing?.couldBeBetter ??
      editing?.whatHappened ??
      (previous && last
        ? followUpPrefill(last.date, last.actionItems)
        : initialFacts.join("\n")),
    actionItems: editing?.actionItems ?? (editing ? [editing.nextStep] : []),
    support: editing?.support ?? "",
    expectations: editing?.expectations ?? "",
    followUpDate: editing
      ? (editing.followUpDate ?? "")
      : followUpDate(view.today, view.settings.followUpDays),
    topics: initialTopics,
    reasons:
      editing?.reasons ??
      ([
        ...new Set(initialTopics.map(topicReason).filter(Boolean)),
      ] as string[]),
    evidence: editing?.evidence ?? queryList(params.get("evidence")),
    measure:
      editing?.measure ??
      initialTopics.map(topicMeasure).find(Boolean) ??
      "none",
    target:
      editing?.target === null || editing?.target === undefined
        ? initialTopics.some(topicMeasure)
          ? "0"
          : ""
        : String(editing.target),
    acknowledged: editing?.acknowledged ?? false,
  }));
  const [generated, setGenerated] = useState<Record<string, string>>(() =>
    Object.fromEntries(initialTopics.map((t) => [t, prep.facts[t] ?? ""])),
  );
  const [qaGenerated, setQaGenerated] = useState(
    initialTopics.some((t) => topicReason(t) === "quality")
      ? prep.qaFact
      : null,
  );
  const { save, busy, error } = useSave();
  const [problem, setProblem] = useState("");
  const set = (patch: Partial<typeof draft>) =>
    setDraft((old) => ({ ...old, ...patch }));
  const toggle = (values: string[], item: string, on: boolean) =>
    on
      ? [...new Set([...values, item])]
      : values.filter((value) => value !== item);
  function topic(value: string) {
    const on = !draft.topics.includes(value);
    const fact = prep.facts[value];
    let text = draft.couldBeBetter;
    if (on && fact) {
      text = [text, fact].filter(Boolean).join("\n");
      setGenerated((old) => ({ ...old, [value]: fact }));
    }
    if (!on && generated[value]) text = removeFact(text, generated[value]);
    const topics = toggle(draft.topics, value, on);
    const quality = topics.some((t) => topicReason(t) === "quality");
    if (quality && !qaGenerated && prep.qaFact) {
      text = [text, prep.qaFact].filter(Boolean).join("\n");
      setQaGenerated(prep.qaFact);
    }
    if (!quality && qaGenerated) {
      text = removeFact(text, qaGenerated);
      setQaGenerated(null);
    }
    const reason = topicReason(value),
      measure = topicMeasure(value);
    set({
      topics,
      couldBeBetter: text,
      ...(on && reason ? { reasons: toggle(draft.reasons, reason, true) } : {}),
      ...(on && measure ? { measure, target: "0" } : {}),
    });
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    setProblem("");
    if (!draft.reasons.length) return setProblem("Choose at least one reason.");
    if (
      draft.measure !== "none" &&
      (!draft.followUpDate || draft.target === "")
    )
      return setProblem(
        "A measured next step needs a limit and a follow-up date.",
      );
    if (
      await save(
        () =>
          api(
            editing ? "/v2/coachings/" + editing.id : "/v2/coachings",
            editing ? "PATCH" : "POST",
            {
              ...draft,
              code: prep.code,
              source: editing?.source ?? "app",
              followUpDate: draft.followUpDate || null,
              target: draft.measure === "none" ? null : Number(draft.target),
              whatHappened: draft.couldBeBetter || "Coaching session",
              whatWasSaid: draft.wentWell,
              nextStep: draft.actionItems.join("; ") || "\u2014",
            },
          ),
        "Coaching saved.",
      )
    )
      go("history", prep.code);
  }
  return (
    <form className="record-form log-form" onSubmit={submit}>
      {draft.type === "follow-up" && last && (
        <p className="step">{last.outcome.text}</p>
      )}
      <div className="form-pair">
        <label>
          Coaching date
          <input
            type="date"
            required
            max={view.today}
            value={draft.date}
            onChange={(e) =>
              set({
                date: e.target.value,
                followUpDate: followUpDate(
                  e.target.value,
                  view.settings.followUpDays,
                ),
                evidence: [],
              })
            }
          />
        </label>
        <label>
          Type
          <select
            value={draft.type}
            onChange={(e) => {
              const type = e.target.value as typeof draft.type;
              set({
                type,
                ...(type === "follow-up" && last
                  ? {
                      couldBeBetter: followUpPrefill(
                        last.date,
                        last.actionItems,
                      ),
                    }
                  : {}),
                ...(type === "recognition"
                  ? { reasons: toggle(draft.reasons, "recognition", true) }
                  : {}),
              });
            }}
          >
            {coachingTypes.map((type) => (
              <option key={type}>{type}</option>
            ))}
          </select>
        </label>
        <label>
          Objective
          <select
            value={draft.objective}
            onChange={(e) => set({ objective: e.target.value })}
          >
            <option value="">Choose an objective</option>
            {[...new Set([...lists.objective, draft.objective])]
              .filter(Boolean)
              .map((item) => (
                <option key={item}>{item}</option>
              ))}
          </select>
        </label>
      </div>
      <MultiText
        label="What went well"
        choices={lists.wentWell}
        value={draft.wentWell}
        change={(wentWell) => set({ wentWell })}
      />
      <fieldset>
        <legend>What could be better</legend>
        <div className="button-row">
          {lists.couldBeBetter.map((item) => (
            <button
              type="button"
              key={item}
              className="secondary small"
              aria-pressed={draft.topics.includes(item)}
              onClick={() => topic(item)}
            >
              {item}
            </button>
          ))}
          <button
            type="button"
            className="secondary small"
            onClick={() => document.getElementById("coaching-better")?.focus()}
          >
            Other…
          </button>
        </div>
        <label>
          <span className="visually-hidden">What could be better</span>
          <textarea
            id="coaching-better"
            aria-label="What could be better"
            value={draft.couldBeBetter}
            onChange={(e) => set({ couldBeBetter: e.target.value })}
          />
        </label>
        <small className="quiet">No patient details.</small>
      </fieldset>
      <fieldset>
        <legend>Action items</legend>
        <div className="button-row">
          {lists.actionItems.map((item) => (
            <button
              type="button"
              key={item}
              className="secondary small"
              aria-pressed={draft.actionItems.includes(item)}
              onClick={() =>
                set({
                  actionItems: toggle(
                    draft.actionItems,
                    item,
                    !draft.actionItems.includes(item),
                  ),
                })
              }
            >
              {item}
            </button>
          ))}
          <button
            type="button"
            className="secondary small"
            onClick={() => set({ actionItems: [...draft.actionItems, ""] })}
          >
            Other…
          </button>
        </div>
        <ol>
          {draft.actionItems.map((item, i) => (
            <li key={i}>
              <label>
                <span className="visually-hidden">Action item {i + 1}</span>
                <textarea
                  aria-label={"Action item " + (i + 1)}
                  required
                  value={item}
                  onChange={(e) =>
                    set({
                      actionItems: draft.actionItems.map((s, j) =>
                        j === i ? e.target.value : s,
                      ),
                    })
                  }
                />
              </label>
              <small className="quiet">No patient details.</small>
              <div className="button-row">
                <button
                  type="button"
                  className="secondary small"
                  disabled={i === 0}
                  onClick={() => {
                    const items = [...draft.actionItems];
                    [items[i - 1], items[i]] = [items[i], items[i - 1]];
                    set({ actionItems: items });
                  }}
                >
                  Move up
                </button>
                <button
                  type="button"
                  className="secondary small"
                  disabled={i === draft.actionItems.length - 1}
                  onClick={() => {
                    const items = [...draft.actionItems];
                    [items[i + 1], items[i]] = [items[i], items[i + 1]];
                    set({ actionItems: items });
                  }}
                >
                  Move down
                </button>
                <button
                  type="button"
                  className="secondary small"
                  onClick={() =>
                    set({
                      actionItems: draft.actionItems.filter((_, j) => j !== i),
                    })
                  }
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ol>
        <button
          type="button"
          className="secondary small"
          onClick={() => set({ actionItems: [...draft.actionItems, ""] })}
        >
          Add action item
        </button>
      </fieldset>
      <label>
        Support needed
        <select
          value={
            lists.support.includes(draft.support)
              ? draft.support
              : draft.support
                ? "__other"
                : ""
          }
          onChange={(e) =>
            set({
              support: e.target.value === "__other" ? " " : e.target.value,
            })
          }
        >
          <option value="">Choose support</option>
          {lists.support.map((item) => (
            <option key={item}>{item}</option>
          ))}
          <option value="__other">Other…</option>
        </select>
      </label>
      {draft.support && !lists.support.includes(draft.support) && (
        <label>
          Other support
          <textarea
            aria-label="Other support"
            value={draft.support.trimStart()}
            onChange={(e) => set({ support: e.target.value || " " })}
          />
          <small className="quiet">No patient details.</small>
        </label>
      )}
      <MultiText
        label="Expectations"
        choices={lists.expectations}
        value={draft.expectations}
        change={(expectations) => set({ expectations })}
      />
      <div className="form-pair">
        <label>
          Follow-up date
          <input
            type="date"
            min={draft.date}
            value={draft.followUpDate}
            onChange={(e) => set({ followUpDate: e.target.value })}
          />
        </label>
        <label>
          Measure the next step by
          <select
            value={draft.measure}
            onChange={(e) => set({ measure: e.target.value })}
          >
            {measures.map((item) => (
              <option key={item} value={item}>
                {measureLabels[item]}
              </option>
            ))}
          </select>
        </label>
        {draft.measure !== "none" && (
          <label>
            Most allowed until the follow-up
            <input
              type="number"
              min={0}
              step={1}
              value={draft.target}
              onChange={(e) => set({ target: e.target.value })}
            />
          </label>
        )}
      </div>
      <label className="check">
        <input
          type="checkbox"
          checked={draft.acknowledged}
          onChange={(e) => set({ acknowledged: e.target.checked })}
        />
        Agent acknowledged
      </label>
      <fieldset>
        <legend>Reasons</legend>
        {reasons.map((reason) => (
          <label className="check" key={reason}>
            <input
              type="checkbox"
              checked={draft.reasons.includes(reason)}
              onChange={(e) =>
                set({
                  reasons: toggle(draft.reasons, reason, e.target.checked),
                })
              }
            />
            {reason}
          </label>
        ))}
      </fieldset>
      <fieldset className="evidence">
        <legend>Linked evidence</legend>
        <Evidence
          code={prep.code}
          date={draft.date}
          selected={draft.evidence}
          onToggle={(id, on) =>
            set({ evidence: toggle(draft.evidence, id, on) })
          }
        />
      </fieldset>
      {(problem || error) && <ErrorNotice>{problem || error}</ErrorNotice>}
      <button className="primary" disabled={busy}>
        {busy ? "Saving…" : "Save coaching"}
      </button>
    </form>
  );
}

function FollowUps({ view, go }: { view: CoachingView; go: Go }) {
  const { save, error } = useSave();
  const groups = [
    ["overdue", "Overdue"],
    ["today", "Due today"],
    ["upcoming", "Coming up"],
    ["closed", "Closed"],
  ] as const;
  return (
    <>
      {error && <ErrorNotice>{error}</ErrorNotice>}
      {groups.map(([group, title]) => {
        const rows = view.followUps.filter((row) => row.group === group);
        const shown =
          group === "closed" ? [...rows].reverse().slice(0, 20) : rows;
        // Empty groups say nothing unless there is nothing at all to follow up.
        if (!rows.length && (view.followUps.length || group !== "overdue"))
          return null;
        return (
          <Section
            key={group}
            title={title}
            action={<span className="panel-note">{rows.length}</span>}
          >
            {shown.length ? (
              <ul className="flag-list">
                {shown.map((row) => (
                  <li key={row.key}>
                    <span aria-hidden="true">
                      <Avatar name={row.name} code={row.code} />
                    </span>
                    <div>
                      <strong>
                        {row.name} · {shortDate(row.date)}
                      </strong>
                      <small>
                        Agreed {shortDate(row.from)}: {row.agreed}
                      </small>
                      {row.measured && row.group !== "closed" && (
                        <small>{row.measured.text}</small>
                      )}
                    </div>
                    {row.group === "closed" ? (
                      <span className="tag">{row.state}</span>
                    ) : null}
                    <div className="button-row">
                      {row.kind === "coaching" && (
                        <button
                          type="button"
                          className="secondary small"
                          onClick={() =>
                            go("log", row.code, {
                              previous: String(row.coachingId),
                            })
                          }
                        >
                          Log follow-up
                        </button>
                      )}
                      {(row.kind === "note"
                        ? ["done"]
                        : row.group === "closed"
                          ? ["open"]
                          : ["kept", "not kept", "done"]
                      ).map((state) => {
                        const label =
                          state === "open" ? "Reopen" : `Mark ${state}`;
                        const short =
                          state === "open"
                            ? "Reopen"
                            : state[0].toUpperCase() + state.slice(1);
                        return (
                          <button
                            key={state}
                            type="button"
                            className="secondary small"
                            aria-label={`${label}: ${row.name}, ${shortDate(row.date)}`}
                            onClick={() =>
                              void save(
                                () =>
                                  row.kind === "note"
                                    ? api(`/notes/${row.id}`, "PATCH", {
                                        done: true,
                                      })
                                    : api(`/v2/followups/${row.id}`, "PATCH", {
                                        state,
                                      }),
                                "Follow-up updated.",
                              )
                            }
                          >
                            {short}
                          </button>
                        );
                      })}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>Nothing here.</Empty>
            )}
          </Section>
        );
      })}
    </>
  );
}

function Email({ row }: { row: CoachingView["history"][number] }) {
  const run = useCopy();
  const email = coachingEmail(
    { name: row.fullName, code: row.code, account: row.account },
    row,
  );
  return (
    <section aria-label="Email" className="coaching-email">
      <h4>Email</h4>
      <div className="button-row">
        <button
          type="button"
          className="secondary small"
          onClick={() => run(() => copy(email.subject), "Subject copied.")}
        >
          Copy subject
        </button>
        <button
          type="button"
          className="secondary small"
          onClick={() =>
            run(() => copy(email.text, email.html), "Email copied.")
          }
        >
          Copy email
        </button>
      </div>
      <details>
        <summary>Email preview</summary>
        <p>{email.subject}</p>
        <p>{email.greeting}</p>
        <p>{email.intro}</p>
        <h4>Coaching Template</h4>
        <table>
          <tbody>
            {email.rows.map(([key, value]) => (
              <tr key={key}>
                <th scope="row">{key}</th>
                <td style={{ whiteSpace: "pre-wrap" }}>{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>Best regards,</p>
      </details>
    </section>
  );
}

function History({
  view,
  code,
  go,
}: {
  view: CoachingView;
  code: string;
  go: Go;
}) {
  const [type, setType] = useState("");
  const [reason, setReason] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const run = useCopy();
  const rows = useMemo(
    () =>
      view.history.filter(
        (row) =>
          (!code || row.code === code) &&
          (!type || row.type === type) &&
          (!reason || row.reasons.includes(reason as never)) &&
          (!from || row.date >= from) &&
          (!to || row.date <= to),
      ),
    [view.history, code, type, reason, from, to],
  );
  const documented = (list: typeof rows) =>
    run(() => {
      const table = documentationTable(list);
      return copy(tableText(table), tableHtml(table));
    }, "Documentation copied.");
  return (
    <>
      <div className="toolbar">
        <AgentSelect
          view={view}
          value={code}
          onChange={(next) => go("history", next)}
        />
        <label>
          <span>Type</span>
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">All types</option>
            {coachingTypes.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Reason</span>
          <select value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">All reasons</option>
            {reasons.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label>
          <span>From</span>
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          <span>To</span>
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        <span className="toolbar-end">
          <button
            type="button"
            className="secondary small"
            disabled={!rows.length}
            onClick={() => documented(rows)}
          >
            Copy as documentation
          </button>
          <button
            type="button"
            className="secondary small"
            disabled={!rows.length}
            onClick={() =>
              downloadCsv("coaching-history.csv", coachingExport(rows))
            }
          >
            Export CSV
          </button>
        </span>
      </div>
      <Section
        title="History"
        action={<span className="panel-note">{rows.length} entries</span>}
      >
        {rows.length ? (
          <ol className="timeline panel-body">
            {rows.map((row) => (
              <li key={row.id}>
                <div className="timeline-head">
                  <Person name={row.name} code={row.code} />
                  <button
                    type="button"
                    className="secondary small"
                    onClick={() =>
                      go("log", row.code, { edit: String(row.id) })
                    }
                  >
                    {row.source === "outside" ? "Add details" : "Edit"}
                  </button>
                  {row.source === "outside" && (
                    <>
                      <span className="tag">Logged outside the app</span>
                      <UndoCoaching id={row.id} />
                    </>
                  )}
                  <strong>{shortDate(row.date)}</strong>
                  <span className="tag">{row.type}</span>
                  <span className="quiet">{row.reasons.join(", ")}</span>
                  <button
                    type="button"
                    className="secondary small"
                    aria-label={`Copy ${row.name}, ${shortDate(row.date)}`}
                    onClick={() => documented([row])}
                  >
                    Copy
                  </button>
                </div>
                <Email row={row} />
                <p>{row.whatHappened}</p>
                {row.whatWasSaid && <p className="quiet">{row.whatWasSaid}</p>}
                <p>
                  <b>Agreed:</b> {row.nextStep}
                </p>
                <p className="step">
                  <span className="tag">{row.step.result}</span>
                  {row.step.text}
                  {row.acknowledged ? " Acknowledged." : " Not acknowledged."}
                </p>
              </li>
            ))}
          </ol>
        ) : (
          <Empty>No coaching matches these filters.</Empty>
        )}
      </Section>
    </>
  );
}

function Fairness({ view }: { view: CoachingView }) {
  const [period, setPeriod] = useState("This cycle");
  const key = period === "This cycle" ? "cycle" : "all";
  const columns = [
    ["coachings", "Coachings"],
    ["outside", "Outside app"],
    ["corrective", "Corrective"],
    ["recognition", "Recognition"],
    ["followUp", "Follow-up"],
    ["notes", "Notes"],
  ] as const;
  const most = Math.max(1, ...view.fairness.map((row) => row[key].coachings));
  return (
    <Section
      title="Fairness"
      action={
        <SegmentedControl
          label="Period"
          value={period}
          options={["This cycle", "All time"]}
          onChange={setPeriod}
        />
      }
    >
      <p className="panel-intro">
        Counts per agent, side by side. “All time” covers every coaching and
        note on record.
      </p>
      {view.fairness.length ? (
        <DataTable label="Coaching counts">
          <thead>
            <tr>
              <th>Agent</th>
              {columns.map(([column, label]) => (
                <th key={column} className="numeric">
                  {label}
                </th>
              ))}
              <th>
                <span className="visually-hidden">Coachings as a bar</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {view.fairness.map((row) => (
              <tr key={row.code}>
                <td>
                  <Person name={row.name} code={row.code} />
                  {row[key].outside > 0 && (
                    <span className="tag">Logged outside the app</span>
                  )}
                </td>
                {columns.map(([column]) => (
                  <td key={column} className="numeric mono">
                    {row[key][column]}
                  </td>
                ))}
                <td className="count-bar" aria-hidden="true">
                  <i
                    style={{ width: `${(row[key].coachings / most) * 100}%` }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Team</th>
              {columns.map(([column]) => (
                <td key={column} className="numeric mono">
                  {view.fairness.reduce((s, row) => s + row[key][column], 0)}
                </td>
              ))}
              <td />
            </tr>
          </tfoot>
        </DataTable>
      ) : (
        <Empty>No active agents.</Empty>
      )}
    </Section>
  );
}

export function Coaching() {
  const [params, setParams] = useSearchParams();
  const cycle = params.get("cycle");
  const result = useView<
    CoachingView & { cycles: { from: string; to: string }[] }
  >("/v2/coaching" + (cycle ? `?cycle=${encodeURIComponent(cycle)}` : ""));
  const view = result.data;
  useHead("Coaching", view?.summary);
  const { openAgent } = useShared();
  const tab = params.get("view") ?? "overview";
  const code = params.get("agent") ?? "";
  const go: Go = (next, agent, extra = {}) =>
    setParams(
      Object.fromEntries(
        Object.entries({
          view: next,
          agent: agent ?? "",
          cycle: cycle ?? "",
          ...extra,
        }).filter(([, value]) => value),
      ),
    );
  if (!view)
    return result.error ? (
      <LoadError title="Coaching" error={result.error} retry={result.reload} />
    ) : (
      <Skeleton className="screen-size" label="coaching" />
    );
  const known = view.choices.some((agent) => agent.code === code) ? code : "";
  return (
    <>
      <nav className="tabs" aria-label="Coaching sections">
        {tabs.map(([key, label]) => (
          <Link
            key={key}
            to={`?view=${key}${known ? `&agent=${known}` : ""}${cycle ? `&cycle=${cycle}` : ""}`}
            aria-current={tab === key ? "page" : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>
      {(tab === "overview" || tab === "fairness") && (
        <div className="toolbar">
          <CycleSelect
            cycles={view.cycles}
            value={view.cycle.from}
            onChange={(from) => setParams({ view: tab, cycle: from })}
          />
        </div>
      )}
      {tab === "prep" ? (
        <>
          <div className="toolbar">
            <AgentSelect
              view={view}
              value={known}
              onChange={(next) => go("prep", next)}
            />
            {known && (
              <button
                type="button"
                className="secondary small"
                onClick={() => openAgent(known)}
              >
                Open profile
              </button>
            )}
          </div>
          {known ? (
            <PrepSheet key={known} code={known} go={go} />
          ) : (
            <Section title="Prep sheet">
              <p className="panel-intro">
                Choose an agent to pull their facts together. Whoever needs it
                most comes first.
              </p>
              <ul className="chips agent-picker">
                {view.agents.map((agent) => (
                  <li key={agent.code}>
                    <button
                      type="button"
                      className="person"
                      onClick={() => go("prep", agent.code)}
                    >
                      <span aria-hidden="true">
                        <Avatar name={agent.name} code={agent.code} />
                      </span>
                      {agent.name}
                    </button>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      ) : tab === "log" ? (
        <LogForm view={view} code={known} go={go} />
      ) : tab === "followups" ? (
        <FollowUps view={view} go={go} />
      ) : tab === "history" ? (
        <History view={view} code={known} go={go} />
      ) : tab === "fairness" ? (
        <Fairness view={view} />
      ) : (
        <Overview view={view} go={go} />
      )}
    </>
  );
}
