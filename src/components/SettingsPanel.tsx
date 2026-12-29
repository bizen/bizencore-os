import { prepareAppReload } from '../lib/prepareAppReload';
import { BEFORE_LANGUAGE_CHANGE, locale, preference, setLanguage, t } from '../lib/i18n';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { SignedIn, SignedOut } from '@clerk/clerk-react';
import { useMutation, useQuery } from 'convex/react';
import { Bell, Cable, ChevronLeft, ChevronRight, Palette, Search, Settings2, Shield, Users, X } from 'lucide-react';
import { api } from '../../convex/_generated/api';
import { isCloudConfigured } from '../lib/cloudConfig';
import { isTimeZone } from '../lib/taskDates';
import type { Theme } from '../lib/theme';
import { saveMascotStyle, useMascotStyle } from '../lib/mascotStyle';
import { mcpClientName } from '../lib/mcpClientName';
import { initialPartnerInvite } from '../lib/partnerModel';
import { SETTINGS_PAGES, findSettingsPages, type SettingsPage } from '../lib/settingsNavigation';
import { PartnerSettings } from './PartnerSettings';
import { NotificationSettings } from './NotificationSettings';
import { AccountDeletionSetting } from './AccountDeletionSetting';
import { VpGrokBotSettings } from './task/LabelGrokBot';
import { MainBotPatrolSettings, NormsSettings } from './task/TaskWork';

function McpConnectionHistory() {
  const connections = useQuery(api.sync.listMcpConnections);

  if (connections === undefined) return <p className="settings-muted">{t('読み込み中…', 'Loading…')}</p>;
  if (connections === null) return <p className="settings-muted">{t('表示するにはサインインしてください。', 'Sign in to view this.')}</p>;
  if (connections.length === 0) {
    return <p className="settings-muted">{t('記録されたMCPの利用はまだありません。', 'No MCP activity recorded yet.')}</p>;
  }

  return (
    <ul className="settings-connections">
      {connections.map(({ clientId, clientName, lastUsedAt }) => {
        const displayName = mcpClientName(clientId, clientName);
        return (
          <li key={clientId} className="settings-connection">
            <div className="settings-connection-main">
              <strong>{displayName || clientId}</strong>
              <time dateTime={new Date(lastUsedAt).toISOString()}>
                {t('最終利用', 'Last used')} {new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(lastUsedAt)}
              </time>
            </div>
            {displayName !== clientId ? <code>{clientId}</code> : null}
          </li>
        );
      })}
    </ul>
  );
}

function TimeZoneSetting() {
  const preference = useQuery(api.sync.getTimeZone);
  const setTimeZone = useMutation(api.sync.setTimeZone);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const deviceTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const value = draft ?? preference?.timeZone ?? deviceTimeZone;
  const save = async (timeZone: string, automatic: boolean) => {
    if (!isTimeZone(timeZone)) { setError(t('有効な IANA タイムゾーンを入力してください。', 'Enter a valid IANA time zone.')); return; }
    setSaving(true);
    setError('');
    try {
      await setTimeZone({ timeZone, automatic });
      setDraft(null);
    } catch { setError(t('保存できませんでした。再試行してください。', 'Could not save. Try again.')); }
    finally { setSaving(false); }
  };

  return (
    <div className="settings-timezone">
      <div className="settings-timezone-controls">
        <input
          aria-label={t("タイムゾーン", 'Time zone')}
          value={value}
          onChange={(event) => setDraft(event.target.value)}
          spellCheck={false}
          placeholder="Australia/Melbourne"
        />
        <button type="button" disabled={saving || !isTimeZone(value)} onClick={() => void save(value, false)}>{t('保存', 'Save')}</button>
      </div>
      <div className="settings-timezone-foot">
        <span className="settings-muted">{preference?.automatic ? t('この端末と同期中', 'Using device time zone') : t('手動設定', 'Set manually')}</span>
        <button type="button" disabled={saving} onClick={() => void save(deviceTimeZone, true)}>{t('この端末に合わせる', 'Use device time zone')}</button>
      </div>
      {error ? <p role="alert" className="settings-error">{error}</p> : null}
    </div>
  );
}

