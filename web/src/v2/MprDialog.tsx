// One agent's monthly review: checked, copied as an email and remembered.
import { useState } from "react";
import type { MprRecord } from "../../../server/src/db/kpi";
import { mprEmail, type MprDraft } from "../../../server/src/v2/mpr";
import { api, useApi } from "../api";
import { Modal } from "../components/design";
import { ErrorNotice, Loading } from "../components/ui";
import { copy } from "./copy";
import { useSave } from "./dialogs";
import { useCopy } from "./parts";

function Form({ draft, close }: { draft: MprDraft; close: () => void }) {
  const [value, setValue] = useState<MprRecord>(draft.saved ?? draft.draft);
  const [date, setDate] = useState(draft.saved?.doneOn ?? draft.today);
  const [updated, setUpdated] = useState(false);
  const { save, busy, error } = useSave();
  const copyText = useCopy();
  const email = mprEmail(draft, value, date, updated);
  const store = (doneOn: string | null, done: string) =>
    save(
      () =>
        api(`/v2/mpr/${encodeURIComponent(draft.code)}/${draft.cycle}`, "PUT", {
          ...value,
          doneOn,
        }),
      done,
    );
  const field = (
    key: "kpi" | "quality" | "performance",
    label: string,
    placeholder: string,
  ) => (
    <label>
      {label}
      <input
        value={value[key]}
        maxLength={60}
        placeholder={placeholder}
        onChange={(e) => setValue({ ...value, [key]: e.target.value })}
      />
    </label>
  );
  return (
    <form
      className="record-form mpr-form"
      onSubmit={(event) => {
        event.preventDefault();
        // Copy first: browsers only allow it straight after the click.
        void copy(email.text, email.html)
          .then(() => store(date, "MPR copied and marked done."))
          .then((ok) => ok && close())
          .catch(() =>
            copyText(() => copy(email.text, email.html), "MPR copied."),
          );
      }}
    >
      <div className="field-row">
        {field(
          "kpi",
          "KPIs %",
          draft.lastKpi && `Last cycle: ${draft.lastKpi}`,
        )}
        {field("quality", "Quality", "For example 30% / 30%")}
        {field("performance", "Performance", "For example 70% / 70%")}
        <label>
          Review date
          <input
            type="date"
            required
            max={draft.today}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
      </div>
      {!!draft.standing.length && (
        <p className="quiet">Recorded: {draft.standing.join(" · ")}</p>
      )}
      <label>
        Expectations, one per line
        <textarea
          aria-label="Expectations, one per line"
          maxLength={5000}
          rows={7}
          value={value.points}
          onChange={(e) => setValue({ ...value, points: e.target.value })}
        />
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={updated}
          onChange={(e) => setUpdated(e.target.checked)}
        />
        This corrects one already sent (adds “Updated” to the subject)
      </label>
      <section className="mpr-preview" aria-label="Email preview">
        <p>
          <b>{email.subject}</b>
        </p>
        <table>
          <tbody>
            {email.groups.map(([title, rows]) => [
              <tr key={title}>
                <th colSpan={2}>{title}</th>
              </tr>,
              ...rows.map(([key, cell]) =>
                /^\d+$/.test(key) ? (
                  <tr key={title + key}>
                    <td colSpan={2}>
                      {key}. {cell}
                    </td>
                  </tr>
                ) : (
                  <tr key={title + key}>
                    <td>{key}</td>
                    <td>{cell || <span className="tag warn">Empty</span>}</td>
                  </tr>
                ),
              ),
            ])}
          </tbody>
        </table>
      </section>
      {error && <ErrorNotice>{error}</ErrorNotice>}
      <div className="button-row">
        <button className="primary" disabled={busy}>
          Copy email and mark done
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() => copyText(() => copy(email.subject), "Subject copied.")}
        >
          Copy subject
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() =>
            void store(null, "MPR saved, not marked done.").then(
              (ok) => ok && close(),
            )
          }
        >
          Save without marking done
        </button>
      </div>
    </form>
  );
}

export function MprDialog({
  code,
  name,
  cycle,
  close,
}: {
  code: string;
  name: string;
  cycle: string;
  close: () => void;
}) {
  // Loaded once, so a sync in the background never resets what is typed.
  const result = useApi<MprDraft>(
    `/v2/mpr/${encodeURIComponent(code)}/${cycle}`,
  );
  return (
    <Modal title={`MPR for ${name}`} close={close}>
      {result.data ? (
        <Form key={code + cycle} draft={result.data} close={close} />
      ) : result.error ? (
        <ErrorNotice retry={result.reload}>{result.error}</ErrorNotice>
      ) : (
        <Loading />
      )}
    </Modal>
  );
}
