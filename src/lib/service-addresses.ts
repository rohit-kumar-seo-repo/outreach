// Where n8n and WAHA live. Docker Manager gives both a random port that changes whenever it recreates them, so an
// address with a port typed into hPanel stops working one day and every sync fails. n8n therefore posts their permanent
// https addresses to /api/ingest/addresses once; they are kept in the database (this repository is public) and used
// instead of the ones in the environment.
import { q, one } from './db';
import { env, setServiceAddresses, type ServiceAddresses } from './env';

const KEY = 'service_addresses';

/** Only this VPS provider's own https names: the app sends its n8n and WAHA keys to these addresses. */
export function permanentAddress(value: string): string | null {
  try {
    const u = new URL(value);
    const ok = u.protocol === 'https:' && !u.port && !u.username && !u.password && /^[a-z0-9-]+\.srv\d+\.hstgr\.cloud$/.test(u.hostname);
    return ok ? u.origin : null;
  } catch {
    return null;
  }
}

export async function loadServiceAddresses(): Promise<void> {
  const row = await one<{ value: ServiceAddresses }>('select value from app_state where key = $1', [KEY]);
  setServiceAddresses(row?.value ?? {});
}

/** Short reason a call failed: "HTTP 502", "ECONNREFUSED", "timeout". Never the address or a key. */
export function failureReason(err: unknown): string {
  const e = err as { status?: number; name?: string; message?: string; cause?: { code?: string } };
  if (e.status) return `HTTP ${e.status}`;
  if (e.name === 'AbortError' || e.name === 'TimeoutError') return 'timeout';
  return e.cause?.code ?? (e.message ?? 'unknown error').slice(0, 80);
}

async function probe(url: string): Promise<string> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8_000), redirect: 'manual' });
    await res.body?.cancel();
    return res.ok ? 'ok' : `HTTP ${res.status}`;
  } catch (err) {
    return failureReason(err);
  }
}

/** Saves the addresses that answer from here. Reports how the old and the new one did. */
export async function saveServiceAddresses(next: Required<ServiceAddresses>): Promise<Record<keyof ServiceAddresses, { before: string; now: string; saved: boolean }>> {
  const check = async (before: string, url: string, path: string) => {
    const [was, now] = await Promise.all([before ? probe(`${before}${path}`) : 'not set', probe(`${url}${path}`)]);
    return { before: was, now, saved: now === 'ok' };
  };
  const [n8n, waha] = await Promise.all([check(env.n8nBaseUrl, next.n8n, '/healthz'), check(env.wahaBaseUrl, next.waha, '/ping')]);
  const value: ServiceAddresses = { ...(n8n.saved && { n8n: next.n8n }), ...(waha.saved && { waha: next.waha }) };
  if (n8n.saved || waha.saved) {
    await q(
      `insert into app_state (key, value) values ($1, $2) on conflict (key) do update set value = app_state.value || excluded.value, updated_at = now()`,
      [KEY, JSON.stringify(value)],
    );
    await loadServiceAddresses();
  }
  return { n8n, waha };
}
