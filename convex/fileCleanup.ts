import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { coerceAttachments, liveAttachments } from "../src/lib/attachments";

const ownersFor = (ctx: MutationCtx, userId: string, itemId: string) =>
    ctx.db.query("fileOwners").withIndex("by_user_item", (q) => q.eq("userId", userId).eq("itemId", itemId));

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
