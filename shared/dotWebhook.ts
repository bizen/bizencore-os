import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import dns from 'node:dns';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import ipaddr from 'ipaddr.js';
import { Webhook } from 'standardwebhooks';

export type DotDestination = {
  url: string;
  secret: string;
  previousSecret?: string;
  previousUntil?: number;
};

type DotEvent = {
  eventId: string;
  name: string;
  timestamp: string;
  data: { request_id: string };
  cursor: null;
};

function validSecret(secret: string) {
  if (typeof secret !== 'string' || !secret.startsWith('whsec_') || secret.length > 94) return false;
  const encoded = secret.slice(6);
  const bytes = Buffer.from(encoded, 'base64');
  return bytes.length >= 24 && bytes.length <= 64 && bytes.toString('base64') === encoded;
}

export function validateDestination(d: DotDestination): void {
  const invalid = new Error('Invalid webhook destination');
  if (typeof d?.url !== 'string' || d.url.length > 4096 || /[\s\\#]/.test(d.url) ||
      !/^https:\/\/[^/@?]+(?:[/?]|$)/i.test(d.url) || !URL.canParse(d.url) ||
      !validSecret(d.secret) || (d.previousSecret !== undefined && !validSecret(d.previousSecret))) {
    throw invalid;
  }
  const url = new URL(d.url);
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*(?:chatgpt|openai)\.com$/.test(url.hostname)) {
    throw invalid;
  }
}

function isPublic({ address, family }: dns.LookupAddress) {
  if (!ipaddr.isValid(address) || address.includes('%')) return false;
  const ip = ipaddr.parse(address);
  if (ip.range() !== 'unicast') return false;
  if (ip.kind() === 'ipv4') return family === 4;
  // Limit IPv6 to global unicast (2000::/3), excluding special ranges above.
  return family === 6 && (ip.toByteArray()[0] & 0xe0) === 0x20;
}

// TLS still sees the original hostname. The socket receives only addresses checked here.
const publicLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { all: true }, (error, addresses) => {
    if (error || !addresses.length || !addresses.every(isPublic)) {
      return callback(new Error('Webhook address unavailable'), '', 0);
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

async function post(d: DotDestination, subscriptionId: string, id: string, payload: DotEvent | { type: 'verification'; challenge: string }) {
  validateDestination(d);
  const signal = AbortSignal.timeout(10_000);
  try {
    const body = JSON.stringify(payload);
    const length = Buffer.byteLength(body);
    if (length > 256 * 1024) throw new Error();
    const now = new Date();
    const signatures = [new Webhook(d.secret).sign(id, now, body)];
    if (d.previousSecret && d.previousUntil && d.previousUntil > now.getTime()) {
      signatures.push(new Webhook(d.previousSecret).sign(id, now, body));
    }
    return await new Promise<{ status: number; echo?: string }>((resolve, reject) => {
      const req = https.request(new URL(d.url), {
        method: 'POST', agent: false, lookup: publicLookup, signal, rejectUnauthorized: true,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': length,
          'webhook-id': id,
          'webhook-timestamp': String(Math.floor(now.getTime() / 1000)),
          'webhook-signature': signatures.join(' '),
          'X-MCP-Subscription-Id': subscriptionId,
        },
      }, res => {
        const status = res.statusCode ?? 0;
        res.on('error', reject);
        if (status < 200 || status > 599) {
          res.destroy();
          return reject();
        }
        if (!('challenge' in payload) || status >= 300) {
          res.destroy();
          return resolve({ status });
        }
        let size = 0;
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > 16 * 1024) {
            reject();
            res.destroy();
          } else {
            chunks.push(chunk);
          }
        });
        res.on('end', () => resolve({ status, echo: Buffer.concat(chunks).toString('utf8') }));
      });
      req.on('error', reject);
      req.on('close', reject); // A connection can close without a final HTTP response.
      req.end(body);
    });
  } catch {
    throw new Error(signal.aborted ? 'Webhook timeout' : 'Webhook request failed');
  }
}

export async function verifyDestination(d: DotDestination, subscriptionId: string): Promise<void> {
  const challenge = randomBytes(32).toString('base64url');
  const { echo } = await post(d, subscriptionId, randomUUID(), { type: 'verification', challenge });
  if (echo) {
    try {
      const value: unknown = JSON.parse(echo)?.challenge;
      if (typeof value === 'string' && Buffer.byteLength(value) === challenge.length &&
          timingSafeEqual(Buffer.from(value), Buffer.from(challenge))) return;
    } catch {
      // Never expose the callback body in a JSON parse error.
    }
  }
  throw new Error('Webhook challenge failed');
}

export async function deliverEvent(d: DotDestination, subscriptionId: string, event: DotEvent): Promise<number> {
  const { eventId, name, timestamp, data } = event;
  const { status } = await post(d, subscriptionId, eventId, {
    eventId, name, timestamp, data: { request_id: data.request_id }, cursor: null,
  });
  return status;
}
