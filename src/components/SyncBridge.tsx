import { useAuth } from '@clerk/clerk-react';
import { useMutation, useQuery } from 'convex/react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../convex/_generated/api';
import { isCloudConfigured } from '../lib/cloudConfig';
import type { Item } from '../lib/taskModel';
import { taskStore } from '../lib/taskStore';
import { setUserTimeZone } from '../lib/userTimeZone';

const PUSH_DELAY_MS = 700;
const IMPORT_RETRY_DELAY_MS = 3000;
const IMPORT_RETRY_LIMIT = 3;

type SyncMap = Record<string, number>;

function syncMapKey(userId: string): string {
  return `chrct.tasks.synced.${userId}`;
}

function loadSyncMap(userId: string): SyncMap {
  try {
    const raw = localStorage.getItem(syncMapKey(userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return {};
    return parsed as SyncMap;
  } catch {
    return {};
  }
}

function saveSyncMap(userId: string, map: SyncMap) {
  try {
    localStorage.setItem(syncMapKey(userId), JSON.stringify(map));
  } catch {
    // ignore
  }
}

function toRemote(item: Item) {
  return {
    itemId: item.id,
    updatedAt: item.updatedAt,
    deletedAt: item.deletedAt,
    payload: JSON.stringify(item),
  };
}

/**
 * サインインしている間だけ Convex と同期する。
 * ローカル（localStorage）が正で、ここは差分を送受信するだけ。
 * サインアウト中・未設定時は何もしないので、タスク機能は認証なしで完結する。
 */
export function SyncBridge() {
  if (!isCloudConfigured) return null;
  return <SyncBridgeInner />;
}

function SyncBridgeInner() {
  const { isLoaded, isSignedIn, userId } = useAuth();
  const enabled = isLoaded && isSignedIn === true && !!userId;

  const remote = useQuery(api.sync.pull, enabled ? {} : 'skip');
  const push = useMutation(api.sync.push);
  const importLegacy = useMutation(api.sync.importLegacy);
  const preference = useQuery(api.sync.getTimeZone, enabled ? {} : 'skip');
  const setTimeZone = useMutation(api.sync.setTimeZone);

  const requestPush = useRef<(() => void) | null>(null);
  const syncMapRef = useRef<SyncMap>({});
  const loadedForUser = useRef<string | null>(null);
  const importedForUser = useRef<string | null>(null);
  const canPush = enabled && remote != null;
  const [importAttempt, setImportAttempt] = useState(0);

  useEffect(() => {
    setUserTimeZone(enabled && preference ? preference.timeZone : null);
  }, [enabled, preference]);

  useEffect(() => {
    if (!enabled || preference === undefined) return;
    const deviceTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!deviceTimeZone || (preference && (!preference.automatic || preference.timeZone === deviceTimeZone))) return;
    void setTimeZone({ timeZone: deviceTimeZone, automatic: true }).catch(() => {});
  }, [enabled, preference, setTimeZone]);

  // どこまで送受信済みかの台帳をユーザーごとに読み込む
  useEffect(() => {
    if (!enabled || !userId || loadedForUser.current === userId) return;
    loadedForUser.current = userId;
    syncMapRef.current = loadSyncMap(userId);
  }, [enabled, userId]);

  // 旧スキーマのタスクを一度だけ引き取る。失敗したら少し待って数回やり直す
  useEffect(() => {
    if (!enabled || !userId || importedForUser.current === userId) return;
    importedForUser.current = userId;
    void importLegacy({}).catch(() => {
      importedForUser.current = null;
      if (importAttempt >= IMPORT_RETRY_LIMIT) return;
      setTimeout(() => setImportAttempt((count) => count + 1), IMPORT_RETRY_DELAY_MS);
    });
  }, [enabled, userId, importLegacy, importAttempt]);

  // リモート → ローカル
  useEffect(() => {
    if (!enabled || !userId || !remote) return;
    const { clean, ahead } = taskStore.mergeRemote(remote);

    // 合わせた結果がサーバと同じものだけ送信済みにする。
    // こちらの方が新しい欄が残ったものは、次の push で必ず送る
    const map = syncMapRef.current;
    for (const item of clean) map[item.id] = item.updatedAt;
    for (const id of ahead) delete map[id];
    saveSyncMap(userId, map);
    if (ahead.length) requestPush.current?.();
  }, [enabled, userId, remote]);

  // Subscribe outside React so typing never re-renders the bridge. At most
  // one batch is in flight. New edits stay dirty until their own push succeeds.
  useEffect(() => {
    if (!canPush || !userId) return;
    const account = userId;
    const map = syncMapRef.current;
    let stopped = false;
    let sending = false;
    let retries = 0;
    let timer: number | undefined;
    function schedule(delay = PUSH_DELAY_MS) {
      window.clearTimeout(timer);
      if (!stopped && navigator.onLine) timer = window.setTimeout(flush, delay);
    }
    async function flush() {
      if (stopped || sending || !navigator.onLine) return;
      const batch = taskStore.allItems().filter(item => map[item.id] !== item.updatedAt).slice(0, 50);
      if (!batch.length) return;
      sending = true;
      try {
        await push({ expectedUserId: account, items: batch.map(toRemote) });
        if (stopped) return;
        retries = 0;
        for (const item of batch) {
          if (taskStore.getState().items[item.id] === item) map[item.id] = item.updatedAt;
        }
        saveSyncMap(account, map);
        schedule(batch.length === 50 ? 0 : PUSH_DELAY_MS);
      } catch {
        if (!stopped && retries < 5) schedule(1000 * 2 ** retries++);
      } finally {
        sending = false;
      }
    }
    function resume() {
      retries = 0;
      void flush();
    }
    function visibility() {
      if (document.hidden) void flush();
      else resume();
    }
    const unsubscribe = taskStore.subscribe(schedule);
    requestPush.current = schedule;
    window.addEventListener('online', resume);
    window.addEventListener('pageshow', resume);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', visibility);
    schedule();
    return () => {
      stopped = true;
      requestPush.current = null;
      unsubscribe();
      window.clearTimeout(timer);
      window.removeEventListener('online', resume);
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [canPush, userId, push]);

  return null;
}
