// The live settings of the WhatsApp campaigns: the "WA Settings" tab that the n8n sending workflows read before
// every run. Read through the Data Bridge, changed through a second, separate webhook that accepts only the keys
// in campaign-rules.ts. A copy is kept so pages open at once; it never replaces the sheet.
import { one, q } from '@/lib/db';
import { env } from '@/lib/env';
import { redact } from '@/lib/errors';
import { fetchJson, HttpError } from '@/lib/sync/http';
import { bridgeConfigured, fetchSource } from '@/lib/sync/sheets-sync';
import { checkSetting, SETTING_KEYS, type SettingValues } from './campaign-rules';

export interface LiveSettings {
  values: SettingValues;
  at: Date;
  /** False: the sheet could not be read just now, so this is the last copy. */
  fresh: boolean;
}

type Row = Record<string, unknown>;

export function pickSettings(rows: Row[]): SettingValues {
  const out: SettingValues = {};
  for (const r of rows) {
    const key = String(r.Key ?? '').trim();
    const known = SETTING_KEYS.find((k) => k === key);
    if (known) out[known] = String(r.Value ?? '');
  }
  return out;
}

async function saveCopy(values: SettingValues): Promise<void> {
  await q(`insert into app_state (key, value) values ('wa_live_settings', $1) on conflict (key) do update set value = excluded.value, updated_at = now()`, [JSON.stringify(values)]);
}

async function copy(): Promise<LiveSettings | null> {
  const r = await one<{ value: SettingValues; updated_at: Date }>(`select value, updated_at from app_state where key = 'wa_live_settings'`);
  return r ? { values: r.value, at: r.updated_at, fresh: false } : null;
}

/** Reads the whole tab (also used for your own alert number) and keeps the campaign part as the copy. */
export async function fetchWaSettings(opts: { timeoutMs?: number; retries?: number } = {}): Promise<Row[]> {
  const { rows } = await fetchSource('wa_settings', opts);
  const values = pickSettings(rows);
  if (Object.keys(values).length) await saveCopy(values);
  return rows;
}

/** The settings as they are now. `maxAgeSec`: a copy this young is good enough. Null: never read yet. */
export async function liveSettings(maxAgeSec = 0): Promise<LiveSettings | null> {
  const last = await copy();
  if (env.previewMode) return last && { ...last, at: new Date(), fresh: true };
  if (last && Date.now() - last.at.getTime() < maxAgeSec * 1000) return { ...last, fresh: true };
  if (!bridgeConfigured()) return last;
  try {
    const values = pickSettings(await fetchWaSettings({ timeoutMs: 12_000, retries: 0 }));
    return Object.keys(values).length ? { values, at: new Date(), fresh: true } : last;
  } catch {
    return last;
  }
}

/** The settings webhook lives next to the bridge: same server, same key, its own path. */
export function settingsUrl(bridgeUrl: string): string {
  return bridgeUrl.replace(/[^/]+\/?$/, 'outreach-dashboard-settings');
}

export type SaveResult = { ok: true; values: SettingValues } | { ok: false; error: string };

/** Checks, saves, then reads the sheet again: "saved" is only said when the sheet really holds the new value. */
export async function saveSettings(changes: Record<string, unknown>): Promise<SaveResult> {
  const clean: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(changes)) {
    const r = checkSetting(k, v);
    if (!r.ok) return r;
    clean[k] = r.value;
  }
  if (Object.keys(clean).length === 0) return { ok: false, error: 'Nothing to change.' };
  if (env.previewMode) {
    const values = { ...(await copy())?.values, ...Object.fromEntries(Object.entries(clean).map(([k, v]) => [k, String(v)])) };
    await saveCopy(values);
    return { ok: true, values };
  }
  if (!bridgeConfigured()) return { ok: false, error: 'The app is not connected to n8n.' };
  let sent: string | null = null;
  try {
    const res = await fetchJson<{ ok?: boolean; error?: string }>(settingsUrl(env.bridgeUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Outreach-Bridge-Key': env.bridgeKey },
      body: JSON.stringify({ changes: clean }),
      timeoutMs: 25_000,
      retries: 0,
    });
    if (res.ok !== true) sent = 'n8n did not confirm the change';
  } catch (err) {
    if (err instanceof HttpError && err.status === 400) return { ok: false, error: 'n8n refused this change, so nothing was saved.' };
    sent = redact((err as Error).message).slice(0, 160);
  }
  try {
    const values = pickSettings(await fetchWaSettings({ timeoutMs: 15_000, retries: 1 }));
    const missing = Object.entries(clean).filter(([k, v]) => String(values[k as keyof SettingValues] ?? '').replace(/\r\n?/g, '\n').trim() !== String(v));
    if (missing.length === 0) return { ok: true, values };
    return { ok: false, error: sent ? `Not saved: ${sent}. Please try again.` : 'The sheet still shows the old value. Please try again.' };
  } catch {
    return { ok: false, error: 'Could not check that it was saved. Reload this page to see what is live now.' };
  }
}
