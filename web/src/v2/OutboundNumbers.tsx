// The outbound results have no sheet yet, so the owner types them each cycle.
import { useState } from "react";
import type {
  OutboundNumbers,
  OutboundScore,
  OutboundSettings,
} from "../../../server/src/db/outbound";
import { shortDate } from "../../../server/src/v2/templates";
import { api } from "../api";
import { Modal } from "../components/design";
import { Empty, ErrorNotice } from "../components/ui";
import { useView } from "./context";
import { FormDialog } from "./dialogs";

type View = {
  cycle: string;
  settings: OutboundSettings;
  numbers: OutboundNumbers;
  people: { code: string; name: string }[];
};
const fields = [
  ["eod", "EOD average"],
  ["tracker", "Tracker accuracy %"],
  ["escalations", "Client escalations"],
] as const;
type Draft = Record<keyof OutboundScore, string>;
const text = (value: number | null | undefined) =>
  value === null || value === undefined ? "" : String(value);
const number = (value: string) => (value.trim() === "" ? null : Number(value));

function Form({ view, close }: { view: View; close: () => void }) {
  const { cycle, numbers, people } = view;
  const [average, setAverage] = useState(text(numbers.teamAverage));
  const [rows, setRows] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(
      people.map(({ code }) => [
        code,
        Object.fromEntries(
          fields.map(([key]) => [key, text(numbers.people[code]?.[key])]),
        ) as Draft,
      ]),
    ),
  );
  const typed = Object.values(rows).flatMap((row) =>
    row.eod.trim() === "" ? [] : [Number(row.eod)],
  );
  const own = typed.length
    ? Math.round((typed.reduce((a, b) => a + b, 0) / typed.length) * 10) / 10
    : null;
  return (
    <FormDialog
      title="Outbound numbers"
      close={close}
      action="Save numbers"
      done="Outbound numbers saved."
      submit={() =>
        api(`/v2/outbound-numbers/${cycle}`, "PUT", {
          teamAverage: number(average),
          people: Object.fromEntries(
            Object.entries(rows).map(([code, row]) => [
              code,
              {
                eod: number(row.eod),
                tracker: number(row.tracker),
                escalations: number(row.escalations),
              },
            ]),
          ),
        })
      }
    >
      <p className="quiet">
        For the cycle from {shortDate(cycle)}. Leave a box empty while there is
        no result.
      </p>
      <label>
        Team EOD average (the target)
        <input
          type="number"
          min={0}
          step="any"
          value={average}
          onChange={(e) => setAverage(e.target.value)}
        />
      </label>
      {own !== null && String(own) !== average && (
        <p className="quiet">
          The people below average {own}.{" "}
          <button
            type="button"
            className="secondary small"
            onClick={() => setAverage(String(own))}
          >
            Use {own}
          </button>
        </p>
      )}
      {people.map(({ code, name }) => (
        <fieldset className="outbound-person" key={code}>
          <legend>{name}</legend>
          {fields.map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                type="number"
                min={0}
                max={key === "tracker" ? 100 : undefined}
                step={key === "escalations" ? 1 : "any"}
                value={rows[code][key]}
                onChange={(e) =>
                  setRows({
                    ...rows,
                    [code]: { ...rows[code], [key]: e.target.value },
                  })
                }
              />
            </label>
          ))}
        </fieldset>
      ))}
    </FormDialog>
  );
}

function OutboundDialog({
  cycle,
  close,
}: {
  cycle: string;
  close: () => void;
}) {
  const { data, error } = useView<View>(
    "/v2/outbound-numbers?cycle=" + encodeURIComponent(cycle),
  );
  if (data?.people.length) return <Form view={data} close={close} />;
  return (
    <Modal title="Outbound numbers" close={close}>
      {error ? (
        <ErrorNotice>{error}</ErrorNotice>
      ) : (
        <Empty>
          {data ? "Nobody has an outbound account in this cycle." : "Loading…"}
        </Empty>
      )}
    </Modal>
  );
}

export function OutboundNumbersButton({ cycle }: { cycle: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="secondary small"
        onClick={() => setOpen(true)}
      >
        Enter outbound numbers
      </button>
      {open && <OutboundDialog cycle={cycle} close={() => setOpen(false)} />}
    </>
  );
}
