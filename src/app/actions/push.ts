'use server';

import { revalidatePath } from 'next/cache';
import { assertSameOrigin, requireSession } from '@/lib/auth/session';
import { one, q } from '@/lib/db';
import { badgeCount } from '@/lib/push/alerts';
import { ownChatId, ownWhatsApp, saveOwnWhatsApp, sendToMe } from '@/lib/push/own-whatsapp';
import { sendPush } from '@/lib/push/send';
import { savePushSettings, type PushSettings } from '@/lib/push/settings';

export type PushResult = { ok: true } | { ok: false; error: string };

async function guard(): Promise<string> {
  await assertSameOrigin();
  return (await requireSession()).email;
}

async function audit(actor: string, action: string, detail: Record<string, unknown>) {
  await q('insert into audit_log (actor, action, target, detail) values ($1,$2,$3,$4)', [actor, action, 'phone-alerts', JSON.stringify(detail)]);
}

export async function saveDevice(sub: { endpoint: string; p256dh: string; auth: string; device: string }): Promise<PushResult> {
  const actor = await guard();
  let host = '';
  try {
    const u = new URL(sub.endpoint);
    if (u.protocol === 'https:') host = u.hostname;
  } catch {
    /* handled below */
  }
  // Alerts carry lead names, so they may only go to the browser makers' own push services.
  if (!/(^|\.)(push\.apple\.com|googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/.test(host) || sub.endpoint.length > 1000 || !/^[\w-]{80,100}$/.test(sub.p256dh) || !/^[\w-]{16,40}$/.test(sub.auth)) {
    return { ok: false, error: 'This browser gave an address the app does not recognise.' };
  }
  const device = String(sub.device).slice(0, 60);
  const row = await one<{ id: number }>(
    `insert into push_subscriptions (endpoint, p256dh, auth, device) values ($1,$2,$3,$4)
     on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device, failures = 0, last_error = null returning id`,
    [sub.endpoint, sub.p256dh, sub.auth, device],
  );
  await audit(actor, 'turn_on_phone_alerts', { device });
  const sent = await sendPush({ title: 'Alerts are on', body: 'New website leads and booked calls will show up here.', url: '/', tag: 'setup', badge: await badgeCount() }, row!.id);
  revalidatePath('/notifications');
  return sent ? { ok: true } : { ok: false, error: 'Saved, but the test alert was not accepted. Try “Send a test” in a minute.' };
}

export async function removeDevice(endpointOrId: string | number): Promise<PushResult> {
  const actor = await guard();
  const r = typeof endpointOrId === 'number' ? await q('delete from push_subscriptions where id = $1 returning id', [endpointOrId]) : await q('delete from push_subscriptions where endpoint = $1 returning id', [String(endpointOrId)]);
  if (r.length) await audit(actor, 'turn_off_phone_alerts', {});
  revalidatePath('/notifications');
  return { ok: true };
}

export async function sendTestAlert(): Promise<PushResult> {
  await guard();
  const n = await sendPush({ title: 'Test: new website lead', body: '“Can you call me today?” This is how a real lead will look.', url: '/', tag: 'test', badge: await badgeCount() });
  revalidatePath('/notifications');
  return n > 0 ? { ok: true } : { ok: false, error: 'No device accepted it. Turn alerts on again on your phone.' };
}

export async function updatePushSettings(patch: Partial<PushSettings>): Promise<PushResult> {
  const actor = await guard();
  const clean: Partial<PushSettings> = {};
  for (const k of ['now', 'repeat', 'morning', 'whatsapp', 'quiet'] as const) if (typeof patch[k] === 'boolean') clean[k] = patch[k];
  for (const k of ['quietStart', 'quietEnd'] as const) {
    const v = patch[k];
    if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 23) clean[k] = v;
  }
  await savePushSettings(clean);
  await audit(actor, 'update_phone_alerts', clean);
  revalidatePath('/notifications');
  return { ok: true };
}

/** The WhatsApp number that gets your own alerts. Kept in the private database only; never written to the audit log. */
export async function saveMyNumber(value: string): Promise<PushResult> {
  const actor = await guard();
  const chatId = ownChatId(String(value).slice(0, 40));
  if (!chatId) return { ok: false, error: 'Write the full number with country code, for example +91 98765 43210.' };
  await saveOwnWhatsApp({ chatId, session: (await ownWhatsApp())?.session ?? null, by: 'you' });
  await audit(actor, 'change_own_whatsapp', {});
  revalidatePath('/notifications');
  return { ok: true };
}

export async function sendWhatsAppTest(): Promise<PushResult> {
  await guard();
  const r = await sendToMe('Test from your Outreach app: hot leads will arrive here like this.');
  if (r.result === 'sent') return { ok: true };
  return { ok: false, error: r.result === 'unknown' ? 'WhatsApp has not confirmed it yet. Look at your phone before you try again.' : (r.error ?? 'It could not be sent.') };
}

/** You opened the lead: no second buzz for it. */
export async function markSeen(leadId: number): Promise<void> {
  await guard();
  if (Number.isInteger(leadId) && leadId > 0) await q('update leads set seen_at = now() where id = $1', [leadId]);
}

/** Does the server still have this device? (It forgets devices the push service says are gone.) */
export async function deviceKnown(endpoint: string): Promise<boolean> {
  await guard();
  return !!(await one('select 1 as x from push_subscriptions where endpoint = $1', [String(endpoint)]));
}
