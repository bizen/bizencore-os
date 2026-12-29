import { internalMutation, mutation, query } from "./_generated/server";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { changedGroups, mergeItems } from "../src/lib/itemMerge";
import { coerceAttachments } from "../src/lib/attachments";
import { cleanupSyncedFiles, reconcileReplyDeletion } from "./fileCleanup";
import { notificationStateChanged, wakeNotificationChecks } from './notificationChecks';
import { isTimeZone } from "../src/lib/taskDates";
import { accountActive, requireActiveAccount } from './accountAccess';
import { advanceAutomaticPlan } from './agent';
import { refreshPatrolTimeZone } from './grokBot';

export const getTimeZone = query({
    args: {},
    handler: async (ctx) => {
        const identity = await ctx.auth.getUserIdentity();
        if (!identity || !(await accountActive(ctx, identity.subject))) return null;
        const row = await ctx.db.query("userPreferences")
            .withIndex("by_user", (q) => q.eq("userId", identity.subject)).unique();
        return row ? { timeZone: row.timeZone, automatic: row.automatic } : null;
    },
});

export const setTimeZone = mutation({
    args: { timeZone: v.string(), automatic: v.boolean() },
    handler: async (ctx, { timeZone, automatic }) => {
        const identity = await ctx.auth.getUserIdentity();
        if (!identity) throw new Error("Unauthorized");
        await requireActiveAccount(ctx, identity.subject);
        if (!isTimeZone(timeZone)) throw new Error("Invalid IANA time zone");
        const existing = await ctx.db.query("userPreferences")
            .withIndex("by_user", (q) => q.eq("userId", identity.subject)).unique();
        const timeZoneChanged = existing?.timeZone !== timeZone;
        if (existing) await ctx.db.patch(existing._id, { timeZone, automatic, updatedAt: Date.now() });
        else await ctx.db.insert("userPreferences", { userId: identity.subject, timeZone, automatic, updatedAt: Date.now() });
        if (timeZoneChanged) {
            await wakeNotificationChecks(ctx, identity.subject, true);
            await refreshPatrolTimeZone(ctx, identity.subject, timeZone);
        }
    },
});

const syncItemValidator = v.object({
    itemId: v.string(),
    updatedAt: v.number(),
    deletedAt: v.optional(v.number()),
    payload: v.string(),
});

/** 実際に MCP を利用した接続元のみ。現在の OAuth 認可状態とは区別する。 */
export const listMcpConnections = query({
    args: {},
    handler: async (ctx) => {
        const identity = await ctx.auth.getUserIdentity();
        if (!identity || !(await accountActive(ctx, identity.subject))) return null;
        const rows = await ctx.db.query("mcpConnections")
            .withIndex("by_user", (q) => q.eq("userId", identity.subject))
            .collect();
        return rows.map(({ clientId, clientName, lastUsedAt }) => ({ clientId, clientName, lastUsedAt }))
            .sort((a, b) => b.lastUsedAt - a.lastUsedAt);
    },
});

export const touchMcpConnection = internalMutation({
    args: { userId: v.string(), clientId: v.string(), clientName: v.optional(v.string()) },
    handler: async (ctx, { userId, clientId, clientName }) => {
        await requireActiveAccount(ctx, userId);
        if (!clientId || clientId === "unknown" || clientId.length > 512) return;
        const name = clientName?.trim().slice(0, 256) || undefined;
        const existing = await ctx.db.query("mcpConnections")
            .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", clientId))
            .unique();
        if (existing) {
            await ctx.db.patch(existing._id, { lastUsedAt: Date.now(), clientName: name ?? existing.clientName });
        } else {
            await ctx.db.insert("mcpConnections", { userId, clientId, clientName: name, lastUsedAt: Date.now() });
        }
    },
});

interface PayloadItem {
    updatedAt: number;
    deletedAt?: number;
    [key: string]: unknown;
}

function readPayload(row: {
    updatedAt: number;
    deletedAt?: number;
    payload: string;
}): PayloadItem | null {
    try {
        const raw = JSON.parse(row.payload) as unknown;
        if (typeof raw !== "object" || raw === null) return null;
        // 行の updatedAt / deletedAt を正とする。payload の中の値は古いことがある
        const item: PayloadItem = { ...(raw as object), updatedAt: row.updatedAt };
        if (row.deletedAt) item.deletedAt = row.deletedAt;
        else delete item.deletedAt;
        return item;
    } catch {
        return null;
    }
}

