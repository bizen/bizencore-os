import { t } from '../lib/i18n';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useAuth, useClerk } from '@clerk/clerk-react';
import { useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { isCloudConfigured } from '../lib/cloudConfig';
import { ACCOUNT_DELETION_EVENT, clearDeletedAccountCache, deletionKey, deletionRemembered, rememberAccountDeletion } from '../lib/accountDeletion';

export function AccountDeletionBoundary({ children }: { children: ReactNode }) {
  return isCloudConfigured ? <CloudBoundary>{children}</CloudBoundary> : children;
}

function TerminalLaunch({ loading }: { loading: boolean }) {
  const mark = useRef<SVGCircleElement>(null);
  const [visible, setVisible] = useState(loading);
  const [slow, setSlow] = useState(false);
  if (loading && !visible) {
    setVisible(true);
    setSlow(false);
  }

  useEffect(() => {
    if (!loading) return;
    const timer = window.setTimeout(() => setSlow(true), 8000);
    return () => window.clearTimeout(timer);
  }, [loading]);

  useLayoutEffect(() => {
    const ring = mark.current;
    if (loading || !ring) return;
    const target = document.querySelector('.todo-header .todo-mark');
    const destination = target?.getBoundingClientRect();
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const finish = () => setVisible(false);
    if (!target || !destination?.width || destination.top < 0 || reduced.matches) {
      finish();
      return;
    }

    // The SVG bounds follow the stroke centerline. Match it to the middle of the header border.
    const border = parseFloat(getComputedStyle(target).borderTopWidth);
    const start = ring.getBoundingClientRect();
    const x = destination.left + destination.width / 2 - start.left - start.width / 2;
    const y = destination.top + destination.height / 2 - start.top - start.height / 2;
    const flight = ring.animate([
      { transform: 'translate(0px, 0px) scale(1)' },
      { transform: `translate(${x}px, ${y}px) scale(${(destination.width - border) / start.width})`, strokeWidth: border },
    ], { duration: 540, easing: 'cubic-bezier(.48,.02,.18,1)', fill: 'forwards' });
    void flight.finished.then(finish, () => {});
    window.addEventListener('resize', finish);
    window.addEventListener('scroll', finish);
    reduced.addEventListener('change', finish);
    return () => {
      flight.cancel();
      window.removeEventListener('resize', finish);
      window.removeEventListener('scroll', finish);
      reduced.removeEventListener('change', finish);
    };
  }, [loading, visible]);

  if (!visible) return null;
  return (
    <div className="terminal-launch" data-arriving={!loading || undefined} aria-hidden={!loading}>
      <div className="launch-brand" role="status" aria-label={t('Terminalを読み込み中', 'Loading Terminal')}>
        <svg viewBox="0 0 112 76" width="112" height="76" aria-hidden="true">
          <g>
            <circle cx="30" cy="38" r="20" opacity=".22" />
            <circle cx="44" cy="38" r="26" opacity=".48" />
          </g>
          <circle ref={mark} className="launch-mark" cx="58" cy="38" r="32" vectorEffect="non-scaling-stroke" />
        </svg>
        <span className="launch-name">Terminal</span>
      </div>
      {loading && slow && <div className="launch-retry">
        <p role="status">{t('接続に時間がかかっています', 'Taking longer than usual to connect')}</p>
        <button type="button" onClick={() => window.location.reload()}>{t('再読み込み', 'Reload')}</button>
      </div>}
    </div>
  );
}

function CloudBoundary({ children }: { children: ReactNode }) {
  const { isLoaded, userId, sessionId } = useAuth();
  const { signOut } = useClerk();
  const status = useQuery(api.accountDeletion.status, userId ? {} : 'skip');
  const [localUserId, setLocalUserId] = useState<string | null>(null);
  const [cacheError, setCacheError] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  const deleting = Boolean(userId && (localUserId === userId || deletionRemembered(userId) ||
    (status?.userId === userId && status.phase !== 'active')));

  useLayoutEffect(() => {
    const onAccepted = (event: Event) => setLocalUserId((event as CustomEvent<string>).detail);
    const onStorage = (event: StorageEvent) => {
      if (userId && event.key === deletionKey(userId) && event.newValue === 'accepted') setLocalUserId(userId);
    };
    window.addEventListener(ACCOUNT_DELETION_EVENT, onAccepted);
    window.addEventListener('storage', onStorage);
    return () => { window.removeEventListener(ACCOUNT_DELETION_EVENT, onAccepted); window.removeEventListener('storage', onStorage); };
  }, [userId]);

  useLayoutEffect(() => {
    if (!deleting || !userId) return;
    const cleared = clearDeletedAccountCache(userId);
    let active = true;
    queueMicrotask(() => { if (active) setCacheError(!cleared); });
    if (!deletionRemembered(userId)) rememberAccountDeletion(userId);
    return () => { active = false; };
  }, [deleting, userId]);

  const loading = isLoaded === false || (!!userId && status === undefined && !deleting);
  if (loading || !deleting) return <>
    <TerminalLaunch loading={loading} />
    {!loading && children}
  </>;
  const complete = status?.userId === userId && status.phase === 'complete';
  return (
    <main className="account-deletion-status" aria-live="polite">
      <h1>{complete ? t('アカウントを削除しました', 'Account deleted') : t('アカウント削除を受け付けました', 'Account deletion requested')}</h1>
      <p>{complete ? t('サーバーの保存データと認証アカウントの削除が完了しました。', 'Your server data and sign-in account have been deleted.') : t('サーバーで削除を進めています。この画面を閉じても処理は続きます。', 'Deletion is in progress. You can close this page.')}</p>
      <p>{t('このブラウザの共通のタスク・保存テキストは残っています。', 'Shared tasks and saved text remain in this browser.')}</p>
      {status?.retrying ? <p>{t('通信エラーのため自動で再試行しています。', 'Connection lost. Retrying automatically.')}</p> : null}
      {cacheError ? <p role="alert">{t('このアカウント専用の端末データを一部消去できませんでした。', 'Some account data could not be cleared from this device.')}</p> : null}
      <button type="button" onClick={() => { void signOut({ sessionId: sessionId ?? undefined, redirectUrl: '/' }).catch(() => setSignOutError(true)); }}>{t('サインアウト', 'Sign out')}</button>
      {signOutError ? <p role="alert">{t('サインアウトできませんでした。再度お試しください。', 'Could not sign out. Please try again.')}</p> : null}
    </main>
  );
}
