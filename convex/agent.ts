import { ConvexError, v, type Infer } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { accountActive } from './accountAccess';
import { loadItem } from './mcpTasks';

const owner = { expectedUserId: v.string() };
const target = { ...owner, taskId: v.string() };
const job = { id: v.id('agentRuns'), attempt: v.number() };
const changed = 'タスクが変更されました。最新の内容で依頼してください。';
const botName = v.union(v.literal('ChatGPT Dots'), v.literal('OrcaBot'), v.literal('Grok Bot'));
const botsFor = (ctx: QueryCtx, userId: string) =>
    ctx.db.query('agentBots').withIndex('by_user', q => q.eq('userId', userId)).collect();
const dotFor = async (ctx: QueryCtx, userId: string) =>
    (await botsFor(ctx, userId)).find(bot => bot.name === 'ChatGPT Dots');
const connected = (bot: Doc<'agentBots'>) => bot.viaMcp ? bot.connectedAt !== undefined : !!bot.tokenHash;
const pairingLifetime = 10 * 60_000;
const lifetime = 24 * 60 * 60_000;

async function requireOwner(ctx: QueryCtx, userId: string) {
    const identity = await ctx.auth.getUserIdentity();
    if (identity?.subject !== userId || !await accountActive(ctx, userId)) {
        throw new ConvexError('アカウントを確認してください。');
    }
}

const runFor = (ctx: QueryCtx, userId: string, taskId: string) =>
    ctx.db.query('agentRuns').withIndex('by_user_task', q => q.eq('userId', userId).eq('taskId', taskId)).unique();

const queuedFor = (ctx: QueryCtx, bot: Doc<'agentBots'>) =>
    ctx.db.query('agentRuns').withIndex('by_bot_state', q => q.eq('botId', bot._id).eq('state', 'queued')).collect();

function selectedRequests(bot: Doc<'agentBots'>, rows: Doc<'agentRuns'>[], ids: string[]) {
    const selected = new Set(ids);
    return rows.filter((row): row is Doc<'agentRuns'> & { requestId: string } =>
        row.botId === bot._id && row.userId === bot.userId && row.state === 'queued'
        && !row.event && row.updatedAt + lifetime > Date.now() && !!row.requestId && selected.has(row.requestId));
}

export const list = query({
    args: owner,
    handler: async (ctx, { expectedUserId }) => {
        const identity = await ctx.auth.getUserIdentity();
        if (identity?.subject !== expectedUserId || !await accountActive(ctx, expectedUserId)) return null;
        const rows = await ctx.db.query('agentRuns').withIndex('by_user', q => q.eq('userId', expectedUserId)).collect();
        const bots = await botsFor(ctx, expectedUserId);
        const dot = bots.find(bot => bot.viaMcp);
        return {
            dotPending: dot?.expiresAt && dot.expiresAt > Date.now() ? { id: dot._id, expiresAt: dot.expiresAt } : null,
            bots: bots.filter(connected).map(bot => ({ id: bot._id, name: bot.name, lastSeen: bot.lastSeen, viaMcp: bot.viaMcp,
                autoRequestIds: bot.autoRequestIds && (bot.autoPendingUntil ?? 0) > Date.now()
                    ? selectedRequests(bot, rows, bot.autoRequestIds).map(row => row.requestId) : undefined,
                autoPendingUntil: bot.autoPendingUntil, autoUntil: bot.subscription?.expiresAt })),
            runs: rows.map(({ taskId, attempt, taskVersion, state, headline, botId, botName, requestId, event }) =>
                ({ taskId, attempt, taskVersion, state, headline, botId, botName, requestId, delivery: event?.state,
                    renotifyAt: event && event.state !== 'failed' ? event.at + 30_000 : undefined })) };
    },
});

