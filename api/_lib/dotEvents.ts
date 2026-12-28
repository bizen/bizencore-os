import { ProtocolError, type McpServer, type ServerCapabilities, type ServerContext } from '@modelcontextprotocol/server';
import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { openDestination, sealDestination } from '../../shared/dotSecret.js';
import { validateDestination, verifyDestination, type DotDestination } from '../../shared/dotWebhook.js';

const name = 'terminal.job.queued';
const week = 7 * 24 * 60 * 60_000;
const definition = {
  name,
  description: 'A request assigned to ChatGPT Dots in Terminal is ready. For each data.request_id call claim_dot_job with that exact request_id. Skip null jobs. Reply using report_dot_job only.',
  delivery: ['webhook'],
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  payloadSchema: { type: 'object', properties: { request_id: { type: 'string' } },
    required: ['request_id'], additionalProperties: false },
};
const subscription = z.object({
  name: z.literal(name), arguments: z.strictObject({}).default({}),
  delivery: z.object({ mode: z.literal('webhook'), url: z.string().max(4096) }),
});
const params = subscription.extend({
  delivery: subscription.shape.delivery.extend({ secret: z.string() }),
  cursor: z.null().optional(), ttlMs: z.number().int().positive().nullish(),
});
type Store = (ctx: ServerContext, path: string, body: Record<string, unknown>) => Promise<unknown>;
type Permission = { nonce: string; current?: { box: string; verifiedAt: number } };

function principal(ctx: ServerContext) {
  const auth = ctx.http?.authInfo;
  const userId = auth?.extra?.userId;
  if (auth?.clientId !== 'https://chatgpt.com/oauth/client.json' || typeof userId !== 'string' || !userId) return null;
  return { userId, clientId: auth.clientId };
}

export function registerDotEvents(server: McpServer, store: Store, key: string) {
  // MCP Events is a draft extension outside the SDK's core capability types.
  server.server.registerCapabilities({ events: {} } as ServerCapabilities);
  function subscriptionId(ctx: ServerContext, url: string) {
    const owner = principal(ctx);
    if (!owner) throw new ProtocolError(-32001, 'Use the ChatGPT plugin.');
    const { userId, clientId } = owner;
    const id = 'sub_' + createHmac('sha256', key).update(JSON.stringify([userId, clientId, name, {}, url])).digest('hex');
    return { userId, id };
  }
  server.server.setRequestHandler('events/list', { params: z.object({}).default({}) }, async (_, ctx) =>
    ({ events: principal(ctx) ? [definition] : [] }));
  server.server.setRequestHandler('events/subscribe', { params }, async ({ delivery, ttlMs }, ctx) => {
    const { url, secret } = delivery;
    const { userId, id } = subscriptionId(ctx, url);
    const destination: DotDestination = { url, secret };
    try {
      validateDestination(destination);
    } catch {
      throw new ProtocolError(-32602, 'Invalid webhook destination.');
    }
    const permission = await store(ctx, 'dot/subscription', { id }) as Permission | null;
    if (!permission) throw new ProtocolError(-32001, 'Enable automatic receipt in Terminal and retry within 10 minutes.');
    const { nonce, current } = permission;
    let verifiedAt = current?.verifiedAt ?? 0;
    if (current) {
      const previous = openDestination(key, userId, id, current.box);
      if (previous.secret !== secret) {
        verifiedAt = 0;
        destination.previousSecret = previous.secret;
        destination.previousUntil = Date.now() + 300_000;
      } else if (previous.previousUntil && previous.previousUntil > Date.now()) {
        destination.previousSecret = previous.previousSecret;
        destination.previousUntil = previous.previousUntil;
      }
    }
    if (Date.now() - verifiedAt >= 300_000) {
      try {
        await verifyDestination({ url, secret }, id);
      } catch (error) {
        const reason = error instanceof Error && error.message === 'Webhook timeout' ? 'timeout' : 'challenge_failed';
        throw new ProtocolError(-32015, 'CallbackEndpointError', { reason });
      }
      verifiedAt = Date.now();
    }
    const expiresAt = Date.now() + Math.min(ttlMs ?? week, week);
    const box = sealDestination(key, userId, id, destination);
    if (!await store(ctx, 'dot/subscribe', { id, nonce, box, expiresAt, verifiedAt })) {
      throw new ProtocolError(-32001, 'Subscription permission changed. Check Terminal.');
    }
    return { id, refreshBefore: new Date(expiresAt).toISOString(), cursor: null, truncated: false };
  });
  server.server.setRequestHandler('events/unsubscribe', { params: subscription }, async ({ delivery }, ctx) => {
    const { id } = subscriptionId(ctx, delivery.url);
    await store(ctx, 'dot/unsubscribe', { id });
    return {};
  });
}
