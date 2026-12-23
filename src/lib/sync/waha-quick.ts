// WhatsApp replies within about half a minute. The full sync (waha.ts, every 15 minutes) reads every lead chat;
// this only asks each connected account which chats changed, and reads the few that belong to a lead you
// contacted. The list holds chat ids and times; messages are only ever read from lead chats, so personal
// conversations stay out. If anything here fails, the full sync still brings the reply.
import { one, q, withAdvisoryLock } from '../db';
import { env } from '../env';
import { runLeadAlerts } from '../push/alerts';
import { deriveLeads } from './derive';
import { fetchJson } from './http';
import { headers, wahaConfigured, type WahaMessage } from './waha';
import { phoneFromJid, recordWaMessage, rememberContact } from './wa-store';

/** On the first look after a start, only chats that moved this recently. */
const FIRST_LOOK_SEC = 30 * 60;
const CHATS = 30;
const PAUSE_MS = 5 * 60_000;

/** "session|chat" → the last change already handled. */
const handled = new Map<string, number>();
/** Privacy-ID chats already looked up: the number, or null when WhatsApp does not say. */
const hidden = new Map<string, string | null>();
const pausedUntil = new Map<string, number>();
const firstLook = new Map<string, number>();
let deriveOwed = false;

/** Unix seconds from whatever shape this WAHA version uses (seconds, ms, text, or a {low, high} pair). */
export function chatTime(chat: Record<string, unknown>): number {
  const raw = chat.conversationTimestamp ?? chat.timestamp ?? chat.lastMessageRecvTimestamp ?? (chat.lastMessage as Record<string, unknown> | undefined)?.timestamp;
  const v = raw && typeof raw === 'object' ? (raw as { low?: unknown }).low : raw;
  const n = Number(v);
  return !Number.isFinite(n) || n <= 0 ? 0 : Math.floor(n > 1e11 ? n / 1000 : n);
}

export function chatIdOf(chat: Record<string, unknown>): string | null {
  const id = chat.id && typeof chat.id === 'object' ? (chat.id as { _serialized?: unknown })._serialized : chat.id;
  return typeof id === 'string' && /^\d+(:\d+)?@(c\.us|s\.whatsapp\.net|lid)$/.test(id) ? id : null;
}

const get = <T>(path: string) => fetchJson<T>(`${env.wahaBaseUrl}${path}`, { headers: headers(), retries: 0, timeoutMs: 10_000 });

/** The phone number behind a chat id. Numbers that are not a lead's are never stored. */
async function phoneOf(session: string, chatId: string): Promise<string | null> {
  if (!chatId.endsWith('@lid')) return phoneFromJid(chatId);
  if (!hidden.has(chatId)) {
    const known = (await one<{ phone: string }>('select phone from wa_contacts where chat_id = $1 and phone is not null', [chatId]))?.phone;
    const found = known ?? phoneFromJid((await get<{ pn?: string | null }>(`/api/${encodeURIComponent(session)}/lids/${encodeURIComponent(chatId)}`).catch(() => null))?.pn);
    if (hidden.size > 5000) hidden.clear();
    hidden.set(chatId, found);
  }
  return hidden.get(chatId) ?? null;
}

/** The lead chat behind a number on this account, if you contacted it. `ownReplies`: nothing automatic answers there. */
async function leadChat(session: string, phone: string): Promise<{ ownReplies: boolean } | null> {
  return one<{ ownReplies: boolean }>(
    `select c.config->>'waSession' is not null as "ownReplies"
       from leads l join campaigns c on c.id = l.campaign_id
      where c.channel = 'whatsapp' and coalesce(c.config->>'waSession', $1) = $1 and (l.phone_norm = $2 or l.wa_chat_id = $2 || '@c.us')
        and (l.sends_accepted > 0 or exists (select 1 from send_attempts sa where sa.lead_id = l.id)
             -- "Hi first" leads answer within minutes, before the sheet has told us the Hi went out
             or (c.config->>'askFirst' = 'true' and l.sheet_state = 'ready'))
      order by (c.config->>'waSession' = $1) desc nulls last limit 1`,
    [session, phone],
  );
}

