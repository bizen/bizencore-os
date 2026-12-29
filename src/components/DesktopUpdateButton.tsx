import { language, t } from '../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { prepareAppReload } from '../lib/prepareAppReload';

type UpdateBridge = {
  checkUpdate?: () => Promise<{ version: string } | null>;
  openUpdate?: () => Promise<void>;
  downloadUpdate?: () => Promise<{ version: string }>;
  installUpdate?: () => Promise<boolean>;
  onUpdateProgress?: (callback: (percent: number) => void) => () => void;
};
const updateBridge = () => (window as Window & { bizencoreDesktop?: UpdateBridge }).bizencoreDesktop;
type UpdateState = { version: string | null; stage: 'available' | 'downloading' | 'ready' | 'installing'; percent: number };

const installErrors = new Map([
  ['更新用の空き容量が不足しています。空きを確保して再試行してください。', 'Free up space and try updating again.'],
  ['アプリの保存先に書き込めません。書き込み可能なApplicationsフォルダへ移動してください。', 'Move the app to a writable Applications folder and try again.'],
  ['macOSの一時隔離場所から起動しているため更新できません。アプリを終了し、Applicationsの本体から開き直してください。', 'macOS launched the app in quarantine. Quit and reopen it from Applications.'],
  ['更新の準備状態が失われました。アプリを開き直して新版を取得してください。', 'Reopen the app and download the update again.'],
  ['更新用ヘルパーを起動できませんでした。更新ログを確認してください。', 'Couldn’t start the update helper. Check the update log.'],
  ['更新処理を完了できませんでした。原因は更新ログ（desktop-update.log）に記録しました。', 'Couldn’t finish the update. Check desktop-update.log for details.'],
]);

export function DesktopUpdateButton() {
  const inFlight = useRef(false);
  const [state, setState] = useState<UpdateState>({ version: null, stage: 'available', percent: 0 });
  useEffect(() => {
    const bridge = updateBridge();
    if (!bridge?.checkUpdate || !bridge.openUpdate) return;
    let stopped = false;
    let pending = false;
    const check = async () => {
      if (stopped || pending || document.visibilityState !== 'visible' || !navigator.onLine) return;
      pending = true;
      try {
        const release = await bridge.checkUpdate!();
        if (!stopped && navigator.onLine) setState(current => current.stage === 'available' ? { ...current, version: release?.version ?? null } : current);
      } catch { /* Retain a downloaded update while offline. */ }
      finally { pending = false; }
    };
    const offline = () => setState(current => current.stage === 'available' ? { ...current, version: null } : current);
    const unsubscribe = bridge.onUpdateProgress?.(percent => {
      if (!stopped && Number.isInteger(percent) && percent >= 0 && percent <= 100) {
        setState(current => current.stage === 'downloading' ? { ...current, percent } : current);
      }
    });
    const timer = window.setInterval(() => void check(), 5 * 60_000);
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    window.addEventListener('offline', offline);
    document.addEventListener('visibilitychange', check);
    void check();
    return () => {
      stopped = true; unsubscribe?.(); window.clearInterval(timer);
      window.removeEventListener('focus', check); window.removeEventListener('online', check);
      window.removeEventListener('offline', offline); document.removeEventListener('visibilitychange', check);
    };
  }, []);
  if (!state.version) return null;
  const bridge = updateBridge();
  const automatic = !!bridge?.downloadUpdate && !!bridge.installUpdate;
  const label = state.stage === 'downloading' ? t(`新版 ${state.version} をダウンロード中 ${state.percent}%`, `Downloading ${state.version} · ${state.percent}%`)
    : state.stage === 'ready' ? t(`再起動して ${state.version} に更新`, `Restart to update to ${state.version}`)
    : state.stage === 'installing' ? t('アプリを更新しています', "Updating app")
    : automatic ? t(`新版 ${state.version} をダウンロード`, `Download ${state.version}`)
    : t(`新版 ${state.version} の配布ページを開く`, `Open release page for ${state.version}`);
  const busy = state.stage === 'downloading' || state.stage === 'installing';
  return <button type="button" className="app-settings-btn app-update-btn" aria-label={label} title={label}
    disabled={busy} aria-busy={busy} onClick={async () => {
      if (inFlight.current) return;
      if (!automatic) { try { await bridge?.openUpdate?.(); } catch { window.alert(t('配布ページを開けませんでした。', "Couldn’t open the release page.")); } return; }
      if (state.stage === 'ready') {
        if (!prepareAppReload()) return;
        inFlight.current = true;
        setState(current => ({ ...current, stage: 'installing' }));
        let approved = false;
        try { approved = await bridge.installUpdate!(); }
        catch (error) {
          const message = error instanceof Error ? error.message : '';
          const marker = 'BIZENCORE_UPDATE:';
          const detail = message.includes(marker) ? message.slice(message.indexOf(marker) + marker.length) : '';
          window.alert(detail ? (language === 'en' ? installErrors.get(detail) ?? detail : detail)
            : message.includes('サインイン') ? t('更新前にサインインを確認してください。アプリを開き直してから再試行してください。', "Check that you’re signed in, reopen the app and try updating again.")
            : t('更新処理を完了できませんでした。更新ログ（desktop-update.log）を確認してください。', "Couldn’t finish the update. Check the update log (desktop-update.log)."));
        }
        if (!approved) { inFlight.current = false; setState(current => ({ ...current, stage: 'ready' })); }
      } else {
        inFlight.current = true;
        setState(current => ({ ...current, stage: 'downloading', percent: 0 }));
        try {
          const release = await bridge.downloadUpdate!();
          setState({ version: release.version, stage: 'ready', percent: 100 });
        } catch {
          setState(current => ({ ...current, stage: 'available' }));
          window.alert(t('新版を取得できませんでした。通信と保存容量を確認して再試行してください。', "Couldn’t download the update. Check your connection and available storage, then try again."));
        } finally { inFlight.current = false; }
      }
    }}><RefreshCw size={17} aria-hidden />{state.stage === 'downloading' ? <span aria-live="polite">{state.percent}%</span> : null}</button>;
}
