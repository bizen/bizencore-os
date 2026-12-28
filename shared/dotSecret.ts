import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import type { DotDestination } from './dotWebhook.js';

function key(secret: string) {
  if (!secret) throw new Error('Missing server secret');
  return Buffer.from(hkdfSync('sha256', secret, '', 'terminal/dot-webhook/v1', 32));
}

export function sealDestination(secret: string, userId: string, id: string, destination: DotDestination) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(secret), iv);
  cipher.setAAD(Buffer.from(JSON.stringify([userId, id])));
  const data = Buffer.concat([cipher.update(JSON.stringify(destination)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

export function openDestination(secret: string, userId: string, id: string, box: string): DotDestination {
  const data = Buffer.from(box, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key(secret), data.subarray(0, 12));
  decipher.setAAD(Buffer.from(JSON.stringify([userId, id])));
  decipher.setAuthTag(data.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8'));
}
