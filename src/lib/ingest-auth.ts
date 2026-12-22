// Calls from n8n into this app carry the key both already share for the Data Bridge (or INGEST_KEY).
import crypto from 'node:crypto';
import { env } from './env';

function same(a: string, b: string): boolean {
  const h = (v: string) => crypto.createHash('sha256').update(v).digest();
  return b !== '' && crypto.timingSafeEqual(h(a), h(b));
}

export function fromN8n(headers: Headers): boolean {
  return same(headers.get('x-outreach-bridge-key') ?? '', env.bridgeKey) || same(headers.get('x-ingest-key') ?? '', env.ingestKey);
}
