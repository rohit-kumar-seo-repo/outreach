// Web Push to your own phone / browser. The key pair is made once and kept in the private database, so
// there is nothing to set up on the server. Messages are encrypted for the device before they leave.
import webpush from 'web-push';
import { one, q } from '@/lib/db';
import { env } from '@/lib/env';

interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

export async function vapidKeys(): Promise<VapidKeys> {
  const read = () => one<{ value: VapidKeys }>(`select value from app_state where key = 'push_vapid'`);
  const found = await read();
  if (found) return found.value;
  await q(`insert into app_state (key, value) values ('push_vapid', $1) on conflict (key) do nothing`, [JSON.stringify(webpush.generateVAPIDKeys())]);
  return (await read())!.value; // whichever process got there first
}

export interface PushMessage {
  title: string;
  body: string;
  /** Path inside the app that a tap opens. */
  url: string;
  /** A newer message with the same tag replaces the older one on the lock screen. */
  tag: string;
  /** The number on the app icon. */
  badge: number;
}

interface Sub {
  id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export type Transport = (sub: Sub, payload: string, keys: VapidKeys) => Promise<void>;

const viaWebPush: Transport = async (sub, payload, keys) => {
  await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, {
    vapidDetails: { subject: env.publicUrl, publicKey: keys.publicKey, privateKey: keys.privateKey },
    TTL: 6 * 3600,
    urgency: 'high',
    timeout: 15_000,
  });
};
let transport: Transport = viaWebPush;
/** Tests only. */
export function setTransport(t: Transport | null): void {
  transport = t ?? viaWebPush;
}

export async function deviceCount(): Promise<number> {
  return (await one<{ n: number }>('select count(*)::int as n from push_subscriptions'))?.n ?? 0;
}

/** Sends to every device (or one). Returns how many accepted it; devices that are gone are forgotten. */
export async function sendPush(msg: PushMessage, onlyId?: number): Promise<number> {
  const subs = await q<Sub>(`select id, endpoint, p256dh, auth from push_subscriptions ${onlyId ? 'where id = $1' : ''} order by id`, onlyId ? [onlyId] : []);
  if (subs.length === 0) return 0;
  const keys = await vapidKeys();
  let ok = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await transport(s, JSON.stringify(msg), keys);
        ok++;
        await q('update push_subscriptions set last_ok_at = now(), failures = 0, last_error = null where id = $1', [s.id]);
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) await q('delete from push_subscriptions where id = $1', [s.id]);
        else await q('update push_subscriptions set failures = failures + 1, last_error = $2 where id = $1', [s.id, `${status ?? ''} ${(err as Error).message}`.trim().slice(0, 300)]);
      }
    }),
  );
  return ok;
}
