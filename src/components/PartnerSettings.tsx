import { locale, t, translateError } from '../lib/i18n';
import { SignInButton, useAuth } from '@clerk/clerk-react';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { Copy, Link2, Unplug, UserPlus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../convex/_generated/api';
import { isCloudConfigured } from '../lib/cloudConfig';
import { initialPartnerInvite, partnerInviteCode } from '../lib/partnerModel';
import { LABEL_COLORS } from '../lib/taskModel';

export function PartnerSettings() {
  return isCloudConfigured ? <PartnerAccountSettings /> : <p className="settings-muted">{t('クラウド接続が設定されていません。', 'Cloud sync is not configured.')}</p>;
}

function PartnerAccountSettings() {
  const { isSignedIn, userId } = useAuth();
  return isSignedIn && userId ? <AccountSettings key={userId} accountId={userId} />
    : <SignInButton mode="modal"><button type="button" className="ghost-btn"><UserPlus size={14} aria-hidden />{t('サインイン', 'Sign in')}</button></SignInButton>;
}

function AccountSettings({ accountId }: { accountId: string }) {
  const state = useQuery(api.partners.state, { accountId });
  const createInvite = useMutation(api.partners.createInvite);
  const cancelInvite = useMutation(api.partners.cancelInvite);
  const acceptInvite = useMutation(api.partners.acceptInvite);
  const shareLabel = useMutation(api.partners.setLabelSharing);
  const disconnect = useMutation(api.partners.disconnect);
  const [draft, setDraft] = useState(initialPartnerInvite);
  const [code, setCode] = useState(() => partnerInviteCode(initialPartnerInvite()));
  const preview = useQuery(api.partners.previewInvite, code ? { accountId, code } : 'skip');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const run = async (operation: () => Promise<unknown>, success: string) => {
    if (busy) return;
    setBusy(true); setError(''); setMessage('');
    try { await operation(); setMessage(success); }
    catch (cause) { setError(cause instanceof ConvexError && typeof cause.data === 'string' ? translateError(cause.data) : t('操作できませんでした。接続を確認して再試行してください。', 'Could not complete the action. Check your connection and try again.')); }
    finally { setBusy(false); }
  };
  if (state === undefined) return <p className="settings-muted" role="status">{t('読み込み中…', 'Loading…')}</p>;
  if (!state || state.accountId !== accountId) return <p className="settings-muted">{t('サインインを確認してください。', 'Check that you’re signed in.')}</p>;
  const invite = state.invite;
  const link = invite ? `${window.location.origin}/#partner-invite=${invite.code}` : '';
  return <div className="partner-settings" data-partner-surface>
    {state.partner ? <>
      <div className="partner-connection"><strong>{state.partner.name}</strong>
        <button type="button" className="icon-btn" title={t("接続を解除", 'Disconnect')} aria-label={t("パートナーとの接続を解除", 'Disconnect partner')} disabled={busy}
          onClick={() => {
            if (window.confirm(t('パートナーとの接続と、双方のラベル公開設定を解除しますか？', 'Disconnect your partner and stop sharing labels in both directions?'))) void run(() => disconnect({ accountId }), t('接続を解除しました。', 'Disconnected.'));
          }}><Unplug size={16} aria-hidden /></button>
      </div>
      <h4 className="inspector-label">{t('公開するラベル', 'Shared labels')}</h4>
      <p className="settings-muted">{t('メモ・完了条件・添付は非公開', 'Notes, completion criteria and attachments stay private.')}</p>
      <ul className="partner-labels">{state.labels.map(label => <li key={label.id}>
        <label><input type="checkbox" checked={state.sharedLabelIds.includes(label.id)} disabled={busy}
          onChange={event => { void run(() => shareLabel({ accountId, labelId: label.id, shared: event.target.checked }), t('公開設定を保存しました。', 'Sharing settings saved.')); }} />
          <span className="label-index-mark" style={{ backgroundColor: label.color ? LABEL_COLORS[label.color] : undefined }} aria-hidden />
          <span>{label.text || t('無題のラベル', 'Untitled label')}</span>
        </label>
      </li>)}</ul>
      {state.labels.length === 0 ? <p className="settings-muted">{t('共有できるラベルがありません。', 'No labels available to share.')}</p> : null}
    </> : <>
      {invite && invite.expiresAt > now ? <div className="partner-invite">
        <div className="partner-invite-link"><input readOnly value={link} aria-label={t("自分の招待リンク", 'My invitation link')} />
          <button type="button" className="icon-btn" aria-label={t("招待リンクをコピー", 'Copy invitation link')} title={t("招待リンクをコピー", 'Copy invitation link')} disabled={busy}
            onClick={() => { void run(() => navigator.clipboard.writeText(link), t('招待リンクをコピーしました。', 'Invitation link copied.')); }}><Copy size={15} aria-hidden /></button>
          <button type="button" className="icon-btn" aria-label={t("招待を取り消す", 'Revoke invitation')} title={t("招待を取り消す", 'Revoke invitation')} disabled={busy}
            onClick={() => { void run(() => cancelInvite({ accountId }), t('招待を取り消しました。', 'Invitation revoked.')); }}><X size={15} aria-hidden /></button>
        </div>
        <span className="settings-muted">{t('有効期限', 'Expires')} {new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(invite.expiresAt)}</span>
      </div> : <button type="button" className="ghost-btn" disabled={busy} onClick={() => { void run(() => createInvite({ accountId }), t('招待リンクを作成しました。', 'Invitation link created.')); }}>
        <UserPlus size={14} aria-hidden />{t('招待リンクを作る', 'Create invitation link')}
      </button>}
      <div className="partner-join">
        <div className="partner-invite-link"><input value={draft} aria-label={t("招待リンクまたはコード", 'Invitation link or code')} placeholder={t("相手の招待リンク", 'Partner’s invitation link')} disabled={busy}
          onChange={event => { setDraft(event.target.value); setCode(null); setError(''); }} />
          <button type="button" className="ghost-btn" disabled={busy || !draft.trim()} onClick={() => {
            const parsed = partnerInviteCode(draft); setCode(parsed); setError(parsed ? '' : t('招待リンクを確認してください。', 'Check the invitation link.'));
          }}><Link2 size={14} aria-hidden />{t('確認', 'Check')}</button>
        </div>
        {code && preview === undefined ? <p className="settings-muted" role="status">{t('招待を確認中…', 'Checking invitation…')}</p> : null}
        {code && preview === null ? <p className="context-error" role="alert">{t('招待が無効か期限切れです。', 'This invitation is invalid or has expired.')}</p> : null}
        {code && preview ? <div className="partner-accept"><span>{preview.name} {t('からの招待', ' invited you')}</span>
          <button type="button" className="ghost-btn" disabled={busy} onClick={() => { void run(async () => {
            await acceptInvite({ accountId, code }); setCode(null); setDraft('');
            if (initialPartnerInvite()) window.history.replaceState(null, '', window.location.pathname + window.location.search);
          }, t('接続しました。公開するラベルを選べます。', 'Connected. Choose which labels to share.')); }}>{t('招待を承認', 'Accept invitation')}</button>
        </div> : null}
      </div>
    </>}
    {error ? <p className="context-error" role="alert">{error}</p> : null}
    {message ? <p className="settings-muted" role="status">{message}</p> : null}
  </div>;
}
