// WhatsApp replies the moment they arrive. The WAHA server offers a live, read-only stream of messages; the worker
// keeps one connection open and saves messages from leads, and from new people who write to you first until you say
// whether they are a lead (../whatsapp/new-people.ts has the rules). Groups, company notifications and everyone you
// marked "not a lead" are dropped unread: never stored. Texts, names and numbers are never logged. When the connection
// is down, the full sync (waha.ts, every 15 minutes) still brings the replies of leads.
import { one, withAdvisoryLock } from '../db';
import { env } from '../env';
import { recordIntegrationError, resolveIntegrationErrors } from '../errors';
import { runLeadAlerts } from '../push/alerts';
import { asksAboutWork } from '../whatsapp/first-contact';
import { isFresh, keepNewPerson, leadByHiddenId, leadByPhone, makeLead } from '../whatsapp/new-people';
import { deriveLeads } from './derive';
import { fetchJson } from './http';
import { headers, pullChat, wahaConfigured, type WahaMessage } from './waha';
import { phoneFromJid, recordWaMessage, rememberContact, typedBy } from './wa-store';

const SOURCE = 'waha:live';
/** Several messages in a row become one update. */
const SETTLE_MS = 2_000;
const RETRY_MIN_MS = 5_000;
const RETRY_MAX_MS = 60_000;
/** Down this long: say so under System alerts. */
const TELL_AFTER_MS = 10 * 60_000;
/** No message at all for this long: open a fresh connection, in case the old one died silently. */
const SILENT_MS = 30 * 60_000;

type LiveMessage = WahaMessage & { _data?: { key?: { remoteJid?: string; remoteJidAlt?: string }; pushName?: string; verifiedBizName?: string; message?: unknown } };

/** Privacy-ID chats already looked up: the number, or null when WhatsApp does not say. */
const hidden = new Map<string, string | null>();

/** The person's chat a message belongs to, and their number when the message carries it. Groups and broadcasts → null. */
export function chatOf(m: Partial<LiveMessage>): { chatId: string; phone: string | null } | null {
  const raw = m._data?.key?.remoteJid ?? (typeof m.id === 'string' ? m.id.match(/^(?:true|false)_([^_]+)_/)?.[1] : undefined);
  const parts = raw?.match(/^(\d+)(?::\d+)?@(c\.us|s\.whatsapp\.net|lid)$/);
  if (!parts) return null;
  if (parts[2] !== 'lid') return { chatId: `${parts[1]}@c.us`, phone: phoneFromJid(`${parts[1]}@c.us`) };
  return { chatId: `${parts[1]}@lid`, phone: phoneFromJid(m._data?.key?.remoteJidAlt) };
}

/** The phone number behind a privacy ID. */
async function hiddenPhone(session: string, chatId: string): Promise<string | null> {
  if (!hidden.has(chatId)) {
    const known = (await one<{ phone: string }>('select phone from wa_contacts where chat_id = $1 and phone is not null', [chatId]))?.phone;
    const found =
      known ??
      phoneFromJid(
        (
          await fetchJson<{ pn?: string | null }>(`${env.wahaBaseUrl}/api/${encodeURIComponent(session)}/lids/${encodeURIComponent(chatId)}`, { headers: headers(), retries: 0, timeoutMs: 10_000 }).catch(() => null)
        )?.pn,
      );
    if (hidden.size > 5000) hidden.clear();
    hidden.set(chatId, found);
  }
  return hidden.get(chatId) ?? null;
}

/** The lead behind a number on this account, if you contacted them. `ownReplies`: nothing automatic answers there. */
async function contactedLead(session: string, phone: string): Promise<{ ownReplies: boolean } | null> {
  return one<{ ownReplies: boolean }>(
    `select c.config->>'waSession' is not null as "ownReplies"
       from leads l join campaigns c on c.id = l.campaign_id
      where c.channel = 'whatsapp' and coalesce(c.config->>'waSession', $1) = $1 and (l.phone_norm = $2 or l.wa_chat_id = $2 || '@c.us')
        and (l.sends_accepted > 0 or exists (select 1 from send_attempts sa where sa.lead_id = l.id)
             -- "Hi first" leads answer within minutes, before the sheet has told us the Hi went out
             or (c.config->>'askFirst' = 'true' and l.sheet_state = 'ready')
             or (c.config->>'hotReplies' = 'true' and l.sheet_state = 'queued'))
      order by (c.config->>'waSession' = $1) desc nulls last limit 1`,
    [session, phone],
  );
}

