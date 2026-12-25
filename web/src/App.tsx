import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BrowserRouter,
  Link,
  NavLink,
  Navigate,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import { Menu, Moon, Sun } from "lucide-react";
import {
  navigation,
  phoneBar,
  ShellHeader,
  CommandPalette,
} from "./components/Shell";
import { Styleguide } from "./views/Styleguide";
import { Home } from "./views/Home";
import { Attendance } from "./views/Attendance";
import { Team } from "./views/Team";
import { Coaching } from "./views/Coaching";
import { Quality } from "./views/Quality";
import { Queues } from "./views/Queues";
import { Schedule } from "./views/Schedule";
import { Reports } from "./views/Reports";
import { Kpi } from "./views/Kpi";
import { Modal, Toast } from "./components/design";
import { SharedContext, type PageHead } from "./v2/context";
import type { Scope, SyncStatus } from "../../server/src/api/dto";
import { api, useApi } from "./api";
import { ErrorNotice, Loading } from "./components/ui";
import { Login } from "./views/Login";
import { Discrepancies } from "./views/Discrepancies";
import { Agent } from "./views/Agent";
import { Settings } from "./views/Settings";

interface User {
  rosterName: string;
  firstName?: string;
  coachingCycleStartDay: number;
  alsoCover: string[];
  defaultScope: Scope;
}

