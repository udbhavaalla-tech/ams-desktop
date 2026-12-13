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

const navigation = [
  { group: 'Focus', links: [{ label: 'Today', path: '/', icon: 'T' }, { label: 'Study Sessions', path: '/study', icon: 'S' }] },
  { group: 'Plan', links: [{ label: 'Calendar', path: '/calendar', icon: 'C' }, { label: 'Timetable', path: '/timetable', icon: 'W' }, { label: 'Tasks and Assignments', path: '/tasks', icon: 'A' }, { label: 'Reminders', path: '/reminders', icon: 'R' }] },
  { group: 'Learn', links: [{ label: 'Academics', path: '/academics', icon: 'L' }, { label: 'Analytics', path: '/analytics', icon: 'P' }, { label: 'Habit Tracker', path: '/habits', icon: 'H' }] },
  { group: 'Workspace', links: [{ label: 'AI Agents Corner', path: '/ai-agents', icon: 'AI' }, { label: 'Delegation & Review', path: '/delegation', icon: 'D' }, { label: 'Settings', path: '/settings', icon: '⚙' }] },
];

const pageNames: Record<string, string> = {
  '/': 'Today', '/academics': 'Academics', '/calendar': 'Calendar', '/timetable': 'Timetable',
  '/tasks': 'Tasks and Assignments', '/reminders': 'Reminders', '/habits': 'Habit Tracker',
  '/study': 'Study Sessions', '/analytics': 'Analytics', '/settings': 'Settings', '/ai-agents': 'AI Agents Corner', '/delegation': 'Delegation & Review',
};

function Layout() {
  const location = useLocation();
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem('ams-theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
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
          <div className="brand-mark">A</div>
          <div>
            <strong>AMS</strong>
            <span>Academic Manager</span>
          </div>
        </div>
        <nav aria-label="Main navigation">
          {navigation.map(({ group, links }) => (
            <div className="nav-group" key={group}>
              <span className="nav-group-label">{group}</span>
              {links.map(({ label, path, icon }) => (
                <NavLink
                  key={path}
                  to={path}
                  end={path === '/'}
                  title={label}
                  aria-label={label}
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                >
                  <span className="nav-icon" aria-hidden="true">{icon}</span>
                  <span className="nav-label">{label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-status">
          <span className="status-dot"></span>Local database
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="breadcrumb">AMS <span aria-hidden="true">/</span> {pageNames[location.pathname] || 'Workspace'}</div>
          <div className="top-actions">
            <span className="top-date">{new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date())}</span>
            <button
              className="ghost"
              title={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
              onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
            >
              {theme === 'light' ? 'Dark theme' : 'Light theme'}
            </button>
            <button
              className="icon-button"
              title="Send a test notification"
              aria-label="Send a test notification"
              onClick={() => void window.ams.notify('AMS Desktop', 'Notifications are active.')}
            >
              •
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
            <Route path="/analytics" element={<Analytics />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/ai-agents" element={<AIAgentsCorner />} />
            <Route path="/delegation" element={<TaskDelegation />} />
          </Routes>
        </div>
      </main>
    </div>
  );
}

export default function App() {
  const [status, setStatus] = useState<{ ready: boolean; error: string } | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.ams) {
      setStatus({
        ready: false,
        error:
          'Electron bridge unavailable. AMS must be launched through the Electron desktop process; the database is never accessed directly by the renderer.',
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
