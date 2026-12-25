import { departmentLabel } from "../../../server/src/v2/departments";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Banknote,
  ChevronDown,
  ClipboardList,
  Home,
  ListFilter,
  MessageSquare,
  Search,
  Settings,
  Star,
  UsersRound,
} from "lucide-react";
import type { Agent, SyncStatus } from "../../../server/src/api/dto";
import { useApi } from "../api";
import { cairoHeader, freshness } from "../design";
import { Empty, ErrorNotice, Loading } from "./ui";
import { Popover } from "./Popover";
import { Eyebrow, Modal, Summary } from "./design";
import { useShared, type PageHead } from "../v2/context";
import { copyEod } from "../v2/eod";
import { message } from "../api";

export const navigation = [
  { to: "/", label: "Home", Icon: Home },
  { to: "/attendance", label: "Attendance", Icon: CalendarDays },
  { to: "/team", label: "Team", Icon: UsersRound },
  { to: "/discrepancies", label: "Review", Icon: CheckCircle2 },
  { to: "/coaching", label: "Coaching", Icon: MessageSquare },
  { to: "/quality", label: "Quality", Icon: Star },
  { to: "/queues", label: "Queues", Icon: ListFilter },
  { to: "/schedule", label: "Schedule", Icon: CalendarClock },
  { to: "/kpi", label: "KPI & payroll", Icon: Banknote },
  { to: "/reports", label: "Reports", Icon: ClipboardList },
  { to: "/settings", label: "Settings", Icon: Settings },
];
/** Always on the phone bar. The rest open from More. */
export const phoneBar = ["Home", "Attendance", "Team", "Coaching"];

function Freshness({
  status,
  now,
}: {
  status: ReturnType<typeof useApi<SyncStatus>>;
  now: number;
}) {
  if (status.error || !status.data)
    return (
      <Link
        to="/settings#sources"
        className={`freshness ${status.error ? "bad" : "waiting"}`}
      >
        <i aria-hidden="true" />
        {status.error ? "Sync status unavailable" : "Checking sources…"}
      </Link>
    );
  const fresh = freshness(status.data, now);
  return (
    <Popover
      label={`Data freshness: ${fresh.headline}`}
      className={`freshness ${fresh.tone}`}
      button={
        <>
          <i aria-hidden="true" />
          {fresh.headline}
          <ChevronDown size={13} aria-hidden="true" />
        </>
      }
    >
      <ul className="freshness-list">
        {fresh.parts.map((part) => (
          <li key={part}>{part}</li>
        ))}
      </ul>
      <Link className="panel-link" to="/settings#sources">
        Sync and sources →
      </Link>
    </Popover>
  );
}
export function ShellHeader({
  firstName,
  cycleStartDay,
  home,
  head,
  status,
  search,
}: {
  firstName: string;
  cycleStartDay: number;
  home: boolean;
  head: PageHead;
  status: ReturnType<typeof useApi<SyncStatus>>;
  search: () => void;
}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  const header = cairoHeader(now, firstName, cycleStartDay);
  const title = home ? header.greeting : head.title;
  return (
    <header className="shell-header">
      <div>
        <div className="shell-line">
          <Eyebrow>{header.eyebrow}</Eyebrow>
          <Freshness status={status} now={now.getTime()} />
        </div>
        {title && <h1>{title}</h1>}
        {head.summary && <Summary>{head.summary}</Summary>}
      </div>
      <div className="shell-actions">
        <button className="secondary command-trigger" onClick={search}>
          <Search size={14} />
          Find an agent<kbd>Ctrl K</kbd>
        </button>
        <Link className="primary" to="/coaching?view=log">
          Log coaching
        </Link>
      </div>
    </header>
  );
}
export function CommandPalette({
  close,
  openAgent,
}: {
  close: () => void;
  openAgent: (code: string) => void;
}) {
  const [search, setSearch] = useState("");
  const agents = useApi<Omit<Agent, "fullName">[]>("/agents?scope=mine");
  const navigate = useNavigate();
  const { notify } = useShared();
  const matches = (s: string) =>
    s.toLowerCase().includes(search.trim().toLowerCase());
  const screens = [
    ...navigation,
    { to: "/styleguide", label: "Styleguide" },
    { to: "/attendance?view=trends", label: "Attendance trends" },
    { to: "/coaching?view=log", label: "Log coaching" },
  ].filter((item) => matches(item.label));
  const people =
    agents.data?.filter((agent) =>
      matches(
        `${agent.firstName} ${agent.code} ${agent.account2} ${departmentLabel(agent.account2)}`,
      ),
    ) ?? [];
  const go = (to: string) => {
    close();
    navigate(to);
  };
  return (
    <Modal title="Find an agent or screen" close={close}>
      <input
        autoFocus
        aria-label="Search commands"
        placeholder="Search people, screens, actions…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className="command-results">
        <Eyebrow>Screens &amp; actions</Eyebrow>
        {screens.map((item) => (
          <button key={item.label} onClick={() => go(item.to)}>
            {item.label}
            <span aria-hidden="true">↗</span>
          </button>
        ))}
        {matches("Copy EOD") && (
          <button
            onClick={() => {
              close();
              void copyEod()
                .then(() => notify("Report copied."))
                .catch((error) => notify("Could not copy. " + message(error)));
            }}
          >
            Copy EOD
            <span aria-hidden="true">⧉</span>
          </button>
        )}
        <Eyebrow>Your team</Eyebrow>
        {agents.error ? (
          <ErrorNotice retry={agents.reload}>{agents.error}</ErrorNotice>
        ) : !agents.data ? (
          <Loading />
        ) : (
          people.map((agent) => (
            <button
              key={agent.code}
              onClick={() => {
                close();
                openAgent(agent.code);
              }}
            >
              {agent.firstName}
              <span className="mono">{agent.code}</span>
            </button>
          ))
        )}
        {agents.data &&
          !people.length &&
          !screens.length &&
          !matches("Copy EOD") && <Empty>No matching people or screens.</Empty>}
      </div>
    </Modal>
  );
}