function Dashboard({
  user,
  dark,
  toggle,
  logout,
}: {
  user: User;
  dark: boolean;
  toggle: () => void;
  logout: () => void;
}) {
  const scope: Scope = "mine";
  const [palette, setPalette] = useState(false);
  const [more, setMore] = useState(false);
  const [drawer, setDrawer] = useState<string | null>(null);
  const status = useApi<SyncStatus>("/sync/status");
  const location = useLocation();
  const openAgent = useCallback((code: string) => setDrawer(code), []);
  const closeAgent = useCallback(() => setDrawer(null), []);
  const [head, setHead] = useState<PageHead>({});
  const [revision, setRevision] = useState(0);
  const [toast, setToast] = useState<{ text: string; batch?: string }>({
    text: "",
  });
  const changed = useCallback(() => setRevision((value) => value + 1), []);
  const closeToast = useCallback(() => setToast({ text: "" }), []);
  const notify = useCallback(
    (text: string, batch?: string) => setToast({ text, batch }),
    [],
  );
  const batch = toast.batch;
  const undo = useMemo(
    () =>
      batch
        ? () =>
            void api("/v2/activity/undo", "POST", { batch })
              .then(() => {
                notify("Undone.");
                changed();
              })
              .catch((error) => notify(error.message))
        : undefined,
    [batch, changed, notify],
  );
  // A new successful run or a saved record reloads the open views.
  const synced = status.data
    ? Object.values(status.data.jobs)
        .map((job) => job.lastSuccessAt ?? "")
        .join()
    : "";
  const [firstSync, setFirstSync] = useState<string | null>(null);
  if (synced && firstSync === null) setFirstSync(synced);
  const version =
    (firstSync !== null && synced !== firstSync) || revision
      ? `${synced}#${revision}`
      : "";
  const shared = useMemo(
    () => ({
      setHead,
      version,
      changed,
      openAgent,
      notify,
    }),
    [version, changed, openAgent, notify],
  );
  const badges = useApi<{
    urgent: number;
    coachingDue: number;
    review: number;
  }>("/v2/counts");
  const reloadBadges = badges.reload;
  useEffect(() => {
    if (version) reloadBadges();
  }, [version, reloadBadges]);
  const badge: Record<string, number | undefined> = {
    Home: badges.data?.urgent,
    Coaching: badges.data?.coachingDue,
    Review: badges.data?.review,
  };
  const navName = (label: string) =>
    badge[label]
      ? `${label}, ${badge[label]} ${label === "Home" ? "urgent" : label === "Review" ? "open" : "coachings due"}`
      : label;
  useEffect(() => {
    const timer = window.setInterval(
      status.reload,
      status.data?.running ? 1200 : 12000,
    );
    return () => window.clearInterval(timer);
  }, [status.reload, status.data?.running]);
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPalette((value) => !value);
      }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, []);
  return (
    <SharedContext.Provider value={shared}>
      <div className="app-shell">
        <a className="skip-link" href="#main-content">
          Skip to content
        </a>
        <aside className="sidebar">
          <Link className="brand" to="/">
            <span>Floor</span>
            <i className="brand-dot" aria-hidden="true" />
          </Link>
          <div className="sidebar-main">
            <nav aria-label="Dashboard">
              {navigation.map(({ to, label, Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={to === "/"}
                  title={label}
                  className={({ isActive }) =>
                    (isActive ? "active" : "") +
                    (phoneBar.includes(label) ? "" : " not-on-phone")
                  }
                  aria-label={navName(label)}
                >
                  <Icon size={18} />
                  <span>{label}</span>
                  {!!badge[label] && (
                    <span
                      className={`nav-count ${label === "Home" ? "urgent" : ""}`}
                      aria-hidden="true"
                    >
                      {badge[label]}
                    </span>
                  )}
                </NavLink>
              ))}
              <button
                type="button"
                className={
                  "nav-more" +
                  (navigation.some(
                    ({ to, label }) =>
                      to === location.pathname && !phoneBar.includes(label),
                  )
                    ? " active"
                    : "")
                }
                onClick={() => setMore(true)}
              >
                <Menu size={18} />
                <span>More</span>
              </button>
            </nav>
          </div>
          <div className="sidebar-bottom">
            <div className="user">
              <span className="avatar">
                {(user.firstName ?? user.rosterName.split(/\s+/)[0])
                  .slice(0, 1)
                  .toUpperCase()}
              </span>
              <span className="user-name">
                {user.firstName ?? user.rosterName.split(/\s+/)[0]}
              </span>
            </div>
            <button
              className="icon-button theme-button"
              aria-label={
                dark ? "Switch to light theme" : "Switch to dark theme"
              }
              title={dark ? "Light theme" : "Dark theme"}
              onClick={toggle}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </div>
        </aside>
        <div className="workspace">
          <div className="shell-tools">
            <Link className="phone-brand" to="/">
              Floor
              <span aria-hidden="true" />
            </Link>
            <button
              className="icon-button theme-button"
              aria-label={
                dark ? "Switch to light theme" : "Switch to dark theme"
              }
              onClick={toggle}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </div>
          <main className="content" id="main-content">
            <ShellHeader
              firstName={user.firstName ?? user.rosterName.split(/\s+/)[0]}
              cycleStartDay={user.coachingCycleStartDay ?? 21}
              home={location.pathname === "/"}
              head={head}
              status={status}
              search={() => setPalette(true)}
            />
            {status.error && location.pathname !== "/settings" && (
              <ErrorNotice retry={status.reload}>{status.error}</ErrorNotice>
            )}
            <Routes>
              <Route path="/" element={<Home />} />
              <Route
                path="/discrepancies"
                element={<Discrepancies scope={scope} openAgent={openAgent} />}
              />
              <Route path="/agent/:code" element={<Agent />} />
              <Route path="/attendance" element={<Attendance />} />
              <Route path="/team" element={<Team />} />
              <Route path="/styleguide" element={<Styleguide />} />
              <Route path="/coaching" element={<Coaching />} />
              <Route path="/quality" element={<Quality />} />
              <Route path="/queues" element={<Queues />} />
              <Route path="/schedule" element={<Schedule />} />
              <Route path="/kpi" element={<Kpi />} />
              <Route path="/reports" element={<Reports />} />
              <Route
                path="/settings"
                element={
                  <Settings
                    status={status}
                    logout={logout}
                    dark={dark}
                    toggle={toggle}
                  />
                }
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </main>
        </div>
        {more && (
          <Modal title="More screens" close={() => setMore(false)}>
            <nav className="more-screens" aria-label="More screens">
              {navigation
                .filter(({ label }) => !phoneBar.includes(label))
                .map(({ to, label, Icon }) => (
                  <Link
                    key={to}
                    to={to}
                    aria-label={navName(label)}
                    onClick={() => setMore(false)}
                  >
                    <Icon size={18} />
                    {label}
                    {!!badge[label] && (
                      <span className="nav-count" aria-hidden="true">
                        {badge[label]}
                      </span>
                    )}
                  </Link>
                ))}
            </nav>
          </Modal>
        )}
        {palette && (
          <CommandPalette
            close={() => setPalette(false)}
            openAgent={openAgent}
          />
        )}
        {drawer && <Agent key={drawer} code={drawer} close={closeAgent} />}
        {toast.text && (
          <Toast close={closeToast} undo={undo}>
            {toast.text}
          </Toast>
        )}
      </div>
    </SharedContext.Provider>
  );
}
function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [dark, setDark] = useState(
    () => localStorage.getItem("dashboard-theme") === "dark",
  );
  const [authError, setAuthError] = useState("");
  const load = useCallback(() => {
    setAuthError("");
    api<User>("/me")
      .then(setUser)
      .catch((error) => {
        if (error.status !== 401) setAuthError(error.message);
        setUser(null);
      });
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    const handler = () => setUser(null);
    window.addEventListener("dashboard:signout", handler);
    return () => window.removeEventListener("dashboard:signout", handler);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("dashboard-theme", dark ? "dark" : "light");
  }, [dark]);
  const toggle = () => setDark((value) => !value);
  const logout = () => {
    void api("/logout", "POST")
      .then(() => setUser(null))
      .catch((error) => setAuthError(error.message));
  };
  if (user === undefined) return <Loading />;
  return (
    <BrowserRouter>
      {authError && <ErrorNotice retry={load}>{authError}</ErrorNotice>}
      {user ? (
        <Dashboard user={user} dark={dark} toggle={toggle} logout={logout} />
      ) : (
        <Login
          onLogin={() => {
            setAuthError("");
            load();
          }}
          dark={dark}
          toggle={toggle}
        />
      )}
    </BrowserRouter>
  );
}
export default App;
