import { useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Settings2 } from 'lucide-react';
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AppHeaderAuth } from './components/AppHeaderAuth';
import { Mascot } from './components/Mascot';
import { SplashScreen } from './components/SplashScreen';
import { SettingsPanel } from './components/SettingsPanel';
import { SyncBridge } from './components/SyncBridge';
import { isCloudConfigured } from './lib/cloudConfig';
import { CountPage } from './pages/CountPage';
import { TaskNotificationBridge } from './components/TaskNotificationBridge';
import { TasksPage } from './pages/TasksPage';
import { TaskActionPage } from './pages/TaskActionPage';
import { GrokBotAuthorizePage } from './pages/GrokBotAuthorizePage';
import { grokBotOAuthPath } from './lib/grokBotOAuth';
import { applyTheme, readTheme, saveTheme, type Theme } from './lib/theme';
import { Brand } from './components/Brand';
import { AppUpdateButton } from './components/AppUpdateButton';
import { DesktopUpdateButton } from './components/DesktopUpdateButton';
import { initialPartnerInvite } from './lib/partnerModel';
import { AccountDeletionBoundary } from './components/AccountDeletionBoundary';
import { DesktopHeaderContext } from './lib/desktopHeader';
import { TaskScrollRail } from './components/TaskScrollRail';
import { TaskWorkInbox, TaskWorkInboxLink } from './components/task/TaskWork';
import { notificationDesktop } from './lib/notificationClient';

const SPLASH_VISIBLE_MS = 1100;
const SPLASH_FADE_MS = 450;

/** ⌘K / Ctrl+K で tasks と count を行き来する */
function usePageSwitchShortcut(onSwitch?: () => void) {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (!(event.metaKey || event.ctrlKey) || event.code !== 'KeyK') return;
      event.preventDefault();
      onSwitch?.();
      navigate(location.pathname.startsWith('/count') ? '/' : '/count');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navigate, location.pathname, onSwitch]);
}

export default function App({ desktop = false }: { desktop?: boolean }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [listMode, setListMode] = useState(() => {
    try {
      const saved = localStorage.getItem('bizencore.taskLayout');
      return saved ? saved === 'list' : !desktop;
    } catch { return !desktop; }
  });
  const switchLayout = () => {
    setListMode(!listMode);
    try { localStorage.setItem('bizencore.taskLayout', listMode ? 'editor' : 'list'); }
    catch { /* The choice still works in this window. */ }
    window.scrollTo(0, 0);
  };
  const showingList = listMode && location.pathname === '/';
  const taskScroll = !desktop && location.pathname === '/' && !listMode;
  const confirmingTaskAction = location.pathname.startsWith('/task-actions/') || location.pathname === grokBotOAuthPath;
  const desktopHeader = useContext(DesktopHeaderContext);
  const headerHost = desktopHeader?.host;
  const [splashState, setSplashState] = useState<'visible' | 'fading' | 'gone'>(showingList ? 'gone' : 'visible');
  const [settingsOpen, setSettingsOpen] = useState(() => Boolean(initialPartnerInvite()));
  const [theme, setTheme] = useState<Theme>(readTheme);
  usePageSwitchShortcut(desktop ? desktopHeader?.showTasks : undefined);

  useEffect(() => notificationDesktop()?.onOpenInbox?.(() => {
    desktopHeader?.showTasks();
    navigate('/inbox');
  }), [desktopHeader, navigate]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== 'bizencore.theme') return;
      const next = readTheme();
      setTheme(next);
      applyTheme(next);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const changeTheme = (next: Theme) => {
    setTheme(next);
    saveTheme(next);
  };

  useEffect(() => {
    const fadeTimer = setTimeout(() => setSplashState(state => state === 'visible' ? 'fading' : state), SPLASH_VISIBLE_MS);
    const goneTimer = setTimeout(
      () => setSplashState('gone'),
      SPLASH_VISIBLE_MS + SPLASH_FADE_MS
    );
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(goneTimer);
    };
  }, []);

  const header = (
    <header className="app-header">
      <Brand desktop={desktop} />
      <div className="app-header-end">
        <nav className="app-nav">
          <TaskWorkInboxLink onClick={desktop ? desktopHeader?.showTasks : undefined} />
          <NavLink to="/" end onClick={desktop ? desktopHeader?.showTasks : undefined} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
            tasks
          </NavLink>
          <NavLink to="/count" onClick={desktop ? desktopHeader?.showTasks : undefined} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
            count
          </NavLink>
        </nav>
        <div className="app-header-tools">
          {desktop ? <DesktopUpdateButton /> : <AppUpdateButton />}
          <button
            type="button"
            className="app-settings-btn"
            onClick={() => setSettingsOpen((open) => !open)}
            aria-label="設定"
            title="設定"
            aria-expanded={settingsOpen}
            aria-controls="app-settings-panel"
          >
            <Settings2 size={17} aria-hidden />
          </button>
        </div>
        {isCloudConfigured ? (
          <div className="app-header-auth">
            <AppHeaderAuth />
          </div>
        ) : null}
      </div>
    </header>
  );

  return (
    <>
      {!showingList && splashState !== 'gone' && <SplashScreen fadingOut={splashState === 'fading'} desktop={desktop} />}

      <AccountDeletionBoundary>
      {confirmingTaskAction ? null : <><SyncBridge /><TaskNotificationBridge /></>}

      <div className={`app-shell${taskScroll ? ' app-shell--task-scroll' : ''}${showingList ? ' app-shell--todo' : ''}`}>
        {desktop && headerHost ? createPortal(header, headerHost) : showingList && !desktop ? null : header}

        <main className="app-main" id="task-scroll-content">
          <Routes>
            <Route path="/" element={<TasksPage layout={{ listMode, switchLayout, desktop, openSettings: () => setSettingsOpen(true) }} />} />
            <Route path="/count" element={<CountPage />} />
            <Route path="/inbox" element={<TaskWorkInbox />} />
            <Route path="/task-actions/:requestId" element={<TaskActionPage />} />
            <Route path={grokBotOAuthPath} element={<GrokBotAuthorizePage />} />
            <Route path="/tasks/*" element={<Navigate to="/" replace />} />
            <Route path="/plan/*" element={<Navigate to="/" replace />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
        {taskScroll ? <TaskScrollRail controls="task-scroll-content" /> : null}

        {!confirmingTaskAction && !showingList ? <Mascot key={location.pathname === '/' ? 'tasks' : 'count'} handoff={location.pathname === '/'} /> : null}
        {settingsOpen ? <SettingsPanel onClose={() => setSettingsOpen(false)} theme={theme} onThemeChange={changeTheme} /> : null}
      </div>
      </AccountDeletionBoundary>
    </>
  );
}