export const detail = query({
    args: target,
    handler: async (ctx, { expectedUserId, taskId }) => {
        await requireOwner(ctx, expectedUserId);
        const run = await runFor(ctx, expectedUserId, taskId);
        const content = run && await ctx.db.get(run.contentId);
        if (!run || !content || content.userId !== expectedUserId) return null;
        return { attempt: run.attempt, context: content.context, draft: content.draft, answers: content.answers };
    },
});

async function taskInput(ctx: QueryCtx, userId: string, taskId: string, version: number) {
    const item = await loadItem(ctx, userId, taskId);
    if (!item || item.updatedAt !== version || item.type !== 'task' || item.done || item.filed || !item.text.trim()) return null;
    return { title: item.text, note: typeof item.note === 'string' ? item.note : undefined, completionCriteria: item.completionCriteria };
}

export const submit = mutation({
    args: { ...target, taskVersion: v.number(), expectedAttempt: v.number(), command: v.union(
        v.object({ kind: v.literal('start'), botId: v.id('agentBots') }), v.object({ kind: v.literal('retry') }),
        v.object({ kind: v.literal('answer'), text: v.string() }), v.object({ kind: v.literal('revise'), text: v.string() }),
        v.object({ kind: v.literal('cancel') }),
    ) },
    handler: async (ctx, { expectedUserId: userId, taskId, taskVersion, expectedAttempt, command }) => {
        await requireOwner(ctx, userId);
        const run = await runFor(ctx, userId, taskId);
        if ((run?.attempt ?? 0) !== expectedAttempt) throw new ConvexError('別の画面で依頼が更新されました。');
        const now = Date.now();
        const active = run?.state === 'queued' || run?.state === 'running';
        if (command.kind === 'cancel') {
            if (run && (active || run.state === 'question' || run.state === 'failed')) {
                await ctx.db.patch(run._id, { state: 'cancelled', headline: '依頼を取り消しました', updatedAt: now });
            }
            return 'ok' as const;
        }
        if (active) throw new ConvexError('すでに依頼中です。');
        const botId = command.kind === 'start' ? command.botId : run?.botId;
        const bot = botId && await ctx.db.get(botId);
        if (!bot || bot.userId !== userId || !connected(bot)) throw new ConvexError('Botの接続を確認してください。');
        const task = await taskInput(ctx, userId, taskId, taskVersion);
        if (!task) return 'sync' as const;
        if (JSON.stringify(task).length > 16000) throw new ConvexError('このタスクは長すぎます。メモを短くしてください。');
        const content = run && await ctx.db.get(run.contentId);
        if (run && content?.userId !== userId) throw new ConvexError('依頼が見つかりません。');
        const reset = command.kind === 'start';
        if (!reset && run?.taskVersion !== taskVersion) throw new ConvexError(changed);
        if (reset && run?.taskVersion === taskVersion && run.state !== 'cancelled' && await ctx.db.get(run.botId)) throw new ConvexError('すでに依頼があります。');
        if (command.kind === 'retry' && run?.state !== 'failed') throw new ConvexError('再試行できません。');
        const answers = reset ? [] : [...(content?.answers ?? [])];
        let revision = reset ? undefined : content?.revision;
        if ('text' in command) {
            const text = command.text.trim();
            if (!text || text.length > 2000) throw new ConvexError('1〜2000文字で入力してください。');
            if (command.kind === 'answer') {
                if (run?.state !== 'question' || answers.length >= 20) throw new ConvexError('この依頼にはこれ以上回答できません。');
                answers.push({ question: run.headline, answer: text });
            } else {
                if (run?.state !== 'result') throw new ConvexError('修正する下書きがありません。');
                revision = text;
            }
        }
        const contentId = run?.contentId ?? await ctx.db.insert('agentContent', { userId, answers });
        if (run) await ctx.db.patch(contentId, { answers, revision, context: undefined, draft: reset ? undefined : content?.draft });
        const attempt = expectedAttempt + 1;
        const requestId = bot.viaMcp ? crypto.randomUUID() : undefined;
        const event = newEvent(bot, now);
        const next = { requestId, event, userId, botId: bot._id, botName: bot.name, taskId, taskVersion, attempt, contentId, updatedAt: now, state: 'queued' as const, headline: '' };
        const id = run?._id ?? await ctx.db.insert('agentRuns', next);
        if (run) await ctx.db.patch(id, next);
        if (event) await ctx.scheduler.runAfter(0, internal.dotDelivery.send, { id, eventId: event.id });
        else if (requestId && bot.autoRequestIds && (bot.autoPendingUntil ?? 0) > now) {
            await ctx.db.patch(bot._id, { autoRequestIds: [...bot.autoRequestIds, requestId] });
        }
        await ctx.scheduler.runAfter(lifetime, internal.agent.expire, { id, attempt });
        return 'ok' as const;
    },
});