/** Saves one message from the stream: 'lead' when it belongs to a lead, 'new' for a new person, null when it is not kept. */
export async function takeLiveMessage(session: unknown, m: Partial<LiveMessage> | null | undefined): Promise<'lead' | 'new' | null> {
  if (typeof session !== 'string' || !session || !m || typeof m.id !== 'string' || !m.timestamp) return null;
  const chat = chatOf(m);
  if (!chat) return null;
  const hiddenId = chat.chatId.endsWith('@lid') ? chat.chatId : null;
  if (!hiddenId && !chat.phone) return null; // WhatsApp's own notices
  const phone = chat.phone ?? (await hiddenPhone(session, chat.chatId));
  const msg = {
    session,
    messageId: m.id,
    chatId: phone ? `${phone}@c.us` : chat.chatId,
    fromMe: !!m.fromMe,
    body: m.body ?? null,
    hasMedia: !!m.hasMedia,
    ack: typeof m.ack === 'number' ? m.ack : null,
    sentAt: new Date(m.timestamp * 1000),
    source: 'waha_api' as const,
    typed: typedBy(m),
  };
  const contacted = phone ? await contactedLead(session, phone) : null;
  if (contacted) {
    // Where an AI answers first (the India campaign), its messages are not your answer: the lead must keep waiting on you.
    if (msg.fromMe && !contacted.ownReplies && m.source !== 'app') return null;
    if (hiddenId) await rememberContact(hiddenId, phone, null, 'waha_lookup');
    await recordWaMessage(msg);
    return 'lead';
  }

  // Not somebody you messaged from here: a lead from elsewhere (a form, a booking, your lists), or a new person.
  if (msg.fromMe && m.source !== 'app') return null;
  const leadId = (phone ? await leadByPhone(phone) : null) ?? (hiddenId ? await leadByHiddenId(hiddenId) : null);
  if (!leadId && !(isFresh(msg.sentAt) && (await keepNewPerson({ ...msg, hiddenId, message: m._data?.message })))) return null;
  if (hiddenId && phone) await rememberContact(hiddenId, phone, null, 'waha_lookup');
  const name = [m._data?.verifiedBizName, m._data?.pushName].find((x) => typeof x === 'string' && x.trim()) ?? null;
  await recordWaMessage({ ...msg, contactName: msg.fromMe ? null : name, leadId, newPerson: !leadId });
  if (leadId) return 'lead';
  // Clearly asking about your work: a lead right away, so it buzzes like any other one to answer now.
  if (msg.fromMe || !asksAboutWork(msg.body) || !(await makeLead(session, msg.chatId, { seen: false }))) return 'new';
  await pullChat(session, msg.chatId).catch(() => undefined);
  return 'lead';
}

/** Sorts the new messages into the lists and sends the alerts. False when the full pass is busy: try again shortly. */
async function update(): Promise<boolean> {
  // If a derive is running it may have started before these messages, so it does not count.
  if ((await withAdvisoryLock('job:derive', deriveLeads)) === 'locked') return false;
  await runLeadAlerts();
  return true;
}

/** Keeps the stream open until stopped. Logs counts and states only. */
export function startWhatsAppLive(log: (line: string) => void, settleMs = SETTLE_MS): { stop: () => Promise<void> } {
  let socket: WebSocket | null = null;
  let stopped = false;
  let retryMs = RETRY_MIN_MS;
  let retryTimer: NodeJS.Timeout | undefined;
  let settleTimer: NodeJS.Timeout | undefined;
  let saved = 0;
  let lastHeard = Date.now();
  let downSince: number | null = Date.now();
  let told = false;
  // One message after the other: the same message can arrive twice, under the number and under the privacy ID.
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = (work: () => Promise<unknown>) => {
    queue = queue.then(work).catch((err) => log(`whatsapp live: ${(err as Error).name}`));
  };

  const settle = () => {
    clearTimeout(settleTimer);
    if (stopped) return;
    settleTimer = setTimeout(
      () =>
        inTurn(async () => {
          const n = saved;
          saved = 0;
          if (!(await update())) {
            saved += n;
            return settle();
          }
          log(`whatsapp live: ${n} lead message${n === 1 ? '' : 's'} saved`);
        }),
      settleMs,
    );
  };

  const connect = () => {
    if (stopped) return;
    if (!wahaConfigured()) return void (retryTimer = setTimeout(connect, RETRY_MAX_MS));
    // WAHA takes the key for its stream only in the address, so the address is never logged.
    const url = new URL('/ws', env.wahaBaseUrl.replace(/^http/, 'ws'));
    url.searchParams.set('session', '*');
    url.searchParams.set('events', 'message.any');
    url.searchParams.set('x-api-key', env.wahaApiKey);
    const ws = new WebSocket(url);
    socket = ws;
    let opened = false;
    let heard = false;
    ws.onopen = () => {
      opened = true;
      lastHeard = Date.now();
      downSince = null;
      log('whatsapp live: connected');
      if (told) inTurn(() => resolveIntegrationErrors(SOURCE));
      told = false;
    };
    ws.onmessage = (e) => {
      lastHeard = Date.now();
      retryMs = RETRY_MIN_MS;
      let event: { event?: string; session?: string; payload?: LiveMessage };
      try {
        event = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (event.event !== 'message.any') return;
      if (!heard) log('whatsapp live: receiving messages');
      heard = true;
      inTurn(async () => {
        const kept = await takeLiveMessage(event.session, event.payload);
        if (kept === 'new') log('whatsapp live: message from a new person saved');
        if (kept !== 'lead') return;
        saved++;
        settle();
      });
    };
    ws.onclose = (e) => {
      if (socket !== ws || stopped) return;
      socket = null;
      downSince ??= Date.now();
      log(`whatsapp live: ${opened ? 'connection closed' : 'could not connect'} (${e.code}), next try in ${Math.round(retryMs / 1000)}s`);
      if (!told && Date.now() - downSince > TELL_AFTER_MS) {
        told = true;
        inTurn(() => recordIntegrationError(SOURCE, 'WhatsApp replies are not arriving live. They still come in with the check every 15 minutes.', {}, 'warning'));
      }
      retryTimer = setTimeout(connect, retryMs);
      retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
    };
  };

  const watch = setInterval(() => {
    if (!socket || socket.readyState !== WebSocket.OPEN || Date.now() - lastHeard < SILENT_MS) return;
    const old = socket;
    connect(); // the new one first, so nothing is missed in between
    old.close(1000);
  }, 60_000);

  connect();
  return {
    stop: async () => {
      stopped = true;
      clearInterval(watch);
      clearTimeout(retryTimer);
      clearTimeout(settleTimer);
      socket?.close(1000);
      await queue;
    },
  };
}
