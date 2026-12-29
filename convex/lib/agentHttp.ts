import { parseReplyExtras } from '../../shared/agentReply';
import { httpAction } from '../_generated/server';
import { internal } from '../_generated/api';

function json(value: unknown, status = 200) {
    return Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
}

const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
const digest = async (value: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))));

export function parseAgentReport(value: unknown) {
    if (!value || typeof value !== 'object') return null;
    const { taskId, attempt, kind, headline, body = '', choices, resources, steps } = value as Record<string, unknown>;
    if (typeof taskId !== 'string' || !taskId || taskId.length > 512 ||
        typeof attempt !== 'number' || !Number.isSafeInteger(attempt) || attempt < 1 ||
        (kind !== 'progress' && kind !== 'question' && kind !== 'result' && kind !== 'failed') ||
        typeof headline !== 'string' || !headline.trim() || headline.length > 120 ||
        typeof body !== 'string' || body.length > 16000 || (kind === 'result' && !body.trim())) return null;
    const extras = parseReplyExtras(kind, choices, resources, steps);
    if (!extras) return null;
    return { taskId, attempt, kind, headline: headline.trim(), body: body.trim(), ...extras } as const;
}

// Credentials stay in the request header. Only digests enter Convex mutation arguments.
export const agentHttp = httpAction(async (ctx, request) => {
    const secret = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('Authorization') ?? '')?.[1];
    const unauthorized = () => json({ error: 'Invalid or expired credential' }, 401);
    if (!secret) return unauthorized();
    const path = new URL(request.url).pathname;
    const tokenHash = await digest(secret);
    if (path === '/agent/pair') {
        const token = hex(crypto.getRandomValues(new Uint8Array(32)));
        const ok = await ctx.runMutation(internal.agent.pair, { pairingHash: tokenHash, tokenHash: await digest(token) });
        return ok ? json({ token }) : unauthorized();
    }
    if (path === '/agent/claim') {
        const result = await ctx.runMutation(internal.agent.claim, { credential: { tokenHash } });
        return result ? json(result) : unauthorized();
    }
    if (Number(request.headers.get('Content-Length')) > 100_000) return json({ error: 'Request too large' }, 413);
    const report = parseAgentReport(await request.json().catch(() => null));
    if (!report) {
        return json({ error: 'Provide taskId, attempt, kind, headline (1-120 chars), body (up to 16000 chars, required for result), optional question choices and HTTP(S) resources, optional steps on result' }, 400);
    }
    const accepted = await ctx.runMutation(internal.agent.report, { credential: { tokenHash }, ...report });
    if (accepted === null) return unauthorized();
    return accepted ? json({ accepted }) : json({ error: 'No matching active request. Stop working on this attempt.' }, 409);
});
