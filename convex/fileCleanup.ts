import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { coerceAttachments, liveAttachments } from "../src/lib/attachments";

const ownersFor = (ctx: MutationCtx, userId: string, itemId: string) =>
    ctx.db.query("fileOwners").withIndex("by_user_item", (q) => q.eq("userId", userId).eq("itemId", itemId));

// Keep replies through the undo window. Recheck both the tombstone and the specific deletion at expiry.
export async function reconcileReplyDeletion(ctx: MutationCtx, row: Doc<'syncItems'>) {
    const run = await ctx.db.query('agentRuns').withIndex('by_user_task', q =>
        q.eq('userId', row.userId).eq('taskId', row.itemId)).unique();
    if (!run) return;
    if (!row.deletedAt) {
        await ctx.db.patch(run._id, { purgeAt: undefined });
        return;
    }
    const purgeAt = Date.now() + 86_400_000;
    const active = run.state === 'running' || run.state === 'queued';
    await ctx.db.patch(run._id, { purgeAt, fileKey: undefined, ...(active
        ? { state: 'cancelled' as const, headline: '', event: undefined, requestId: undefined } : {}) });
    await ctx.scheduler.runAt(purgeAt, internal.fileCleanup.purgeReply, { id: row._id, runId: run._id, purgeAt });
}

export const purgeReply = internalMutation({
    args: { id: v.id('syncItems'), runId: v.id('agentRuns'), purgeAt: v.number() },
    handler: async (ctx, { id, runId, purgeAt }) => {
        const item = await ctx.db.get(id);
        const run = await ctx.db.get(runId);
        if (!item?.deletedAt || !run || run.purgeAt !== purgeAt ||
            run.userId !== item.userId || run.taskId !== item.itemId) return;
        const content = await ctx.db.get(run.contentId);
        if (content?.userId === run.userId) await ctx.db.delete(content._id);
        await ctx.db.delete(runId);
    },
});

/** タスク削除の取り消しと端末間の同期が届くまで、ファイルの実体だけを残す。 */
export async function cleanupSyncedFiles(ctx: MutationCtx, row: Doc<"syncItems">, payload: Record<string, unknown> | null) {
    if (!row.deletedAt) {
        if (payload) await cleanupFiles(ctx, row.userId, row.itemId, payload.attachments, false);
        return;
    }
    if (!await ownersFor(ctx, row.userId, row.itemId).first()) return;
    await ctx.scheduler.runAfter(60_000, internal.fileCleanup.afterTaskDeletion, {
        id: row._id, deletedAt: row.deletedAt, updatedAt: row.updatedAt,
    });
}

export const afterTaskDeletion = internalMutation({
    args: { id: v.id("syncItems"), deletedAt: v.number(), updatedAt: v.number() },
    handler: async (ctx, { id, deletedAt, updatedAt }) => {
        const row = await ctx.db.get(id);
        if (!row || row.deletedAt !== deletedAt || row.updatedAt !== updatedAt) return;
        await cleanupFiles(ctx, row.userId, row.itemId, undefined, true);
    },
});

/** 同期後も参照が残っているファイルは保ち、外されたものだけ実体を消す。 */
export async function cleanupFiles(
    ctx: MutationCtx,
    userId: string,
    itemId: string,
    attachments: unknown,
    itemDeleted: boolean
): Promise<void> {
    const owners = await ownersFor(ctx, userId, itemId).collect();
    if (owners.length === 0) return;

    const live = liveAttachments(coerceAttachments(attachments));
    for (const owner of owners) {
        if (!itemDeleted && live.some((att) =>
            att.id === owner.attachmentId && att.kind === "file" && att.storageId === owner.storageId
        )) continue;
        await ctx.storage.delete(owner.storageId);
        await ctx.db.delete(owner._id);
    }
}
