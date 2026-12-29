import { t, translateError } from '../lib/i18n';
import { SignInButton, useAuth } from '@clerk/clerk-react';
import { useConvexAuth, useMutation, useQuery } from 'convex/react';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../convex/_generated/api';
import { isCloudConfigured } from '../lib/cloudConfig';

export function TaskActionPage() {
  const { requestId } = useParams();
  if (!isCloudConfigured) return <section className="task-action-page"><h1>{t('削除を確認', 'Confirm deletion')}</h1><p>{t('この環境ではアカウント接続が設定されていません。', 'Account connections are unavailable here.')}</p></section>;
  return <AuthenticatedAction requestId={requestId ?? ''} />;
}

function AuthenticatedAction({ requestId }: { requestId: string }) {
  const { isLoaded, isSignedIn, userId } = useAuth();
  const { isLoading, isAuthenticated } = useConvexAuth();
  if (!isLoaded) return <section className="task-action-page" role="status">{t('読み込み中…', 'Loading…')}</section>;
  if (!isSignedIn || !userId) return <section className="task-action-page">
    <h1>{t('削除を確認', 'Confirm deletion')}</h1><p>{t('削除を依頼したアカウントでサインインしてください。', 'Sign in with the account that requested deletion.')}</p>
    <SignInButton mode="modal" forceRedirectUrl={window.location.href}><button type="button" className="ghost-btn">{t('サインイン', 'Sign in')}</button></SignInButton>
  </section>;
  if (isLoading) return <section className="task-action-page" role="status">{t('サインインを確認中…', 'Checking sign-in…')}</section>;
  if (!isAuthenticated) return <section className="task-action-page"><h1>{t('サインインを確認できませんでした', 'Could not verify sign-in')}</h1>
    <p>{t('ページを再読み込みして、もう一度お試しください。', 'Reload the page and try again.')}</p><button type="button" className="ghost-btn" onClick={() => window.location.reload()}>{t('再読み込み', 'Reload')}</button></section>;
  return <ActionConfirmation key={`${userId}:${requestId}`} userId={userId} requestId={requestId} />;
}

function ActionConfirmation({ userId, requestId }: { userId: string; requestId: string }) {
  const remote = useQuery(api.taskActions.get, { requestId, expectedAccountId: userId });
  const respond = useMutation(api.taskActions.respond);
  const [result, setResult] = useState<typeof remote>();
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const busyRef = useRef(false);
  const state = result ?? remote;
  const expiresAt = state?.expires_at;
  useEffect(() => {
    if (!expiresAt) return;
    const timer = setTimeout(() => setExpired(true), Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [expiresAt]);

  async function decide(decision: 'approve' | 'cancel') {
    if (!state || state.user_id !== userId || state.request_id !== requestId || state.status !== 'pending' || expired || busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try {
      setResult(await respond({ requestId, expectedAccountId: userId, expectedRevision: state.revision, decision }));
    } catch (cause) {
      const data = (cause as { data?: unknown })?.data;
      setError(typeof data === 'string' ? translateError(data) : t('処理できませんでした。通信を確認して再度お試しください。', 'Check your connection and try again.'));
    } finally { busyRef.current = false; setBusy(false); }
  }

  if (state === undefined) return <section className="task-action-page" role="status">{t('読み込み中…', 'Loading…')}</section>;
  if (!state) return <section className="task-action-page"><h1>{t('確認待ちの操作が見つかりません', 'No pending action found')}</h1>
    <p>{t('削除を依頼したアカウントか確認してください。古い確認リンクは利用できません。', 'Check that you’re using the account that requested deletion. Old confirmation links are no longer valid.')}</p><Link to="/">{t('タスク一覧へ', 'Back to tasks')}</Link></section>;
  if (state.user_id !== userId || state.request_id !== requestId) return <section className="task-action-page" role="status">{t('読み込み中…', 'Loading…')}</section>;
  const status = state.status === 'pending' && expired ? 'expired' : state.status;
  const message = status === 'completed' ? t(`「${state.text}」と配下のタスク、合計${state.deleted ?? state.count}件を削除しました。`, `Deleted “${state.text}” and its subtasks (${state.deleted ?? state.count} total).`)
    : status === 'cancelled' ? t('削除をキャンセルしました。この依頼では削除しません。', 'Deletion canceled. This request will not delete anything.')
    : status === 'changed' ? t('対象のタスクが変更されています。削除は実行していません。エージェントに改めて削除を依頼してください。', 'The task has changed. Nothing was deleted. Ask the agent to request deletion again.')
    : status === 'expired' ? t('確認の有効期限が切れました。削除は実行していません。エージェントに改めて削除を依頼してください。', 'This confirmation has expired. Nothing was deleted. Ask the agent to request deletion again.') : '';
  return <section className="task-action-page" aria-busy={busy}>
    <h1>{status === 'pending' ? t('タスクの削除を確認', 'Confirm task deletion') : status === 'completed' ? t('削除しました', 'Deleted') : t('削除の確認', 'Confirm deletion')}</h1>
    {message ? <><p role="status">{message}</p><p>{t('エージェントとの会話に戻って結果を確認できます。', 'Return to your chat with the agent to check the result.')}</p><Link to="/">{t('タスク一覧へ', 'Back to tasks')}</Link></> : <>
      <p className="task-action-title">{state.text || t('（無題）', '(Untitled)')}</p>
      <p>{state.count > 1 ? t(`このタスクと配下の${state.count - 1}件を削除します。`, `This task and its subtasks (${state.count - 1}) will be deleted. `) : t('このタスクを削除します。', 'This task will be deleted. ')}{t('添付資料も削除対象に含まれます。', 'Attachments will also be deleted.')}</p>
      {state.subtasks && state.subtasks.length > 0 ? <ul className="task-action-subtasks">{state.subtasks.map(item => <li key={item.id}>{item.text || t('（無題）', '(Untitled)')}</li>)}
        {state.count - 1 > state.subtasks.length ? <li>{t('ほか', '+')}{state.count - 1 - state.subtasks.length}{t('件', ' more')}</li> : null}</ul> : null}
      {state.client_name ? <p>{t('依頼元：', 'Requested by ')}{state.client_name}</p> : null}
      <p>{t('このページを開いただけでは削除しません。内容を確認して操作を選んでください。', 'Opening this page does not delete anything. Review the details and choose an action.')}</p>
      <div className="account-delete-actions">
        <button type="button" disabled={busy} onClick={() => { void decide('cancel'); }}>{t('キャンセル', 'Cancel')}</button>
        <button type="button" className="account-delete-button" disabled={busy} onClick={() => { void decide('approve'); }}>{busy ? t('処理中…', 'Working…') : t('タスクを削除', 'Delete task')}</button>
      </div>
    </>}
    {error ? <p role="alert" className="settings-error">{error}</p> : null}
  </section>;
}