async function readChat(session: string, chatId: string, phone: string, ownReplies: boolean): Promise<number> {
  const stored = async () => (await one<{ n: number }>(`select count(*)::int as n from wa_messages where session = $1 and chat_id = $2`, [session, `${phone}@c.us`]))?.n ?? 0;
  const msgs = await get<WahaMessage[]>(`/api/${encodeURIComponent(session)}/chats/${encodeURIComponent(chatId)}/messages?limit=20&downloadMedia=false`);
  if (chatId.endsWith('@lid')) await rememberContact(chatId, phone, null, 'waha_lookup');
  const before = await stored();
  for (const m of Array.isArray(msgs) ? msgs : []) {
    if (!m?.id || !m.timestamp) continue;
    // Where an AI answers first (the India campaign), its messages are not your answer: the lead must keep waiting on you.
    if (m.fromMe && !ownReplies && m.source !== 'app') continue;
    await recordWaMessage({ session, messageId: m.id, chatId: `${phone}@c.us`, fromMe: m.fromMe, body: m.body ?? null, hasMedia: !!m.hasMedia, ack: typeof m.ack === 'number' ? m.ack : null, sentAt: new Date(m.timestamp * 1000), source: 'waha_api' });
  }
  return (await stored()) - before;
}

/** One look at every connected account. Returns counts only, for the worker log. */
export async function quickWhatsAppCheck(now = Date.now()): Promise<{ accounts: number; listed: number; chats: number; saved: number; failed: string[] }> {
  const out = { accounts: 0, listed: 0, chats: 0, saved: 0, failed: [] as string[] };
  if (!wahaConfigured()) return out;
  // The full sync writes the same messages: never both at once.
  await withAdvisoryLock('job:waha', async () => {
    const sessions = await q<{ name: string }>(`select name from wa_sessions where status = 'WORKING' order by name`);
    for (const { name } of sessions) {
      if ((pausedUntil.get(name) ?? 0) > now) continue;
      try {
        const list = await get<Record<string, unknown>[]>(`/api/${encodeURIComponent(name)}/chats?limit=${CHATS}&offset=0&sortBy=conversationTimestamp&sortOrder=desc`);
        out.accounts++;
        if (!firstLook.has(name)) firstLook.set(name, Math.floor(now / 1000) - FIRST_LOOK_SEC);
        for (const chat of Array.isArray(list) ? list : []) {
          const id = chatIdOf(chat);
          const at = chatTime(chat);
          if (!id || !at) continue;
          out.listed++;
          const key = `${name}|${id}`;
          if (at <= (handled.get(key) ?? firstLook.get(name)!)) continue;
          const phone = await phoneOf(name, id);
          const lead = phone ? await leadChat(name, phone) : null;
          if (phone && lead) {
            out.chats++;
            out.saved += await readChat(name, id, phone, lead.ownReplies);
          }
          handled.set(key, at);
        }
      } catch (err) {
        pausedUntil.set(name, now + PAUSE_MS);
        out.failed.push(`${name}: ${(err as { status?: number }).status ?? (err as Error).name}`);
      }
    }
  });
  if (out.saved > 0) deriveOwed = true;
  if (deriveOwed) {
    // If a derive is running it may have started before these messages: do it on the next look instead.
    const r = await withAdvisoryLock('job:derive', deriveLeads);
    if (r !== 'locked') {
      deriveOwed = false;
      await runLeadAlerts();
    }
  }
  return out;
}

/** Tests only. */
export function forgetWhatsAppChecks(): void {
  handled.clear();
  hidden.clear();
  pausedUntil.clear();
  firstLook.clear();
  deriveOwed = false;
}
