// WhatsApp messages to YOURSELF: hot leads also arrive as a chat message, on the number your n8n alerts
// already use. The number lives only in the private database (this repository is public): it is read from the
// "WA Settings" sheet tab through the Data Bridge, or typed on the Phone alerts page, which then wins.
import { one, q } from '@/lib/db';
import { env } from '@/lib/env';
import { recordIntegrationError, redact, resolveIntegrationErrors } from '@/lib/errors';
import { fetchJson } from '@/lib/sync/http';
import { bridgeConfigured } from '@/lib/sync/sheets-sync';
import { headers, wahaConfigured, type WahaSession } from '@/lib/sync/waha';
import { fetchWaSettings } from '@/lib/whatsapp/live-settings';
import { callWaha } from '@/lib/whatsapp/reply';

export interface OwnWhatsApp {
  chatId: string;
  /** The connected account that should send it, when set in the sheet. */
  session: string | null;
  by: 'sheet' | 'you';
}

/** "919876543210", "+91 98765 43210" or "919876543210@c.us" → "919876543210@c.us". Anything else → null. */
export function ownChatId(value: unknown): string | null {
  const v = String(value ?? '').trim();
  if (/^\d{5,20}@lid$/.test(v)) return v;
  const digits = v.replace(/@(c\.us|s\.whatsapp\.net)$/, '').replace(/[\s()+.-]/g, '');
  return /^[1-9]\d{9,14}$/.test(digits) ? `${digits}@c.us` : null;
}

export async function ownWhatsApp(): Promise<OwnWhatsApp | null> {
  return (await one<{ value: OwnWhatsApp }>(`select value from app_state where key = 'own_whatsapp'`))?.value ?? null;
}

export async function saveOwnWhatsApp(v: OwnWhatsApp): Promise<void> {
  await q(`insert into app_state (key, value) values ('own_whatsapp', $1) on conflict (key) do update set value = excluded.value, updated_at = now()`, [JSON.stringify(v)]);
}

/** Reads your number and preferred account from the sheet. A number you typed in the app stays. */
export async function refreshOwnWhatsApp(): Promise<'saved' | 'nothing'> {
  if (!bridgeConfigured()) return 'nothing';
  const rows = await fetchWaSettings();
  const get = (key: string) => rows.find((r) => String(r.Key ?? '').trim() === key)?.Value;
  const chatId = ownChatId(get('ADMIN_CHATID'));
  const session = String(get('ALERT_SESSION') ?? '').trim().slice(0, 80) || null;
  const now = await ownWhatsApp();
  if (now?.by === 'you') await saveOwnWhatsApp({ ...now, session });
  else if (chatId) await saveOwnWhatsApp({ chatId, session, by: 'sheet' });
  else return 'nothing';
  return 'saved';
}

/** Sends one message to your own number. 'unknown' means WhatsApp did not confirm in time: never sent twice. */
export async function sendToMe(text: string): Promise<{ result: 'sent' | 'failed' | 'unknown'; error?: string }> {
  const own = await ownWhatsApp();
  if (!own) return { result: 'failed', error: 'Your number is not set yet.' };
  if (!wahaConfigured()) return { result: 'failed', error: 'WhatsApp is not connected to the app.' };
  try {
    const all = await fetchJson<WahaSession[]>(`${env.wahaBaseUrl}/api/sessions?all=true`, { headers: headers(), retries: 0, timeoutMs: 10_000 });
    // An account cannot buzz the phone it belongs to, so your own number never sends to itself.
    const usable = all.filter((s) => s.status === 'WORKING' && (s.me?.id ?? '').replace(/[:@].*$/, '') !== own.chatId.replace(/@.*$/, ''));
    const from = usable.find((s) => s.name === own.session) ?? usable[0];
    if (!from) throw new Error('none of your WhatsApp accounts is connected right now');
    const r = await callWaha('/api/sendText', { session: from.name, chatId: own.chatId, text, linkPreview: false }, 15_000);
    if (r.result === 'failed') throw new Error(`${r.status} ${r.error ?? ''}`.trim());
    await resolveIntegrationErrors('own-whatsapp');
    return { result: r.result };
  } catch (err) {
    const error = redact((err as Error).message).replaceAll(own.chatId.replace(/@.*$/, ''), '[your number]').slice(0, 200);
    await recordIntegrationError('own-whatsapp', `The WhatsApp message to your own number could not be sent: ${error}`, {}, 'warning');
    return { result: 'failed', error };
  }
}