async function currentInput(ctx: MutationCtx, run: Doc<'agentRuns'>) {
    if (!await accountActive(ctx, run.userId)) return null;
    const task = await taskInput(ctx, run.userId, run.taskId, run.taskVersion);
    if (!task) await ctx.db.patch(run._id, { state: 'failed', headline: changed, updatedAt: Date.now() });
    return task;
}

export const expire = internalMutation({
    args: job,
    handler: async (ctx, { id, attempt }) => {
        const run = await ctx.db.get(id);
        if (run?.attempt === attempt && (run.state === 'queued' || run.state === 'running')) {
            await ctx.db.patch(id, { state: 'failed', headline: '24時間以内に結果が届きませんでした。', updatedAt: Date.now() });
        }
    },
});

export const prepare = mutation({
    args: { ...owner, name: botName, pairingHash: v.string() },
    handler: async (ctx, { expectedUserId: userId, name, pairingHash }) => {
        await requireOwner(ctx, userId);
        if (!/^[0-9a-f]{64}$/.test(pairingHash)) throw new ConvexError('接続コードが無効です。');
        const existing = (await botsFor(ctx, userId)).find(bot => bot.name === name);
        if (existing && connected(existing)) throw new ConvexError('このBotは接続済みです。');
        if (existing?.viaMcp) throw new ConvexError('ChatGPT Dotsの接続はプラグインで行ってください。');
        const duplicate = await ctx.db.query('agentBots').withIndex('by_pairing', q => q.eq('pairingHash', pairingHash)).first();
        if (duplicate) throw new ConvexError('別の接続コードを発行してください。');
        const expiresAt = Date.now() + pairingLifetime;
        if (existing) await ctx.db.patch(existing._id, { pairingHash, expiresAt });
        else await ctx.db.insert('agentBots', { userId, name, pairingHash, expiresAt });
    },
});

export const prepareDot = mutation({
    args: owner,
    handler: async (ctx, { expectedUserId: userId }) => {
        await requireOwner(ctx, userId);
        const existing = await dotFor(ctx, userId);
        if (existing && connected(existing)) throw new ConvexError('このBotは接続済みです。');
        const pending = { viaMcp: true as const, expiresAt: Date.now() + pairingLifetime };
        if (existing) await ctx.db.patch(existing._id, { ...pending, pairingHash: undefined });
        else await ctx.db.insert('agentBots', { userId, name: 'ChatGPT Dots', ...pending });
    },
});

export const connectDot = internalMutation({
    args: { userId: v.string() },
    handler: async (ctx, { userId }) => {
        const bot = await dotFor(ctx, userId);
        if (!bot?.viaMcp || !await accountActive(ctx, userId)) return false;
        if (connected(bot)) return true;
        if (!bot.expiresAt || bot.expiresAt <= Date.now()) return false;
        await ctx.db.patch(bot._id, { connectedAt: Date.now(), expiresAt: undefined });
        return true;
    },
});

