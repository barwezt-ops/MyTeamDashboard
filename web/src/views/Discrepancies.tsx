import { MissingAgentActions, ScheduleMembers } from "../v2/AttendanceReview";
import { Why } from "../v2/Why";
import { useState } from "react";
import { Check, Copy } from "lucide-react";
import type { DiscrepancyRow, Scope } from "../../../server/src/api/dto";
import { shortDate } from "../../../server/src/v2/templates";
import { useHead, useView } from "../v2/context";
import { ActionMenu, type ActionTarget } from "../v2/ActionMenu";
import { BulkActions, ClearBefore, UnreadComments } from "../v2/Review";
import { itemText, ruleNames } from "../v2/ruleNames";
import { api, message, query } from "../api";
import { Popover } from "../components/Popover";
import {
  CardCell,
  DataTable,
  Empty,
  ErrorNotice,
  Loading,
  SearchBox,
  Section,
} from "../components/ui";
const options = ["open", "ack", "resolved"] as const;
const labels = { open: "Open", ack: "Acknowledged", resolved: "Resolved" };

export function Discrepancies({
  scope,
  openAgent,
}: {
  scope: Scope;
  openAgent: (code: string) => void;
}) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [rule, setRule] = useState("");
  const [state, setState] = useState("open");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [older, setOlder] = useState(false);
  const current = !older && !from && !to;
  const filters = {
    scope,
    from,
    to,
    rule,
    state,
    q,
    current: current ? "1" : undefined,
  };
  const hidden = useView<{ older: number }>("/v2/counts").data?.older ?? 0;
  const result = useView<DiscrepancyRow[]>("/discrepancies" + query(filters));
  const cycles =
    useView<{ cycles: { from: string; to: string }[] }>("/v2/cycle-flags").data
      ?.cycles ?? [];
  const visible = result.data ?? [];
  useHead("Review", "Attendance and schedule items that need a look.");
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
  }).format(new Date());
  const target = (row: DiscrepancyRow): ActionTarget => ({
    type: "discrepancy",
    id: row.id,
    code: row.code,
    name: row.shortName || row.firstName || row.code,
    what: ruleNames[row.ruleId] ?? row.ruleId,
    dates: [row.date],
    parts: [],
    hideOnly: !!row.members,
  });
  const checked = visible
    .filter((row) => selected.has(row.id))
    .map((row) => row.id);
  const allSelected = visible.length > 0 && checked.length === visible.length;
  const selectAll = (include: boolean) =>
    setSelected(include ? new Set(visible.map((row) => row.id)) : new Set());
  const toggle = (id: string) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  async function change(
    id: string,
    patch: Partial<Pick<DiscrepancyRow, "state" | "tlComment">>,
  ) {
    setError("");
    try {
      const updated = await api<DiscrepancyRow>(
        "/discrepancies/" + encodeURIComponent(id),
        "PATCH",
        patch,
      );
      result.update((rows) =>
        rows.flatMap((row) =>
          row.id !== id
            ? [row]
            : state === "all" || updated.state === state
              ? [updated]
              : [],
        ),
      );
    } catch (error) {
      setError(message(error));
    }
  }
  async function resolveSelected() {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await api("/discrepancies/bulk", "PATCH", {
        ids: checked,
        state: "resolved",
      });
      setSelected(new Set());
      result.reload();
      setNotice("Selected discrepancies resolved.");
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    setError("");
    setNotice("");
    const request = api<{ html: string; tsv: string }>(
      "/discrepancies/export" + query({ ...filters, ids: checked.join(",") }),
    );
    try {
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        try {
          await navigator.clipboard.write([
            new ClipboardItem({
              "text/html": request.then(
                (data) => new Blob([data.html], { type: "text/html" }),
              ),
              "text/plain": request.then(
                (data) => new Blob([data.tsv], { type: "text/plain" }),
              ),
            }),
          ]);
        } catch {
          await navigator.clipboard.writeText((await request).tsv);
        }
      } else {
        const text = (await request).tsv;
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.append(area);
        area.select();
        try {
          if (!document.execCommand("copy"))
            throw new Error("Clipboard access is unavailable");
        } finally {
          area.remove();
        }
      }
      setNotice("Table copied.");
    } catch (error) {
      setError(message(error));
    }
  }
  return (
    <>
      <UnreadComments />
      <Section
        title="Review queue"
        action={
          <button
            className="secondary small"
            onClick={() => void copy()}
            disabled={!visible.length}
          >
            <Copy size={15} /> Copy as email table
          </button>
        }
      >
        <div className="toolbar panel-toolbar">
          <SearchBox value={q} onChange={setQ} />
          <label>
            <span>Cycle</span>
            <select
              value={
                cycles.find((c) => c.from === from && c.to === to)?.from ??
                (current ? "current" : "")
              }
              onChange={(event) => {
                const cycle = cycles.find((c) => c.from === event.target.value);
                setFrom(cycle?.from ?? "");
                setTo(cycle?.to ?? "");
                setOlder(event.target.value === "");
              }}
            >
              <option value="current">Not closed yet</option>
              <option value="">
                {from || to ? "Chosen dates" : "All cycles"}
              </option>
              {cycles.map((cycle, i) => (
                <option key={cycle.from} value={cycle.from}>
                  {shortDate(cycle.from)} to {shortDate(cycle.to)}
                  {i ? "" : " (current)"}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Type</span>
            <select
              value={rule}
              onChange={(event) => setRule(event.target.value)}
            >
              <option value="">All types</option>
              {[1, 2, 3, 4, 5, 6, 7].map((value) => (
                <option key={value} value={"D" + value}>
                  {ruleNames["D" + value]}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>State</span>
            <select
              value={state}
              onChange={(event) => setState(event.target.value)}
            >
              <option value="all">All states</option>
              <option value="explained">Explained</option>
              {options.map((value) => (
                <option key={value} value={value}>
                  {labels[value]}
                </option>
              ))}
            </select>
          </label>
          <Popover label="Dates and clean-up" button="Dates and clean-up">
            <div className="menu-fields">
              <label>
                From
                <input
                  type="date"
                  value={from}
                  max={to || undefined}
                  onChange={(event) => setFrom(event.target.value)}
                />
              </label>
              <label>
                To
                <input
                  type="date"
                  value={to}
                  min={from || undefined}
                  onChange={(event) => setTo(event.target.value)}
                />
              </label>
              <ClearBefore />
            </div>
          </Popover>
          <span className="toolbar-end panel-note">
            {result.data &&
              `${visible.length} ${visible.length === 1 ? "item" : "items"}`}
          </span>
        </div>
        {current && state === "open" && hidden > 0 && (
          <p className="panel-body quiet older-items">
            {hidden} older {hidden === 1 ? "item is" : "items are"} left out:
            closed cycles and people who left.{" "}
            <button
              type="button"
              className="link-button"
              onClick={() => setOlder(true)}
            >
              Show {hidden === 1 ? "it" : "them"}
            </button>
          </p>
        )}
        {result.error && (
          <ErrorNotice retry={result.reload}>{result.error}</ErrorNotice>
        )}
        {error && <ErrorNotice>{error}</ErrorNotice>}
        {notice && (
          <div className="notice" role="status">
            <Check size={16} />
            {notice}
          </div>
        )}
        {checked.length > 0 && (
          <div className="selection">
            <span>{checked.length} selected</span>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => void resolveSelected()}
            >
              Mark resolved
            </button>
          </div>
        )}
        <BulkActions
          targets={visible.filter((row) => selected.has(row.id)).map(target)}
          today={today}
          done={() => setSelected(new Set())}
        />
        {visible.length > 0 && (
          <div className="mobile-table-controls">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={(event) => selectAll(event.target.checked)}
              />
              Select all visible
            </label>
          </div>
        )}
        {!result.data && !result.error ? (
          <Loading />
        ) : visible.length > 0 ? (
          <DataTable label="Discrepancies" cards>
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    aria-label="Select all visible"
                    checked={allSelected}
                    onChange={(event) => selectAll(event.target.checked)}
                  />
                </th>
                <th>Agent</th>
                <th>Date</th>
                <th>What</th>
                <th>TL Comment</th>
                <th>State</th>
                <th>
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {visible.map((row) => (
                <tr role="row" key={row.id}>
                  <CardCell label="Selection">
                    <input
                      type="checkbox"
                      aria-label={"Select " + row.code + " " + row.ruleId}
                      checked={selected.has(row.id)}
                      onChange={() => toggle(row.id)}
                    />
                  </CardCell>
                  <CardCell label="Agent">
                    {row.members ? (
                      <strong>Team</strong>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="agent-link"
                          onClick={() => openAgent(row.code)}
                        >
                          {row.shortName || row.firstName || row.code}
                        </button>{" "}
                        <small className="mono quiet">{row.code}</small>
                      </>
                    )}
                  </CardCell>
                  <CardCell label="Date" className="nowrap">
                    {shortDate(row.date)}
                  </CardCell>
                  <CardCell label="What" className="review-what">
                    <strong>{ruleNames[row.ruleId]}</strong>
                    <span className="quiet">
                      {itemText(row.ruleId, row.missing) !==
                        ruleNames[row.ruleId] &&
                        itemText(row.ruleId, row.missing)}
                    </span>
                    <Why code={row.code} dates={[row.date]} />
                    {row.ruleId === "D1" &&
                      row.missing.startsWith("Not in your paste since") && (
                        <MissingAgentActions code={row.code} />
                      )}
                    {row.members && <ScheduleMembers members={row.members} />}
                    {row.attendanceLabel?.includes(" · ") && (
                      <small className="correction-note">
                        {row.attendanceLabel}
                      </small>
                    )}
                    {row.explanation && (
                      <small className="correction-note">
                        Explained · {row.explanation}
                      </small>
                    )}
                  </CardCell>
                  <CardCell label="TL Comment">
                    <input
                      className="comment"
                      aria-label={
                        "TL Comment for " + row.code + " " + row.ruleId
                      }
                      key={row.tlComment}
                      defaultValue={row.tlComment}
                      placeholder="Add comment"
                      onBlur={(event) => {
                        if (event.target.value !== row.tlComment)
                          void change(row.id, {
                            tlComment: event.target.value,
                          });
                      }}
                    />
                  </CardCell>
                  <CardCell label="State">
                    {row.explanation ? (
                      <span className="tag">Explained</span>
                    ) : (
                      <select
                        aria-label={"State for " + row.code + " " + row.ruleId}
                        value={row.state}
                        onChange={(event) =>
                          void change(row.id, {
                            state: event.target
                              .value as DiscrepancyRow["state"],
                          })
                        }
                      >
                        {options.map((value) => (
                          <option key={value} value={value}>
                            {labels[value]}
                          </option>
                        ))}
                      </select>
                    )}
                  </CardCell>
                  <CardCell label="Actions" className="row-actions">
                    <ActionMenu target={target(row)} today={today} />
                  </CardCell>
                </tr>
              ))}
            </tbody>
          </DataTable>
        ) : (
          !result.error && <Empty>No discrepancies match these filters.</Empty>
        )}
      </Section>
    </>
  );
}