/**
 * 既にある行と、送られてきた行を欄ごとに合わせる（src/lib/itemMerge.ts）。
 * 行ごとに新しい方を採ると、別々の欄への同時の変更が黙って消えるため。
 */
export function mergeRows(
    existing: { updatedAt: number; deletedAt?: number; payload: string },
    incoming: { updatedAt: number; deletedAt?: number; payload: string }
): { updatedAt: number; deletedAt: number | undefined; payload: string } | null {
    const a = readPayload(existing);
    const b = readPayload(incoming);
    if (!a || !b) return null;
    const merged = mergeItems(a, b);
    return {
        updatedAt: merged.updatedAt,
        deletedAt: merged.deletedAt,
        payload: JSON.stringify(merged),
    };
}

/** サインイン中のユーザーのアイテムを全部返す。ローカルとは欄ごとに突き合わせる */
export const pull = query({
    args: {},
    handler: async (ctx) => {
        const identity = await ctx.auth.getUserIdentity();
        if (!identity || !(await accountActive(ctx, identity.subject))) return null;

        const rows = await ctx.db
            .query("syncItems")
            .withIndex("by_user", (q) => q.eq("userId", identity.subject))
            .collect();

        return rows.map((row) => ({
            itemId: row.itemId,
            updatedAt: row.updatedAt,
            deletedAt: row.deletedAt,
            payload: row.payload,
        }));
    },
});

/** タスクに結びついたファイルだけ、そのユーザーへダウンロード URL を返す。 */
export const fileUrl = query({
    args: { taskId: v.string(), attachmentId: v.string() },
    handler: async (ctx, { taskId, attachmentId }) => {
        const identity = await ctx.auth.getUserIdentity();
        if (!identity || !(await accountActive(ctx, identity.subject))) return null;
        const row = await ctx.db.query("syncItems")
            .withIndex("by_user_item", (q) => q.eq("userId", identity.subject).eq("itemId", taskId))
            .unique();
        if (!row || row.deletedAt) return null;
        let attachments;
        try {
            attachments = coerceAttachments((JSON.parse(row.payload) as { attachments?: unknown }).attachments);
        } catch {
            return null;
        }
        const file = attachments?.find((att) => att.id === attachmentId && att.kind === "file" && !att.deletedAt);
        if (!file?.storageId) return null;
        const owners = await ctx.db.query("fileOwners")
            .withIndex("by_user_item", (q) => q.eq("userId", identity.subject).eq("itemId", taskId))
            .collect();
        if (!owners.some((owner) => owner.attachmentId === attachmentId && owner.storageId === file.storageId)) return null;
        try {
            return await ctx.storage.getUrl(file.storageId as Id<"_storage">);
        } catch {
            return null;
        }
    },
});