export const disconnect = mutation({
    args: { ...owner, botId: v.id('agentBots') },
    handler: async (ctx, { expectedUserId, botId }) => {
        await requireOwner(ctx, expectedUserId);
        const bot = await ctx.db.get(botId);
        if (!bot || bot.userId !== expectedUserId) return;
        await ctx.db.delete(botId);
        for (const state of ['queued', 'running', 'question'] as const) {
            const rows = await ctx.db.query('agentRuns').withIndex('by_bot_state', q => q.eq('botId', botId).eq('state', state)).collect();
            for (const row of rows) await ctx.db.patch(row._id, { state: 'cancelled', headline: '', updatedAt: Date.now() });
        }
    },
});

export const pair = internalMutation({
    args: { pairingHash: v.string(), tokenHash: v.string() },
    handler: async (ctx, { pairingHash, tokenHash }) => {
        const bot = await ctx.db.query('agentBots').withIndex('by_pairing', q => q.eq('pairingHash', pairingHash)).unique();
        if (!bot || bot.viaMcp || !bot.expiresAt || bot.expiresAt <= Date.now() || !await accountActive(ctx, bot.userId)) return false;
        await ctx.db.patch(bot._id, { pairingHash: undefined, expiresAt: undefined, tokenHash, connectedAt: Date.now() });
        return true;
    },
});

const credential = v.union(v.object({ tokenHash: v.string() }), v.object({ dotUserId: v.string() }));

async function authenticatedBot(ctx: MutationCtx, auth: Infer<typeof credential>) {
    const viaMcp = 'dotUserId' in auth;
    const bot = viaMcp
        ? await dotFor(ctx, auth.dotUserId)
        : await ctx.db.query('agentBots').withIndex('by_token', q => q.eq('tokenHash', auth.tokenHash)).unique();
    if (!bot || !!bot.viaMcp !== viaMcp || !connected(bot) || !await accountActive(ctx, bot.userId)) return null;
    if (!bot.lastSeen || Date.now() - bot.lastSeen > 300_000) await ctx.db.patch(bot._id, { lastSeen: Date.now() });
    return bot;
}

export const claim = internalMutation({
    args: { credential, requestId: v.optional(v.string()) },
    handler: async (ctx, { credential, requestId }) => {
        const bot = await authenticatedBot(ctx, credential);
        if (!bot) return null;
        if (bot.viaMcp && !requestId) return { job: null };
        const run = bot.viaMcp
            ? await ctx.db.query('agentRuns').withIndex('by_bot_request', q => q.eq('botId', bot._id).eq('requestId', requestId)).unique()
            : await ctx.db.query('agentRuns').withIndex('by_bot_state', q => q.eq('botId', bot._id).eq('state', 'queued')).first();
        if (!run || run.state !== 'queued' || run.userId !== bot.userId || run.updatedAt + lifetime <= Date.now()) return { job: null };
        const task = await currentInput(ctx, run);
        const content = await ctx.db.get(run.contentId);
        if (!task || content?.userId !== bot.userId) return { job: null };
        await ctx.db.patch(run._id, { state: 'running', updatedAt: Date.now() });
        return { job: { taskId: run.taskId, attempt: run.attempt, ...task, answers: content.answers,
            previousDraft: content.draft, revision: content.revision } };
    },
});

export const report = internalMutation({
    args: { credential, taskId: v.string(), attempt: v.number(), headline: v.string(), body: v.string(),
        kind: v.union(v.literal('progress'), v.literal('question'), v.literal('result'), v.literal('failed')) },
    handler: async (ctx, { credential, taskId, attempt, kind, headline, body }) => {
        const bot = await authenticatedBot(ctx, credential);
        if (!bot) return null;
        const run = await runFor(ctx, bot.userId, taskId);
        if (!run || run.botId !== bot._id || run.attempt !== attempt || run.state !== 'running' || !await currentInput(ctx, run)) return false;
        const content = await ctx.db.get(run.contentId);
        if (content?.userId !== bot.userId) return false;
        if (kind === 'question' && content.answers.length >= 20) return false;
        if (kind === 'result') await ctx.db.patch(run.contentId, { draft: body, revision: undefined, context: undefined });
        else await ctx.db.patch(run.contentId, { context: body });
        await ctx.db.patch(run._id, { state: kind === 'progress' ? 'running' : kind, headline, updatedAt: Date.now() });
        return true;
    },
});

