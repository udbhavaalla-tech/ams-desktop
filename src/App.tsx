import { useEffect, useState } from 'react';
import { NavLink, Route, Routes, useLocation } from 'react-router-dom';
import Dashboard from './pages/Dashboard';
import Academics from './pages/Academics';
import Calendar from './pages/Calendar';
import Timetable from './pages/Timetable';
import Tasks from './pages/Tasks';
import Reminders from './pages/Reminders';
import Habits from './pages/Habits';
import StudySessions from './pages/StudySessions';
import Analytics from './pages/Analytics';
import Settings from './pages/Settings';
import AIAgentsCorner from './pages/AIAgentsCorner';
import TaskDelegation from './pages/TaskDelegation';
import StudyPlanner from './pages/StudyPlanner';

type NavigationLink = { label: string; short: string; path: string; icon: string };
type NavigationGroup = { group: string; links: NavigationLink[] };

const navigation: NavigationGroup[] = [
  { group: 'Focus', links: [
    { label: 'Today', short: 'Home', path: '/', icon: 'dashboard' },
    { label: 'Study Sessions', short: 'Focus', path: '/study', icon: 'study' },
  ] },
  { group: 'Plan', links: [
    { label: 'Adaptive Study Planner', short: 'Planner', path: '/planner', icon: 'study' },
    { label: 'Calendar', short: 'Calendar', path: '/calendar', icon: 'calendar' },
    { label: 'Timetable', short: 'Timetable', path: '/timetable', icon: 'timetable' },
    { label: 'Tasks and Assignments', short: 'Tasks', path: '/tasks', icon: 'tasks' },
    { label: 'Reminders', short: 'Reminders', path: '/reminders', icon: 'reminders' },
  ] },
  { group: 'Learn', links: [
    { label: 'Academics', short: 'Study plan', path: '/academics', icon: 'academics' },
    { label: 'Analytics', short: 'Insights', path: '/analytics', icon: 'analytics' },
    { label: 'Habit Tracker', short: 'Habits', path: '/habits', icon: 'habits' },
  ] },
  { group: 'Workspace', links: [
    { label: 'AI Command Centre', short: 'Agents', path: '/ai-agents', icon: 'agents' },
    { label: 'Delegation & Review', short: 'Delegation', path: '/delegation', icon: 'delegation' },
    { label: 'Settings', short: 'Settings', path: '/settings', icon: 'settings' },
  ] },
];

const iconPaths: Record<string, string[]> = {
  dashboard: ['M3.5 3.5h7v7h-7z', 'M13.5 3.5h7v7h-7z', 'M13.5 13.5h7v7h-7z', 'M3.5 13.5h7v7h-7z'],
  academics: ['M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22z', 'M4 5.5v14A2.5 2.5 0 0 1 6.5 17H20', 'M8 7h8'],
  calendar: ['M4 5h16a1 1 0 0 1 1 1v14H3V6a1 1 0 0 1 1-1z', 'M7 3v4', 'M17 3v4', 'M3 10h18'],
  timetable: ['M4 5h16', 'M4 12h16', 'M4 19h16', 'M8 3v4', 'M15 10v4', 'M11 17v4'],
  tasks: ['M8 5h12v16H4V5h2', 'M8 3h8v4H8z', 'm8 13 2 2 4-4', 'M16 14h2'],
  delegation: ['M7 7h.01', 'M17 7h.01', 'M12 17h.01', 'M7 7l5 10 5-10', 'M7 7h10'],
  reminders: ['M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9', 'M10 21h4'],
  habits: ['M4 18V6', 'M4 18h16', 'm7 14 3-4 3 2 5-6', 'm16 6h2v2'],
  study: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'm10 8 6 4-6 4z'],
  agents: ['m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z', 'm19 15 .9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z'],
  analytics: ['M4 19V5', 'M4 19h17', 'M8 16v-4', 'M13 16V8', 'M18 16V5'],
  settings: ['M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z', 'M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-1.7 2.9-.2-.1a1.7 1.7 0 0 0-1.8.2l-.2.1h-3.4l-.1-.2a1.7 1.7 0 0 0-1.5-1l-.2-.1-2.9-1.7.1-.2a1.7 1.7 0 0 0-.2-1.8l-.1-.2v-3.4l.2-.1a1.7 1.7 0 0 0 1-1.5l.1-.2 1.7-2.9.2.1a1.7 1.7 0 0 0 1.8-.2l.2-.1h3.4l.1.2a1.7 1.7 0 0 0 1.5 1l.2.1 2.9 1.7-.1.2a1.7 1.7 0 0 0 .2 1.8l.1.2v3.4z'],
};

