// Instant leads: the n8n form, booking and radar workflows POST { source, rows } here the moment something
// arrives. Authenticated with the key n8n and this app already share for the Data Bridge (or INGEST_KEY).
// After saving, "needs you" is recomputed and any phone alert goes out straight away.
import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { env } from '@/lib/env';
import { recordIntegrationError } from '@/lib/errors';
import { INBOUND_SOURCES } from '@/lib/inbound/map';
import { ingestRows } from '@/lib/inbound/sync';
import { runLeadAlerts } from '@/lib/push/alerts';
import { deriveLeads } from '@/lib/sync/derive';
import { markSource } from '@/lib/sync/runs';

export const dynamic = 'force-dynamic';

const payload = z.object({ source: z.enum(INBOUND_SOURCES), rows: z.array(z.record(z.string(), z.unknown())).min(1).max(100) });

function same(a: string, b: string): boolean {
  const h = (v: string) => crypto.createHash('sha256').update(v).digest();
  return b !== '' && crypto.timingSafeEqual(h(a), h(b));
}

export async function POST(req: NextRequest) {
  const bridge = req.headers.get('x-outreach-bridge-key') ?? '';
  const ingest = req.headers.get('x-ingest-key') ?? '';
  if (!same(bridge, env.bridgeKey) && !same(ingest, env.ingestKey)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (Number(req.headers.get('content-length') ?? 0) > 500_000) return NextResponse.json({ error: 'payload too large' }, { status: 413 });
  const parsed = payload.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }, { status: 400 });
  try {
    const r = await ingestRows(parsed.data.source, parsed.data.rows);
    if (r.saved > 0) {
      await deriveLeads();
      await runLeadAlerts();
    }
    await markSource('ingest:leads', true, null);
    return NextResponse.json({ ok: true, saved: r.saved, skipped: r.skipped });
  } catch (err) {
    await recordIntegrationError('ingest:leads', `A pushed lead could not be saved: ${(err as Error).message}`, { source: parsed.data.source }, 'error');
    return NextResponse.json({ error: 'could not save' }, { status: 500 });
  }
}