/** ローカルで更新された分を送る。既にある行とは欄ごとに新しい方を採る */
export const push = mutation({
    args: { items: v.array(syncItemValidator) },
    handler: async (ctx, { items }) => {
        const identity = await ctx.auth.getUserIdentity();
        if (!identity) throw new Error("Unauthorized");
        await requireActiveAccount(ctx, identity.subject);

        let checkNotifications = false;
        const completedSteps = new Set<string>();
        for (const item of items) {
            const existing = await ctx.db
                .query("syncItems")
                .withIndex("by_user_item", (q) =>
                    q.eq("userId", identity.subject).eq("itemId", item.itemId)
                )
                .unique();

            if (!existing) {
                await ctx.db.insert("syncItems", {
                    userId: identity.subject,
                    itemId: item.itemId,
                    updatedAt: item.updatedAt,
                    deletedAt: item.deletedAt,
                    payload: item.payload,
                });
                checkNotifications ||= notificationStateChanged(null, item);
                continue;
            }

            const merged = mergeRows(existing, item);
            if (!merged) {
                // 中身が読めないときは、以前どおり行ごとに新しい方
                if (existing.updatedAt >= item.updatedAt) continue;
                checkNotifications ||= notificationStateChanged(existing, item);
                const patch = {
                    updatedAt: item.updatedAt,
                    deletedAt: item.deletedAt,
                    payload: item.payload,
                };
                await ctx.db.patch(existing._id, patch);
                if (!!existing.deletedAt !== !!patch.deletedAt) await reconcileReplyDeletion(ctx, { ...existing, ...patch });
                await cleanupSyncedFiles(ctx, { ...existing, ...patch }, readPayload(item));
                continue;
            }
            if (merged.payload === existing.payload && merged.updatedAt === existing.updatedAt) {
                continue;
            }
            checkNotifications ||= notificationStateChanged(existing, merged);
            await ctx.db.patch(existing._id, merged);
            const raw = JSON.parse(merged.payload) as PayloadItem;
            if (!!existing.deletedAt !== !!merged.deletedAt) await reconcileReplyDeletion(ctx, { ...existing, ...merged });
            // Local organization changes do not alter the information shared with the Bot.
            if (merged.updatedAt > existing.updatedAt) {
                const previous = readPayload(existing);
                if (previous) previous.attachments = coerceAttachments(previous.attachments);
                const changes = previous && changedGroups(previous, raw);
                if (!previous?.done && raw.done && raw.completedBy === 'user' && raw.createdBy === 'ai' &&
                    raw.stepOwner && typeof raw.parentId === 'string') completedSteps.add(raw.parentId);
                if (changes?.every(group => ['collapse', 'position', 'deadline', 'today', 'color', 'estimate', 'kind', 'deleted'].includes(group))) {
                    const run = await ctx.db.query("agentRuns").withIndex("by_user_task", q =>
                        q.eq("userId", identity.subject).eq("taskId", item.itemId)).unique();
                    if (run && run.taskVersion === existing.updatedAt) {
                        await ctx.db.patch(run._id, { taskVersion: merged.updatedAt });
                    }
                }
            }
            await cleanupSyncedFiles(ctx, { ...existing, ...merged }, raw);
        }

        for (const parent of completedSteps) await advanceAutomaticPlan(ctx, identity.subject, parent);
        if (checkNotifications) await wakeNotificationChecks(ctx, identity.subject);
        return { ok: true };
    },
});

/**
 * 旧 tasks / taskListEntries を新しいツリーへ一度だけ移行する。
 * 旧「見出し」はそのままラベル（親ノード）になり、その下に並んでいたタスクが子になる。
 */
export const importLegacy = mutation({
    args: {},
    handler: async (ctx) => {
        const identity = await ctx.auth.getUserIdentity();
        if (!identity) throw new Error("Unauthorized");
        await requireActiveAccount(ctx, identity.subject);

        const already = await ctx.db
            .query("syncItems")
            .withIndex("by_user", (q) => q.eq("userId", identity.subject))
            .first();
        if (already) return { imported: 0 };

        const entries = await ctx.db
            .query("taskListEntries")
            .withIndex("by_user", (q) => q.eq("userId", identity.subject))
            .collect();
        if (entries.length === 0) return { imported: 0 };

        entries.sort((a, b) => a.order - b.order);

        const now = Date.now();
        let rootOrder = 0;
        let childOrder = 0;
        let currentSectionId: string | null = null;
        let imported = 0;

        for (const entry of entries) {
            if (entry.kind === "section") {
                currentSectionId = entry._id;
                childOrder = 0;
                await ctx.db.insert("syncItems", {
                    userId: identity.subject,
                    itemId: entry._id,
                    updatedAt: now,
                    payload: JSON.stringify({
                        type: "section",
                        parentId: null,
                        order: rootOrder++,
                        text: entry.sectionTitle?.trim() || "ラベル",
                        done: false,
                        createdAt: entry._creationTime,
                    }),
                });
                imported += 1;
                continue;
            }

            if (!entry.taskId) continue;
            const task = await ctx.db.get(entry.taskId);
            if (!task || task.userId !== identity.subject) continue;

            await ctx.db.insert("syncItems", {
                userId: identity.subject,
                itemId: task._id,
                updatedAt: now,
                payload: JSON.stringify({
                    type: "task",
                    parentId: currentSectionId,
                    order: currentSectionId ? childOrder++ : rootOrder++,
                    text: task.text,
                    note: task.summary?.trim() || undefined,
                    done: task.done,
                    kind: task.kind,
                    assignedDate: task.assignedDate,
                    createdAt: task.createdAt,
                }),
            });
            imported += 1;
        }

        return { imported };
    },
});