async function stopAuto(ctx: MutationCtx, bot: Doc<'agentBots'>) {
    await ctx.db.patch(bot._id, { autoNonce: undefined, autoPendingUntil: undefined, autoRequestIds: undefined, subscription: undefined });
    if (!bot.subscription) return;
    for (const row of await queuedFor(ctx, bot)) {
        if (row.event) await ctx.db.patch(row._id, { event: undefined, requestId: crypto.randomUUID() });
    }
}

export const setDotAuto = mutation({
    args: { ...owner, enabled: v.boolean(), includeRequestIds: v.optional(v.array(v.string())) },
    handler: async (ctx, { expectedUserId, enabled, includeRequestIds }) => {
        await requireOwner(ctx, expectedUserId);
        const bot = await dotFor(ctx, expectedUserId);
        if (!bot?.viaMcp || !connected(bot)) throw new ConvexError('ChatGPT Dotsを接続してください。');
        if (enabled && bot.subscription && bot.subscription.expiresAt > Date.now()) return;
        await stopAuto(ctx, bot);
        if (!enabled) return;
        // An empty selection opts in to new requests during setup. Older clients omit the field.
        const autoRequestIds = includeRequestIds?.length
            ? selectedRequests(bot, await queuedFor(ctx, bot), includeRequestIds).map(row => row.requestId) : includeRequestIds;
        await ctx.db.patch(bot._id, { autoPendingUntil: Date.now() + pairingLifetime, autoNonce: crypto.randomUUID(), autoRequestIds });
    },
});

const subscriptionKey = { userId: v.string(), id: v.string() };

async function permittedDot(ctx: QueryCtx, userId: string, id: string) {
    const bot = await dotFor(ctx, userId);
    if (!bot?.viaMcp || !connected(bot) || !bot.autoNonce || !await accountActive(ctx, userId)) return null;
    const allowed = bot.subscription
        ? bot.subscription.id === id && bot.subscription.expiresAt > Date.now()
        : (bot.autoPendingUntil ?? 0) > Date.now();
    return allowed ? bot : null;
}

export const subscription = internalMutation({
    args: subscriptionKey,
    handler: async (ctx, { userId, id }) => {
        const bot = await permittedDot(ctx, userId, id);
        return bot ? { nonce: bot.autoNonce, current: bot.subscription } : null;
    },
});

export const subscribe = internalMutation({
    args: { ...subscriptionKey, nonce: v.string(), box: v.string(), expiresAt: v.number(), verifiedAt: v.number() },
    handler: async (ctx, { userId, nonce, ...subscription }) => {
        const bot = await permittedDot(ctx, userId, subscription.id);
        if (!bot || bot.autoNonce !== nonce || subscription.expiresAt <= Date.now()) return false;
        await ctx.db.patch(bot._id, { subscription, autoNonce: crypto.randomUUID(), autoPendingUntil: undefined, autoRequestIds: undefined });
        if (!bot.subscription && bot.autoRequestIds?.length) {
            for (const row of selectedRequests(bot, await queuedFor(ctx, bot), bot.autoRequestIds)) {
                const event = newEvent({ ...bot, subscription }, Date.now());
                if (!event || !await currentInput(ctx, row)) continue;
                await ctx.db.patch(row._id, { event });
                await ctx.scheduler.runAfter(0, internal.dotDelivery.send, { id: row._id, eventId: event.id });
            }
        }
        await ctx.scheduler.runAt(subscription.expiresAt, internal.agent.expireSubscription,
            { botId: bot._id, expiresAt: subscription.expiresAt });
        return true;
    },
});

