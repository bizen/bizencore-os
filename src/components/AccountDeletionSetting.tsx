import { t, translateError } from '../lib/i18n';
import { useRef, useState } from 'react';
import { useAuth } from '@clerk/clerk-react';
import { useAction, useQuery } from 'convex/react';
import { Trash2 } from 'lucide-react';
import { api } from '../../convex/_generated/api';
import { rememberAccountDeletion } from '../lib/accountDeletion';

export function AccountDeletionSetting() {
  const { userId } = useAuth();
  // Changing accounts discards the previous account's confirmation.
  return userId ? <Confirmation key={userId} userId={userId} /> : null;
}

function Confirmation({ userId }: { userId: string }) {
  const status = useQuery(api.accountDeletion.status);
  const request = useAction(api.accountDeletion.request);
  const [expanded, setExpanded] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const composingRef = useRef(false);
  const [error, setError] = useState('');
  const available = status?.userId === userId && status.available && status.phase === 'active';

  async function remove() {
    if (!available || confirmation !== t('削除', 'DELETE') || busyRef.current || composingRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try {
      await request({ expectedAccountId: userId, confirmation });
      rememberAccountDeletion(userId);
    } catch (cause) {
      const data = (cause as { data?: unknown })?.data;
      setError(typeof data === 'string' ? translateError(data) : t('削除を開始できませんでした。通信を確認して再度お試しください。', 'Could not start deletion. Check your connection and try again.'));
    } finally { busyRef.current = false; setBusy(false); }
  }

  return (
    <div className="settings-account-delete">
      <p className="settings-muted">{t('このアカウントのタスク・コンテキスト資料と添付ファイル・保存テキスト・設定・MCP接続履歴をサーバーから削除し、パートナーとの共有も解除します。', 'This deletes your tasks, reference materials, attachments, saved text, settings and MCP history from the server. Sharing with your partner will end.')}</p>
      <p className="settings-muted">{t('Googleアカウントや、パートナー自身のデータは削除しません。このブラウザ内の共通のタスク・保存テキストは残ります。削除は取り消せません。', 'Your Google account and your partner’s data will stay intact. Shared tasks and saved text will remain in this browser. This action cannot be undone.')}</p>
      {status === undefined ? <p className="settings-muted">{t('読み込み中…', 'Loading…')}</p> : !available ? <p className="settings-muted">{t('現在、アカウント削除を利用できません。', 'Account deletion is currently unavailable.')}</p> : null}
      {!expanded ? (
        <button type="button" className="account-delete-button" disabled={!available} onClick={() => setExpanded(true)}>
          <Trash2 size={15} aria-hidden />{t('アカウントを削除', 'Delete account')}
        </button>
      ) : (
        <form className="account-delete-confirmation" onSubmit={event => { event.preventDefault(); void remove(); }} aria-busy={busy}>
          <label htmlFor="account-delete-confirmation">{t('確認のため「削除」と入力してください。', 'Type DELETE to confirm.')}</label>
          <input id="account-delete-confirmation" value={confirmation} onChange={event => setConfirmation(event.target.value)}
            onCompositionStart={() => { composingRef.current = true; }} onCompositionEnd={() => { composingRef.current = false; }}
            onKeyDown={event => { if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault(); }}
            disabled={busy} autoFocus autoComplete="off" spellCheck={false} />
          <div className="account-delete-actions">
            <button type="button" disabled={busy} onClick={() => { setExpanded(false); setConfirmation(''); setError(''); }}>{t('キャンセル', 'Cancel')}</button>
            <button type="submit" className="account-delete-button" disabled={busy || !available || confirmation !== t('削除', 'DELETE')}>
              <Trash2 size={15} aria-hidden />{busy ? t('削除を受け付けています…', 'Requesting deletion…') : t('完全に削除する', 'Permanently delete account')}
            </button>
          </div>
        </form>
      )}
      {error ? <p role="alert" className="settings-error">{error}</p> : null}
    </div>
  );
}
