// The safety net behind the instant push: re-reads every inbound sheet / table through the n8n Data Bridge
// (every 15 minutes), so a lead still arrives if a push was missed, and booking changes are picked up.
import { recordIntegrationError, resolveIntegrationErrors } from '@/lib/errors';
import { failureReason } from '@/lib/service-addresses';
import { markSource } from '@/lib/sync/runs';
import { bridgeConfigured, fetchSource } from '@/lib/sync/sheets-sync';
import { ingestInbound, isInternalAddress, isOwnDomain } from './ingest';
import { INBOUND_SOURCES, mapInbound, type InboundSource } from './map';

export async function ingestRows(source: InboundSource, rows: Record<string, unknown>[]): Promise<{ saved: number; skipped: number; leadIds: number[] }> {
  const events = rows.map((r) => mapInbound(source, r, { isInternal: isInternalAddress, isOwnDomain })).filter((e) => e !== null);
  events.sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime()); // a moved booking follows the one it replaces
  const leadIds: number[] = [];
  let saved = 0;
  for (const e of events) {
    const r = await ingestInbound(e);
    leadIds.push(r.leadId);
    if (r.inserted) saved++;
  }
  return { saved, skipped: rows.length - events.length, leadIds };
}

/** Returns one short line per source for the worker log (counts only, never names). */
export async function syncInbound(): Promise<string[]> {
  if (!bridgeConfigured()) return [];
  const failed: string[] = [];
  const report: string[] = [];
  let saved = 0;
  for (const source of INBOUND_SOURCES) {
    try {
      const { rows } = await fetchSource(source);
      const r = await ingestRows(source, rows);
      saved += r.saved;
      report.push(`${source} ${rows.length} rows, ${r.saved} new`);
      await resolveIntegrationErrors(`inbound:${source}`);
    } catch (err) {
      failed.push(source);
      report.push(`${source} FAILED (${failureReason(err)})`);
      await recordIntegrationError(`inbound:${source}`, `Could not re-check ${source}: ${(err as Error).message}`, {}, 'warning');
    }
  }
  await markSource('ingest:leads', failed.length === 0, failed.length ? `Not reachable: ${failed.join(', ')}` : null, { rowCount: saved || undefined });
  return report;
}