export const expireSubscription = internalMutation({
    args: { botId: v.id('agentBots'), expiresAt: v.number() },
    handler: async (ctx, { botId, expiresAt }) => {
        const bot = await ctx.db.get(botId);
        if (bot?.subscription?.expiresAt === expiresAt && expiresAt <= Date.now()) await stopAuto(ctx, bot);
    },
});

export const unsubscribe = internalMutation({
    args: subscriptionKey,
    handler: async (ctx, { userId, id }) => {
        const bot = await dotFor(ctx, userId);
        if (bot?.subscription?.id === id) await stopAuto(ctx, bot);
        return {};
    },
});

function newEvent(bot: Doc<'agentBots'>, at: number) {
    if (!bot.viaMcp || !bot.subscription || bot.subscription.expiresAt <= at) return;
    return { id: crypto.randomUUID(), subscriptionId: bot.subscription.id, at, tries: 0, state: 'pending' as const };
}

export const renotify = mutation({
    args: { ...target, expectedAttempt: v.number() },
    handler: async (ctx, { expectedUserId, taskId, expectedAttempt }) => {
        await requireOwner(ctx, expectedUserId);
        const run = await runFor(ctx, expectedUserId, taskId);
        if (!run?.requestId || run.state !== 'queued' || run.attempt !== expectedAttempt || run.updatedAt + lifetime <= Date.now()) {
            throw new ConvexError('この依頼は再通知できません。');
        }
        const bot = await ctx.db.get(run.botId);
        const event = bot?.userId === expectedUserId && newEvent(bot, Date.now());
        if (!event) throw new ConvexError('自動受取の設定を確認してください。');
        if (run.event && run.event.state !== 'failed' && event.at - run.event.at < 30_000) {
            throw new ConvexError('再通知は前回の通知から30秒後にできます。');
        }
        if (!await currentInput(ctx, run)) return;
        await ctx.db.patch(run._id, { event });
        await ctx.scheduler.runAfter(0, internal.dotDelivery.send, { id: run._id, eventId: event.id });
    },
});

const delivery = { id: v.id('agentRuns'), eventId: v.string() };
export const deliveryTarget = internalMutation({
    args: delivery,
    handler: async (ctx, { id, eventId }) => {
        const run = await ctx.db.get(id);
        if (!run?.requestId || run.event?.id !== eventId || run.event.state !== 'pending' || run.state !== 'queued'
            || run.updatedAt + lifetime <= Date.now()) return null;
        const bot = await ctx.db.get(run.botId);
        if (bot?.userId !== run.userId || bot.subscription?.id !== run.event.subscriptionId
            || bot.subscription.expiresAt <= Date.now() || !await currentInput(ctx, run)) return null;
        return { userId: run.userId, subscriptionId: bot.subscription.id, box: bot.subscription.box,
            requestId: run.requestId, at: run.event.at };
    },
});

export const deliveryResult = internalMutation({
    args: { ...delivery, status: v.number() },
    handler: async (ctx, { id, eventId, status }) => {
        const run = await ctx.db.get(id);
        if (run?.event?.id !== eventId || run.event.state !== 'pending' || run.state !== 'queued') return;
        const bot = await ctx.db.get(run.botId);
        if (bot?.subscription?.id !== run.event.subscriptionId) return;
        if (status === 410) return await stopAuto(ctx, bot);
        const retryable = !status || status === 408 || status === 429 || status >= 500;
        const delay = retryable && [5_000, 30_000, 120_000, 600_000][run.event.tries];
        const state = status >= 200 && status < 300 ? 'sent' : delay ? 'pending' : 'failed';
        await ctx.db.patch(id, { event: { ...run.event, state, tries: run.event.tries + 1 } });
        if (delay) await ctx.scheduler.runAfter(delay, internal.dotDelivery.send, { id, eventId });
    },
});
