import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import { StrictMode } from 'react';
    import { createRoot } from 'react-dom/client';
    import { MemoryRouter } from 'react-router-dom';
    import App from './src/App';
    import { applyTheme } from './src/lib/theme';
    import { taskStore } from './src/lib/taskStore';
    applyTheme('black');
    window.store = taskStore;
    createRoot(document.getElementById('root')).render(<StrictMode><MemoryRouter><App /></MemoryRouter></StrictMode>);
  ` },
  bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic', loader: { '.png': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': JSON.stringify({
    VITE_CONVEX_URL: 'https://fixture.convex.cloud', VITE_CLERK_PUBLISHABLE_KEY: 'fixture',
  }) },
  plugins: [{ name: 'local-inbox', setup(builder) {
    builder.onResolve({ filter: /^(@clerk\/clerk-react|convex\/react)$/ }, args => ({ path: args.path, namespace: 'test' }));
    builder.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ resolveDir: process.cwd(), contents: `
      import { getFunctionName } from 'convex/server';
      import { useSyncExternalStore } from 'react';
      const subscribe = cb => {
        window.addEventListener('draftChanged', cb);
        return () => window.removeEventListener('draftChanged', cb);
      };
      const drafts = () => localStorage.getItem('drafts');
      window.updateDrafts = runs => {
        localStorage.setItem('drafts', JSON.stringify(runs));
        window.dispatchEvent(new Event('draftChanged'));
      };
      window.draftActions = [];
      window.receipts = [];
      window.approvals = [];
      window.handoffOptions = [];
      const submit = async args => {
        window.draftActions.push(args);
        if (window.submitError) throw Error('submission failed');
        if (window.notSynced) { window.notSynced = false; return 'sync'; }
        const previous = JSON.parse(drafts() || '[]');
        const runs = previous.filter(run => run.taskId !== args.taskId);
        const dot = (args.command.botId ?? previous.find(r => r.taskId === args.taskId)?.botId) === 'dot';
        const bot = dot ? { botName: 'ChatGPT Dots', botId: 'dot', requestId: crypto.randomUUID() } : { botName: 'OrcaBot', botId: 'orca' };
        if (dot && window.dot?.autoUntil > Date.now()) {
          bot.delivery = 'pending';
        } else if (dot && window.dot?.autoPendingUntil > Date.now() && window.dot.autoRequestIds) {
          window.setDot({ ...window.dot, autoRequestIds: [...window.dot.autoRequestIds, bot.requestId] });
        }
        window.updateDrafts([...runs, { ...bot, taskId: args.taskId, taskVersion: args.taskVersion,
          requestNote: args.command.requestNote, times: { attempt: args.expectedAttempt + 1, submittedAt: Date.now() },
          planOnly: args.command.planOnly, autoPlan: args.command.autoPlan, handoffs: args.command.handoffs,
          state: args.command.kind === 'cancel' ? 'cancelled' : 'queued', attempt: args.expectedAttempt + 1, headline: '', answers: [] }]);
        return 'ok';
      };
      const mutate = async () => ({});
      const push = args => window.pushBatch(args);
      mutate.withOptimisticUpdate = () => mutate;
      window.botActions = [];
      window.setDot = state => {
        window.dot = state;
        window.dispatchEvent(new Event('draftChanged'));
      };
      window.classifications = [];
      export const useMutation = ref => getFunctionName(ref) === 'sync:push' ? push : getFunctionName(ref) === 'agent:classifyLists' ? async args => {
        window.classifications.push(args);
        window.classification = { state: 'queued', botName: args.botId, count: 0 };
        window.dispatchEvent(new Event('draftChanged'));
      } : getFunctionName(ref) === 'agent:cancelClassification' ? async () => {
        window.classification = { ...window.classification, state: 'cancelled' };
        window.dispatchEvent(new Event('draftChanged'));
      } : getFunctionName(ref) === 'agent:approvePlan' ? async args => {
        window.approvals.push(args);
        if (window.approvalError) throw new Error('approval failed');
        const runs = JSON.parse(drafts());
        const parent = runs.find(r => r.taskId === args.taskId);
        if (!parent || parent.attempt !== args.attempt || parent.planApplied) throw Error('old plan');
        const ids = args.steps.map(step => {
          const taskId = window.store.insertAfter(parent.taskId, { text: step.text, asChild: true, appendChild: true });
          const item = window.store.getState().items[taskId];
          item.stepOwner = step.owner;
          if (step.owner === 'ai' && step.ready) runs.push({ taskId, taskVersion: item.updatedAt, botId: parent.botId,
            botName: parent.botName, state: 'queued', attempt: 1, answers: [], headline: '' });
          return taskId;
        });
        Object.assign(parent, { planApplied: true, autoPlan: undefined, acceptedAt: Date.now() });
        window.updateDrafts(runs);
        return ids;
      } : getFunctionName(ref) === 'agent:receive' ? async args => {
        window.receipts.push(args);
        window.updateDrafts(JSON.parse(drafts()).map(run => run.taskId === args.taskId && run.attempt === args.attempt
          ? { ...run, viewedAt: run.viewedAt || Date.now(), acceptedAt: args.action === 'view' ? run.acceptedAt : Date.now() } : run));
        return true;
      } : getFunctionName(ref) === 'agent:prepareDot' ? async args => {
        window.dotArgs = args;
        window.setDot({ id: 'dot', expiresAt: Date.now() + 600000 });
      } : getFunctionName(ref) === 'agent:setDotAuto' ? async args => {
        window.dotAutoArgs = args;
        window.setDot({ ...window.dot, autoUntil: undefined, autoRequestIds: args.includeRequestIds, autoPendingUntil: args.enabled ? Date.now() + 600000 : undefined });
      } : getFunctionName(ref) === 'agent:renotify' ? async args => {
        window.renotifyArgs = args;
        window.updateDrafts(JSON.parse(drafts()).map(run => run.taskId === args.taskId
          ? { ...run, requestId: run.delivery ? crypto.randomUUID() : run.requestId,
              delivery: 'pending', renotifyAt: Date.now() + 30000 } : run));
      } : getFunctionName(ref) === 'agent:disconnect' ? async () => window.setDot(null) : getFunctionName(ref) === 'agent:submit' ? submit : getFunctionName(ref).startsWith('grokBot:')
        ? async args => window.botActions.push([getFunctionName(ref), args]) : mutate;
      export const useAction = () => mutate;
      export const useAuth = () => ({
        userId: 'alice', isSignedIn: true, isLoaded: !useSyncExternalStore(subscribe, () => window.holdLaunch),
      });
      export const useClerk = () => ({});
      export const useConvexAuth = () => ({ isAuthenticated: true, isLoading: false });
      export const SignedIn = ({ children }) => children, SignedOut = () => null;
      export const SignInButton = ({ children }) => children, UserButton = () => null;
      export function useQuery(query, args) {
        const data = useSyncExternalStore(subscribe, drafts);
        const classification = useSyncExternalStore(subscribe, () => window.classification);
        const dot = useSyncExternalStore(subscribe, () => window.dot);
        if (args === 'skip') return;
        switch (getFunctionName(query)) {
          case 'sync:pull': return window.syncRows;
          case 'agent:list': return { classification, dotPending: dot?.expiresAt ? dot : null,
            bots: data ? [dot ?? { id: 'dot', name: 'ChatGPT Dots' }, { id: 'orca', name: 'OrcaBot' }] : dot?.viaMcp ? [dot] : [], runs: JSON.parse(data || '[]') };
          case 'agent:handoffs': return window.handoffOptions;
          case 'agent:detail': return JSON.parse(data).find(run => run.taskId === args.taskId);
          case 'accountDeletion:status': return { userId: 'alice', phase: 'active' };
          case 'grokBot:inbox': return {
            pending: [{ id: 'review-3', taskId: '3', status: 'review', headline: '署名と写真が必要です',
              text: '申請書の内容を確認してください', title: 'パスポートを更新する', label: '生活', createdAt: 100 },
              { id: 'second', taskId: '3', status: 'waiting', text: '次の確認事項', createdAt: 200 }],
            answered: [
              { id: 'older', taskId: '3', status: 'returned', wakeStatus: 'failed' },
              { id: 'sent', taskId: '4', status: 'answered', wakeStatus: 'accepted', text: '月曜' },
              { id: 'prior', taskId: '5', status: 'answered', wakeStatus: 'accepted' },
              { id: 'failed', taskId: '5', status: 'answered', wakeStatus: 'failed', text: '宿を再検索', createdAt: 1 },
            ], recentCompletions: [{ taskId: '0', headline: '土曜 19:30 · 6名' }],
          };
        }
      }
    ` }));
  } }],
});
const css = (await readFile('src/index.css', 'utf8')).replace("@import './components/task/bot.css';", await readFile('src/components/task/bot.css', 'utf8'))
  .replace("@import './components/task/subtasks.css';", await readFile('src/components/task/subtasks.css', 'utf8'))
  .replace("@import './components/task/resource.css';", await readFile('src/components/task/resource.css', 'utf8'))
  .replace("@import './components/task/result.css';", await readFile('src/components/task/result.css', 'utf8'))
  .replace("@import './components/task/me-actions.css';", await readFile('src/components/task/me-actions.css', 'utf8'))
  .replace("@import './components/task/intent.css';", await readFile('src/components/task/intent.css', 'utf8'));
export const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style>
  <div id="root"></div><script>${outputFiles[0].text.replaceAll('</script', '<\\/script')}</script>`;
