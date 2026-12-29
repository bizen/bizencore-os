import { t } from './i18n';
import { saveTasksBeforeReload } from './taskStore';

export const BEFORE_APP_RELOAD_EVENT = 'bizencore:before-reload';

export function prepareAppReload(): boolean {
  if (document.querySelector('.context-upload-btn[aria-busy="true"]')) {
    window.alert(t('ファイルのアップロードが終わってから更新してください。', 'Wait for the file upload to finish before reloading.'));
    return false;
  }
  const draft = document.querySelector<HTMLTextAreaElement>('.context-input');
  if (draft?.value.trim() && !window.confirm(t('まだ添付していない文章は失われます。新版に更新しますか？', 'Unattached text will be lost. Reload anyway?'))) return false;
  const tasksSaved = saveTasksBeforeReload();
  const workspaceSaved = window.dispatchEvent(new Event(BEFORE_APP_RELOAD_EVENT, { cancelable: true }));
  if (!tasksSaved || !workspaceSaved) {
    window.alert(t('端末への保存に失敗したため、更新を中止しました。入力内容を控えて、端末の保存容量などを確認してください。', 'Could not save your changes. Copy your work and check your device storage before reloading.'));
    return false;
  }
  return true;
}
