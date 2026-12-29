import { v } from 'convex/values';
export const notificationPreferences = v.object({
  language: v.optional(v.union(v.literal('ja'), v.literal('en'))),
  deadline: v.boolean(), morning: v.boolean(), completion: v.boolean(), morningTime: v.string(),
  botAction: v.optional(v.boolean()), botResult: v.optional(v.boolean()),
});
export const pushSubscription = v.object({ endpoint: v.string(), keys: v.object({ p256dh: v.string(), auth: v.string() }) });
export const noticeFields = {
  key: v.string(),
  kind: v.union(v.literal('deadline'), v.literal('morning'), v.literal('completion'), v.literal('botAction'), v.literal('botResult')),
  title: v.string(), body: v.string(), taskId: v.optional(v.string()), inbox: v.optional(v.boolean()), expiresAt: v.number(),
};
