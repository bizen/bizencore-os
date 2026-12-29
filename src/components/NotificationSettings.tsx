import { language, t, translateError } from '../lib/i18n';
import { useState } from 'react';
import { useAuth } from '@clerk/clerk-react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { defaultNotificationPreferences, noticesEnabled, type NotificationPreferences } from '../lib/taskNotifications';
import { notificationDesktop, notificationDeviceId, subscribeToNotifications, unsubscribeNotifications, webPushSupported } from '../lib/notificationClient';

export function NotificationSettings() {
  const { userId } = useAuth();
  const [deviceId] = useState(() => { try { return notificationDeviceId(userId!); } catch { return null; } });
  const saved = useQuery(api.notifications.state, deviceId ? { deviceId } : 'skip');
  const save = useMutation(api.notifications.save);
  const [draft, setDraft] = useState<NotificationPreferences | null>(null);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const desktop = !!notificationDesktop()?.notifyTask;
  const value = draft ?? saved?.preferences ?? defaultNotificationPreferences;
  const change = (patch: Partial<NotificationPreferences>) => { setDraft({ ...value, ...patch }); setMessage(''); };
  const submit = async () => {
    if (!deviceId || !saved) return;
    setBusy(true); setMessage('');
    try {
      let subscription;
      if (!desktop && noticesEnabled(value)) {
        if (!saved.webPushReady || !saved.publicKey) throw Error(t('プッシュ通知の配信設定が必要です。', 'Push notifications require additional setup.'));
        subscription = (await subscribeToNotifications(saved.publicKey)).toJSON();
        if (!subscription.endpoint || !subscription.keys?.auth || !subscription.keys?.p256dh) throw Error(t('通知の登録情報を取得できませんでした。', 'Could not get notification registration details.'));
      }
      if (!desktop && !noticesEnabled(value)) await unsubscribeNotifications();
      await save({ deviceId, platform: desktop ? 'desktop' : 'web', preferences: { ...value, language },
        subscription: subscription ? { endpoint: subscription.endpoint!, keys: { auth: subscription.keys!.auth, p256dh: subscription.keys!.p256dh } } : undefined });
      setDraft(null); setMessage(t('この端末の通知設定を保存しました。', 'Notification settings saved on this device.'));
    } catch (error) { setMessage(error instanceof Error ? translateError(error.message) : t('通知設定を保存できませんでした。', 'Could not save notification settings.')); }
    finally { setBusy(false); }
  };
  return <div className="notification-settings">
    <p className="settings-muted">{t('時刻はアカウントのタイムゾーン（設定 › 一般）に従います。', 'Times use your account time zone (Settings › General).')}</p>
    {!desktop ? <p className="settings-muted">{t('iPhone・iPadはホーム画面に追加して開き、通知を許可してください。', 'On iPhone or iPad, add Terminal to your Home Screen, open it there and allow notifications.')}</p> : <p className="settings-muted">{t('デスクトップ通知はアプリ起動中に届きます。macOSの通知設定でも許可してください。', 'Desktop notifications arrive while the app is running. Allow notifications in macOS settings too.')}</p>}
    {!desktop && !webPushSupported() ? <p className="settings-muted" role="status">{t('この画面ではプッシュ通知を利用できません。', 'Push notifications are unavailable here.')}</p> : null}
    {!desktop && saved && !saved.webPushReady ? <p className="settings-muted" role="status">{t('プッシュ通知は配信設定の準備中です。', 'Push notifications are still being set up.')}</p> : null}
    <fieldset aria-label={t("この端末の通知", 'Notifications on this device')} disabled={busy || !deviceId || !saved}>
      <label><input type="checkbox" checked={!!value.botAction} onChange={e => change({ botAction: e.target.checked })} />{t('Botからの質問・依頼の失敗', 'Bot questions and failed requests')}</label>
      <label><input type="checkbox" checked={!!value.botResult} onChange={e => change({ botResult: e.target.checked })} />{t('Botから成果が届いたとき', 'When a bot returns a result')}</label>
      <p className="settings-muted">{t('Botの通知にはタスク名や返信の内容を表示しません。', 'Bot notifications hide task names and replies.')}{desktop && t('通知を開くとWeb版に移動します。', ' Notifications open in the web app.')}</p>
      <label><input type="checkbox" checked={value.deadline} onChange={e => change({ deadline: e.target.checked })} />{t('時刻を指定した期限の30分前', '30 minutes before a timed deadline')}</label>
      <label><input type="checkbox" checked={value.morning} onChange={e => change({ morning: e.target.checked })} />{t('朝のTodayまとめ（先頭タスク名も表示）', 'Morning summary with the first task’s name')}</label>
      <label>{t('通知する時刻', 'Notify at')}<input type="time" aria-label={t("朝の通知時刻", 'Morning notification time')} value={value.morningTime} disabled={!value.morning} onChange={e => change({ morningTime: e.target.value })} /></label>
      <label><input type="checkbox" checked={value.completion} onChange={e => change({ completion: e.target.checked })} />{t('エージェントがタスクを完了したとき', 'When an agent completes a task')}</label>
      <button type="button" className="ghost-btn is-primary" onClick={() => void submit()} disabled={busy || (!desktop && noticesEnabled(value) && (!webPushSupported() || !saved?.webPushReady))}>{busy ? t('保存中…', 'Saving…') : t('この端末に保存', 'Save on this device')}</button>
    </fieldset>
    {!deviceId ? <p role="alert">{t('端末の保存領域を利用できません。', 'Device storage is unavailable.')}</p> : null}
    {message ? <p className="settings-muted" role="status">{message}</p> : null}
  </div>;
}
