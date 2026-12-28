'use node';

import { v } from 'convex/values';
import { internalAction } from './_generated/server';
import { internal } from './_generated/api';
import { openDestination } from '../shared/dotSecret';
import { deliverEvent } from '../shared/dotWebhook';

export const send = internalAction({
    args: { id: v.id('agentRuns'), eventId: v.string() },
    handler: async (ctx, args): Promise<void> => {
        const target = await ctx.runMutation(internal.agent.deliveryTarget, args);
        if (!target) return;
        const { userId, subscriptionId, box, at, requestId } = target;
        let status = 0;
        try {
            const destination = openDestination(process.env.MCP_SHARED_SECRET ?? '', userId, subscriptionId, box);
            status = await deliverEvent(destination, subscriptionId, {
                eventId: args.eventId, name: 'terminal.job.queued', timestamp: new Date(at).toISOString(),
                data: { request_id: requestId }, cursor: null,
            });
        } catch {
            // Network errors may contain sensitive callback URLs. Persist only a retryable status.
        }
        await ctx.runMutation(internal.agent.deliveryResult, { ...args, status });
    },
});