function RouteIcon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {(iconPaths[name] || []).map((path) => <path key={path} d={path} />)}
    </svg>
  );
}

function Layout() {
  const location = useLocation();
  const currentPage = navigation.flatMap((section) => section.links).find((item) => item.path === location.pathname) || navigation[0].links[0];
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem('ams-theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('ams-theme', theme); } catch { /* Keep the in-memory preference for this session. */ }
  }, [theme]);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">A</div>
          <div className="brand-copy">
            <strong>AMS</strong>
            <span>Academic workspace</span>
          </div>
        </div>
        <nav aria-label="Main navigation">
          {navigation.map(({ group, links }) => (
            <div className="nav-group" key={group}>
              <span className="nav-group-label">{group}</span>
              {links.map(({ label, short, path, icon }) => (
                <NavLink
                  key={path}
                  to={path}
                  end={path === '/'}
                  title={label}
                  aria-label={label}
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                >
                  <RouteIcon name={icon} />
                  <span className="nav-label">{label}</span>
                  <span className="nav-short">{short}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-status">
          <span className="status-dot"></span>
          Private, local workspace
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="topbar-context">
            <span className="breadcrumb">AMS / Workspace</span>
            <strong>{currentPage.label}</strong>
          </div>
          <div className="top-actions">
            <span className="local-badge"><span className="status-dot" />Local-first</span>
            <span className="top-date">{new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date())}</span>
            <button
              type="button"
              className="ghost"
              title={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
              onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
            >
              {theme === 'light' ? 'Dark theme' : 'Light theme'}
            </button>
            <button
              className="icon-button"
              type="button"
              aria-label="Send a test desktop notification"
              title="Test desktop notification"
              onClick={() => void window.ams.notify('AMS Desktop', 'Notifications are active.')}
            >
              <RouteIcon name="reminders" size={16} />
            </button>
          </div>
        </header>
        <div className="content">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/academics" element={<Academics />} />
            <Route path="/calendar" element={<Calendar />} />
            <Route path="/timetable" element={<Timetable />} />
            <Route path="/tasks" element={<Tasks />} />
            <Route path="/reminders" element={<Reminders />} />
            <Route path="/habits" element={<Habits />} />
            <Route path="/study" element={<StudySessions />} />
            <Route path="/planner" element={<StudyPlanner />} />
            <Route path="/analytics" element={<Analytics />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/ai-agents" element={<AIAgentsCorner />} />
            <Route path="/delegation" element={<TaskDelegation />} />
          </Routes>
        </div>
      </main>
      <div className="quick-actions" role="group" aria-label="Quick navigation">
        <NavLink className="quick-action" to="/tasks" title="Open tasks and assignments">
          <RouteIcon name="tasks" />
          <span>Tasks</span>
        </NavLink>
        <NavLink className="quick-action focus-action" to="/study" title="Open study session controls">
          <RouteIcon name="study" />
          <span>Focus</span>
        </NavLink>
      </div>
    </div>
  );
}

export default function App() {
  const [status, setStatus] = useState<{ ready: boolean; error: string } | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.ams) {
      setStatus({
        ready: false,
        error: 'Electron bridge unavailable. AMS must be launched through the Electron desktop process; the database is never accessed directly by the renderer.',
      });
      return;
    }
    void window.ams
      .getStatus()
      .then(setStatus)
      .catch((error) =>
        setStatus({
          ready: false,
          error: error instanceof Error ? error.message : 'Could not verify database startup.',
        }),
      );
  }, []);

  if (!status) {
    return (
      <div className="boot-state">
        <div className="loading">Initializing local database...</div>
      </div>
    );
  }

  if (!status.ready) {
    return (
      <div className="boot-state">
        <section className="boot-error">
          <div className="empty-icon">!</div>
          <h1>AMS could not start safely</h1>
          <p>{status.error}</p>
          <p>
            Close AMS, verify access to the application data folder, then relaunch. If the problem persists,
            restore from a verified SQLite backup.
          </p>
          <button className="primary" onClick={() => window.location.reload()}>
            Retry startup
          </button>
        </section>
      </div>
    );
  }

  return <Layout />;
}