const THEMES: { id: Theme; lines: string[] }[] = [
  { id: 'black', lines: [t('ミッドナイト', 'Midnight'), t('ブラック', 'Black')] },
  { id: 'original', lines: [t('ディープ', 'Deep'), t('ネイビー', 'Navy')] },
  { id: 'white', lines: [t('フロスト', 'Frost'), t('ホワイト', 'White')] },
];

const PAGE_ICONS = { general: Settings2, appearance: Palette, notifications: Bell, partner: Users, connections: Cable, account: Shield };

export function SettingsPanel({
  onClose,
  theme,
  onThemeChange,
}: {
  onClose: () => void;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
}) {
  const mascotStyle = useMascotStyle();
  const [viewport] = useState(() => window.matchMedia('(max-width: 700px)'));
  const [mobile, setMobile] = useState(viewport.matches);
  const [selection, setSelection] = useState<SettingsPage | null>(() =>
    initialPartnerInvite() ? 'partner' : null,
  );
  const [query, setQuery] = useState('');
  const panelRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const returnTo = useRef<{ button: HTMLButtonElement; scrollTop: number } | null>(null);
  const page = selection ?? 'general';
  const detail = mobile && selection !== null;
  const matches = findSettingsPages(query);
  const searching = !detail && Boolean(query.trim());
  const current = SETTINGS_PAGES.find((item) => item.id === page)!;

  useEffect(() => {
    const resize = () => setMobile(viewport.matches);
    viewport.addEventListener('change', resize);
    return () => viewport.removeEventListener('change', resize);
  }, [viewport]);

  useLayoutEffect(() => {
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.querySelector<HTMLButtonElement>('.settings-close')?.focus();
    return () => {
      document.body.style.overflow = overflow;
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  useLayoutEffect(() => {
    if (detail) {
      contentRef.current?.scrollTo({ top: 0 });
      contentRef.current?.querySelector<HTMLButtonElement>('.settings-back')?.focus();
    } else if (mobile && returnTo.current?.button.isConnected) {
      sidebarRef.current?.scrollTo({ top: returnTo.current.scrollTop });
      returnTo.current.button.focus({ preventScroll: true });
      returnTo.current = null;
    } else if (mobile || document.activeElement === document.body) {
      sidebarRef.current?.querySelector<HTMLButtonElement>('.settings-close')?.focus();
    }
  }, [detail, mobile]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const panel = panelRef.current;
      const active = document.activeElement;
      if (!panel || event.defaultPrevented || event.isComposing) return;
      // Sign-in dialogs rendered outside this panel manage their own focus.
      if (!panel.contains(active) && active !== document.body) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (detail) setSelection(null);
        else onClose();
      }
      if (event.key !== 'Tab') return;
      const controls = [
        ...panel.querySelectorAll<HTMLElement>(
          'button, a[href], input, select, textarea, summary, [tabindex]',
        ),
      ].filter(
        (element) =>
          element.tabIndex >= 0 &&
          !element.matches(':disabled') &&
          element.getClientRects().length > 0,
      );
      const first = controls[0],
        last = controls.at(-1);
      if (event.shiftKey && (active === first || active === document.body)) {
        event.preventDefault();
        last?.focus();
      } else if (
        !event.shiftKey &&
        (active === last || active === document.body)
      ) {
        event.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, detail]);

  const contents: Record<SettingsPage, ReactNode> = {
    general: (
      <>
        <section className="settings-section">
          <div className="settings-group settings-block settings-row settings-language">
            <label className="settings-row-copy" htmlFor="settings-language"><strong>{t('言語', 'Language')}</strong></label>
            <select
              id="settings-language"
              value={preference}
              onChange={event => {
                const next = event.target.value;
                if (next !== 'system' && next !== 'ja' && next !== 'en') return;
                const unsaved = document.querySelector('.todo-composer[data-draft]') ||
                  !window.dispatchEvent(new Event(BEFORE_LANGUAGE_CHANGE, { cancelable: true }));
                if (unsaved && !window.confirm(t('言語を切り替えると、入力途中のタスクや回答は失われます。続けますか？',
                  'Changing languages will discard unsaved tasks and replies. Continue?'))) return;
                if (!prepareAppReload()) return;
                if (!setLanguage(next)) {
                  window.alert(t('言語設定を保存できませんでした。端末の保存領域を確認してください。', 'Could not save your language. Check device storage.'));
                  return;
                }
                window.location.reload();
              }}
            >
              <option value="system">{t('端末に合わせる', 'Device language')}</option>
              <option lang="ja" value="ja">日本語</option>
              <option lang="en" value="en">English</option>
            </select>
          </div>
        </section>
        <section
          className="settings-section"
          aria-labelledby="settings-timezone-title"
        >
          <h3 id="settings-timezone-title">{t('タイムゾーン', 'Time zone')}</h3>
          <div className="settings-group settings-block">
            <p className="settings-muted">
              {t('「今日」の日付と時刻つきの期限に使用します。', 'Used for Today and timed deadlines.')}
            </p>
            {isCloudConfigured ? (
              <>
                <SignedIn>
                  <TimeZoneSetting />
                </SignedIn>
                <SignedOut>
                  <p className="settings-muted">
                    {t('保存するにはサインインしてください。', 'Sign in to save changes.')}
                  </p>
                </SignedOut>
              </>
            ) : (
              <p className="settings-muted">
                {t('クラウド接続が設定されていません。', 'Cloud sync is not configured.')}
              </p>
            )}
          </div>
        </section>
      </>
    ),
    appearance: (
      <>
        <section
          className="settings-section"
          aria-labelledby="settings-theme-title"
        >
          <h3 id="settings-theme-title">{t('表示', 'Display')}</h3>
          <div className="settings-group settings-block">
            <div className="settings-row settings-theme-row">
              <div className="settings-row-copy">
                <strong>{t('テーマ', 'Theme')}</strong>
                <span className="settings-muted">
                  {t('この端末の画面の配色を選びます。', 'Choose a color scheme for this device.')}
                </span>
              </div>
              <div className="theme-switch" role="radiogroup" aria-label={t("外観", 'Appearance')}>
                {THEMES.map((option, index) => (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-label={option.lines.join(t('', ' '))}
                    aria-checked={theme === option.id}
                    tabIndex={theme === option.id ? 0 : -1}
                    className={`theme-option${theme === option.id ? ' is-selected' : ''}`}
                    onClick={() => onThemeChange(option.id)}
                    onKeyDown={(event) => {
                      const step =
                        event.key === 'ArrowRight' || event.key === 'ArrowDown'
                          ? 1
                          : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
                            ? -1
                            : 0;
                      if (!step) return;
                      event.preventDefault();
                      const next =
                        (index + step + THEMES.length) % THEMES.length;
                      onThemeChange(THEMES[next].id);
                      const buttons =
                        event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                          '[role="radio"]',
                        );
                      buttons?.[next]?.focus();
                    }}
                  >
                    <span
                      className={`theme-swatch theme-swatch--${option.id}`}
                      aria-hidden="true"
                    />
                    <span className="theme-option-name">
                      {option.lines.map((line) => (
                        <span key={line}>{line}</span>
                      ))}
                    </span>
                  </button>
                ))}
              </div>
            </div>
            <div className="settings-row settings-mascot-style">
              <label
                className="settings-row-copy"
                htmlFor="settings-mascot-style"
              >
                <strong>{t('チルノのスタイル', 'Cirno’s style')}</strong>
                <span
                  className="settings-muted"
                  id="settings-mascot-description"
                >
                  {t('チルノの見た目を切り替えます。', 'Change how Cirno looks.')}
                </span>
              </label>
              <select
                id="settings-mascot-style"
                aria-label={t("チルノのスタイル", 'Cirno’s style')}
                aria-describedby="settings-mascot-description"
                value={mascotStyle}
                onChange={(event) =>
                  saveMascotStyle(
                    event.target.value === 'flat' ? 'flat' : 'matte',
                  )
                }
              >
                <option value="matte">{t('マット（標準）', 'Matte (default)')}</option>
                <option value="flat">{t('フラット', 'Flat')}</option>
              </select>
            </div>
          </div>
        </section>
      </>
    ),
    notifications: (
      <>
        <section
          className="settings-section"
          aria-labelledby="settings-notifications-title"
        >
          <h3 id="settings-notifications-title">{t('この端末', 'This device')}</h3>
          <div className="settings-group settings-block">
            {isCloudConfigured ? (
              <>
                <SignedIn>
                  <NotificationSettings />
                </SignedIn>
                <SignedOut>
                  <p className="settings-muted">
                    {t('通知にはサインインが必要です。', 'Sign in to receive notifications.')}
                  </p>
                </SignedOut>
              </>
            ) : (
              <p className="settings-muted">{t('通知にはクラウド接続が必要です。', 'Notifications require a cloud connection.')}</p>
            )}
          </div>
        </section>
      </>
    ),
    partner: (
      <>
        <section
          className="settings-section"
          aria-labelledby="settings-partner-title"
        >
          <h3 id="settings-partner-title">{t('共有設定', 'Sharing')}</h3>
          <div className="settings-group settings-block">
            <PartnerSettings />
          </div>
        </section>
      </>
    ),
    connections: (
      <>
        <section
          className="settings-section"
          aria-labelledby="settings-vp-title"
        >
          <h3 id="settings-vp-title">VP（Grok Bot）</h3>
          <div className="settings-group settings-block">
            <VpGrokBotSettings />
          </div>
        </section>
        <MainBotPatrolSettings />
        <section
          className="settings-section"
          aria-labelledby="settings-norms-title"
        >
          <h3 id="settings-norms-title">{t('規範（Botの判断基準）', 'Bot guidelines')}</h3>
          <div className="settings-group settings-block">
            {isCloudConfigured ? (
              <>
                <SignedIn>
                  <NormsSettings />
                </SignedIn>
                <SignedOut>
                  <p className="settings-muted">
                    {t('表示するにはサインインしてください。', 'Sign in to view this.')}
                  </p>
                </SignedOut>
              </>
            ) : (
              <p className="settings-muted">
                {t('クラウド接続が設定されていません。', 'Cloud sync is not configured.')}
              </p>
            )}
          </div>
        </section>
        <section
          className="settings-section"
          aria-labelledby="settings-mcp-title"
        >
          <h3 id="settings-mcp-title">{t('MCP接続履歴', 'MCP connection history')}</h3>
          <div className="settings-group settings-block">
            <p className="settings-muted">
              {t('このアカウントでMCPツールを利用した接続元と、その最終利用日時です。現在の認可・トークンの有効性は確認できません。記録開始前の利用は表示されません。', 'Clients that used MCP tools on this account and their most recent activity. This history does not show authorization or token validity. Earlier activity is unavailable.')}
            </p>
            {isCloudConfigured ? (
              <>
                <SignedIn>
                  <McpConnectionHistory />
                </SignedIn>
                <SignedOut>
                  <p className="settings-muted">
                    {t('表示するにはサインインしてください。', 'Sign in to view this.')}
                  </p>
                </SignedOut>
              </>
            ) : (
              <p className="settings-muted">
                {t('クラウド接続が設定されていません。', 'Cloud sync is not configured.')}
              </p>
            )}
          </div>
        </section>
      </>
    ),
    account: (
      <>
        <section
          className="settings-section"
          aria-labelledby="settings-account-delete-title"
        >
          <h3 id="settings-account-delete-title">{t('アカウント削除', 'Delete account')}</h3>
          <div className="settings-group settings-block">
            {isCloudConfigured ? (
              <>
                <SignedIn>
                  <AccountDeletionSetting />
                </SignedIn>
                <SignedOut>
                  <p className="settings-muted">
                    {t('削除するにはサインインしてください。', 'Sign in to delete your account.')}
                  </p>
                </SignedOut>
              </>
            ) : (
              <p className="settings-muted">
                {t('クラウド接続が設定されていません。', 'Cloud sync is not configured.')}
              </p>
            )}
          </div>
        </section>
      </>
    ),
  };

  const closeButton = (
    <button
      type="button"
      className="settings-close"
      onClick={onClose}
      aria-label={t('閉じる', 'Close')}
      title={t('閉じる', 'Close')}
    >
      <X size={20} aria-hidden />
    </button>
  );
  const empty = searching && matches.length === 0 && (
    <div className="settings-empty">
      <Search size={26} aria-hidden />
      <p>{t('一致する設定がありません。', 'No matching settings.')}</p>
      <button type="button" className="ghost-btn" onClick={() => setQuery('')}>
        {t('検索をクリア', 'Clear search')}
      </button>
    </div>
  );

  return (
    <div
      id="app-settings-panel"
      className="help-backdrop settings-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t("設定", 'Settings')}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="settings-panel" ref={panelRef} data-detail={detail || undefined}>
        <aside className="settings-sidebar" ref={sidebarRef} aria-label={t("設定のカテゴリ", 'Settings categories')}>
          <div className="settings-head">
            <h2>{t('設定', 'Settings')}</h2>
            {!detail && closeButton}
          </div>
          <div className="settings-search">
            <Search size={16} aria-hidden />
            <input
              type="search"
              aria-label={t("設定を検索", 'Search settings')}
              placeholder={t("設定を検索", 'Search settings')}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                contentRef.current?.scrollTo({ top: 0 });
              }}
            />
            {query ? (
              <button
                type="button"
                aria-label={t("検索をクリア", 'Clear search')}
                onClick={() => setQuery('')}
              >
                <X size={14} aria-hidden />
              </button>
            ) : null}
          </div>
          <nav className="settings-nav" aria-label={t("設定カテゴリ", 'Settings categories')}>
            {matches.map((item) => {
              const Icon = PAGE_ICONS[item.id];
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={
                    !mobile && !searching && page === item.id ? 'page' : undefined
                  }
                  aria-controls={`settings-page-${item.id}`}
                  onClick={(event) => {
                    setSelection(item.id);
                    returnTo.current = {
                      button: event.currentTarget,
                      scrollTop: sidebarRef.current?.scrollTop ?? 0,
                    };
                    if (!mobile) {
                      setQuery('');
                      contentRef.current?.scrollTo({ top: 0 });
                    }
                  }}
                >
                  <Icon size={21} aria-hidden />
                  <span className="settings-nav-copy">
                    <span>{item.label}</span>
                    <span className="settings-summary" aria-hidden>{item.summary}</span>
                  </span>
                  <ChevronRight className="settings-chevron" size={18} aria-hidden />
                </button>
              );
            })}
          </nav>
          {mobile && empty}
        </aside>
        <div
          className="settings-content"
          ref={contentRef}
          aria-labelledby="settings-current-title"
        >
          {mobile ? (
            <header className="settings-mobile-header">
              <button
                type="button"
                className="settings-back"
                aria-label={t('戻る', 'Back')}
                onClick={() => setSelection(null)}
              >
                <ChevronLeft size={24} aria-hidden />
              </button>
              <h2 id="settings-current-title">{current.label}</h2>
              {detail && closeButton}
            </header>
          ) : (
            <header className="settings-page-heading">
              <h2 id="settings-current-title">
                {searching ? t('検索結果', 'Search results') : current.label}
              </h2>
              <p className="settings-muted">
                {searching
                  ? t(`「${query.trim()}」に一致するカテゴリ：${matches.length}件`, `Categories matching “${query.trim()}” (${matches.length})`)
                  : current.description}
              </p>
            </header>
          )}
          {!mobile && empty}
          {SETTINGS_PAGES.map((item) => (
            <div
              key={item.id}
              className="settings-page"
              id={`settings-page-${item.id}`}
              role="region"
              aria-label={item.label}
              hidden={
                searching
                  ? !matches.some((match) => match.id === item.id)
                  : page !== item.id
              }
            >
              {contents[item.id]}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
