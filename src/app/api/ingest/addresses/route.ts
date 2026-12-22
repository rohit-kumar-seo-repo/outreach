// n8n tells this app the permanent https addresses of n8n and WAHA (see src/lib/service-addresses.ts).
import { NextResponse, type NextRequest } from 'next/server';
import { fromN8n } from '@/lib/ingest-auth';
import { permanentAddress, saveServiceAddresses } from '@/lib/service-addresses';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!fromN8n(req.headers)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { n8n?: unknown; waha?: unknown } | null;
  const n8n = permanentAddress(String(body?.n8n ?? ''));
  const waha = permanentAddress(String(body?.waha ?? ''));
  if (!n8n || !waha) return NextResponse.json({ error: 'n8n and waha must be https://<name>.srv<number>.hstgr.cloud' }, { status: 400 });
  return NextResponse.json(await saveServiceAddresses({ n8n, waha }));
}
