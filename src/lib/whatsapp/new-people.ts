// New people on WhatsApp: chats from somebody who is not a lead, waiting for one tap ("It's a lead" / "Not a lead").
//   - what is kept: only one-to-one messages people send you, from the moment this exists (no history is read), and
//     your answers in a chat that is already kept. Company notifications, codes and your own accounts are left out;
//   - "It's a lead" puts the person on the "Wrote to you on WhatsApp" list and brings in the conversation so far;
//   - "Not a lead" hides the chat at once, deletes it a day later, and keeps the number out from then on;
//   - nobody decided: the chat is deleted KEEP_DAYS after its last message.
import { one, q, tx } from '../db';
import { STAGE_SQL } from '../crm/stages';
import { formatPhone } from '../normalize';
import { deriveLeads } from '../sync/derive';
import { WROTE_FIRST, isNotification } from './first-contact';

export const KEEP_DAYS = 30;
/** On Today for this long; after that only under Replies → New. */
const ON_TODAY_DAYS = 7;
/** An older message arriving now is history being filled in, not somebody writing to you. */
const FRESH_MS = 2 * 86400_000;

const digitsOf = (chatId: string) => (chatId.endsWith('@c.us') ? chatId.replace(/@c\.us$/, '') : null);

/** SQL: a chat between your own accounts, or with your own number (chat id column `chat`). */
const ownChatSql = (chat: string) =>
  `(exists (select 1 from wa_sessions s where split_part(s.phone, ':', 1) || '@c.us' = ${chat})
    or exists (select 1 from app_state a where a.key = 'own_whatsapp' and a.value->>'chatId' = ${chat}))`;

/** SQL: this chat (no lead) stays out of the app. */
export const outSql = (chat: string) => `(exists (select 1 from wa_not_leads n where n.chat_id = ${chat})
    or exists (select 1 from removed_people rp where (rp.kind = 'whatsapp' and rp.value = ${chat}) or (rp.kind = 'phone' and ${chat} like '%@c.us' and rp.value = phone_key(split_part(${chat}, '@', 1))))
    or ${ownChatSql(chat)})`;

// ---------------------------------------------------------------------------------------------
// Which messages are kept

/**
 * The lead behind a number, wherever it came from: anyone you are in contact with, website forms and bookings, and
 * your WhatsApp lists. Numbers are compared by their last ten digits.
 */
export async function leadByPhone(phone: string): Promise<number | null> {
  if (phone.length < 10) return null;
  const r = await one<{ id: number }>(
    `select l.id from leads l join campaigns c on c.id = l.campaign_id
      where right(regexp_replace(coalesce(l.phone_norm, ''), '\\D', '', 'g'), 10) = right($1, 10)
        and (c.channel in ('website', 'booking', 'whatsapp') or l.sends_accepted > 0 or l.last_reply_at is not null or l.stage is not null)
        and not (l.is_duplicate and l.stage is null)
      order by (l.last_reply_at is not null or l.stage is not null or c.channel in ('website', 'booking')) desc, l.sends_accepted > 0 desc,
               l.last_reply_at desc nulls last, l.id desc limit 1`,
    [phone],
  );
  return r?.id ?? null;
}

/** The lead behind a chat whose number was hidden when they became a lead. */
export async function leadByHiddenId(chatId: string): Promise<number | null> {
  return (await one<{ id: number }>('select id from leads where wa_chat_id = $1 order by id limit 1', [chatId]))?.id ?? null;
}

export interface FirstMessage {
  session: string;
  /** "<digits>@c.us", or the privacy ID while the number is hidden. */
  chatId: string;
  /** The privacy ID the number was hidden behind, when there was one. */
  hiddenId?: string | null;
  fromMe: boolean;
  body: string | null;
  hasMedia: boolean;
  /** The raw message, for its kind. */
  message?: unknown;
}

/** Should a message with somebody who is not a lead be kept? */
export async function keepNewPerson(m: FirstMessage): Promise<boolean> {
  if (!m.fromMe && isNotification(m)) return false;
  const r = await one<{ out: boolean; off: boolean; kept: boolean }>(
    `select (${outSql('$1::text')} or exists (select 1 from wa_not_leads n where n.chat_id = $3)) as out,
            coalesce((select value->'off' ? $2 from app_state where key = 'new_people'), false) as off,
            exists (select 1 from wa_messages w where w.session = $2 and w.chat_id = $1 and w.lead_id is null and not w.from_me) as kept`,
    [m.chatId, m.session, m.hiddenId ?? null],
  );
  if (!r || r.out || r.off) return false;
  return !m.fromMe || r.kept;
}

export function isFresh(sentAt: Date): boolean {
  return Date.now() - sentAt.getTime() < FRESH_MS;
}

/** Accounts where new people are not shown. */
export async function newPeopleOff(): Promise<string[]> {
  return (await one<{ value: { off?: string[] } }>(`select value from app_state where key = 'new_people'`))?.value.off ?? [];
}

export async function setNewPeople(session: string, on: boolean): Promise<void> {
  const off = (await newPeopleOff()).filter((s) => s !== session);
  if (!on) off.push(session);
  await q(`insert into app_state (key, value) values ('new_people', $1) on conflict (key) do update set value = excluded.value, updated_at = now()`, [JSON.stringify({ off })]);
}

// ---------------------------------------------------------------------------------------------
// The list on Today

export interface NewPerson {
  session: string;
  chatId: string;
  name: string | null;
  phone: string | null;
  body: string | null;
  messages: number;
  lastAt: Date;
  /** The number of yours they wrote to. */
  toPhone: string | null;
}

/** SQL (a full select): one row per chat with a new person. */
const NEW_PEOPLE = `
  select w.session, w.chat_id, max(w.sent_at) filter (where not w.from_me and not w.is_auto) as last_in,
         max(w.sent_at) filter (where w.from_me) as last_out,
         (array_agg(w.body order by w.sent_at desc) filter (where not w.from_me and not w.is_auto))[1] as body,
         count(*) filter (where not w.from_me and not w.is_auto)::int as messages
    from wa_messages w
   where w.lead_id is null and not ${outSql('w.chat_id')}
     and not exists (select 1 from wa_messages k where k.chat_id = w.chat_id and k.lead_id is not null)
   group by w.session, w.chat_id
  having max(w.sent_at) filter (where not w.from_me and not w.is_auto) > now() - interval '${KEEP_DAYS} days'`;

/** For Today: new people of the last week still waiting for an answer from you, newest first (one row each, also when they wrote to two of your numbers). */
export async function newPeople(limit: number): Promise<{ rows: NewPerson[]; total: number }> {
  const rows = await q<NewPerson & { total: number }>(
    `with n as (${NEW_PEOPLE}),
     p as (select distinct on (n.chat_id) n.* from n left join wa_threads t on t.session = n.session and t.chat_id = n.chat_id
            where n.last_in > now() - interval '${ON_TODAY_DAYS} days' and n.last_in > coalesce(n.last_out, '-infinity') and n.last_in > coalesce(t.handled_at, '-infinity')
            order by n.chat_id, n.last_in desc)
     select p.session, p.chat_id as "chatId", c.name, coalesce(case when p.chat_id like '%@c.us' then replace(p.chat_id, '@c.us', '') end, c.phone) as phone,
            p.body, p.messages, p.last_in as "lastAt", split_part(s.phone, ':', 1) as "toPhone", count(*) over ()::int as total
       from p left join wa_contacts c on c.chat_id = p.chat_id left join wa_sessions s on s.name = p.session
      order by p.last_in desc limit $1`,
    [limit],
  );
  return { rows, total: rows[0]?.total ?? 0 };
}

// ---------------------------------------------------------------------------------------------
// The two answers

/**
 * Puts the person on the "Wrote to you on WhatsApp" list with their messages. `seen`: you did it yourself, so it does
 * not buzz. Returns the lead, also when they already were one. The caller runs deriveLeads() (or settleLead) after.
 */
export async function makeLead(session: string, chatId: string, opts: { seen: boolean }): Promise<number | null> {
  return tx(async (c) => {
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [`wa-lead:${chatId}`]);
    const known = (await c.query<{ id: number }>('select lead_id as id from wa_messages where chat_id = $1 and lead_id is not null order by sent_at desc limit 1', [chatId])).rows[0];
    if (known) return known.id;
    const chat = (
      await c.query<{ name: string | null; phone: string | null; camp: number | null }>(
        `select ct.name, ct.phone, (select id from campaigns where slug = $3) as camp
           from (select 1 from wa_messages where session = $1 and chat_id = $2 limit 1) x left join wa_contacts ct on ct.chat_id = $2`,
        [session, chatId, WROTE_FIRST],
      )
    ).rows[0];
    if (!chat?.camp) return null;
    const phone = digitsOf(chatId) ?? chat.phone;
    await c.query(`delete from removed_people where (kind = 'whatsapp' and value = $1) or (kind = 'phone' and value = phone_key($2))`, [chatId, phone]);
    const { id } = (
      await c.query<{ id: number }>(
        `insert into leads (campaign_id, source_row_key, name, phone, phone_norm, wa_chat_id, seen_at) values ($1, $2, $3, $4, $5, $6, case when $7 then now() end) returning id`,
        [chat.camp, `wa:${chatId}`, chat.name ?? formatPhone(phone) ?? 'New on WhatsApp', phone ? `+${phone}` : null, phone, chatId, opts.seen],
      )
    ).rows[0];
    await c.query('update wa_messages set lead_id = $2, campaign_id = $3, new_person = false where chat_id = $1 and lead_id is null', [chatId, id, chat.camp]);
    await c.query('delete from wa_not_leads where chat_id = $1', [chatId]);
    return id;
  });
}

/** After "It's a lead": sorts the lead in, and makes sure it shows under Leads even when they only wrote "thanks". */
export async function settleLead(leadId: number): Promise<void> {
  await deriveLeads();
  await q(
    `update leads l set stage = 'new', stage_source = 'whatsapp',
            stage_changed_at = coalesce((select max(w.sent_at) from wa_messages w where w.lead_id = l.id), now()) - interval '1 second'
      where l.id = $1 and ${STAGE_SQL} is null`,
    [leadId],
  );
}

/** Hides the person now; tidyNewPeople() deletes the messages a day later, so "Show again" can still bring them back. */
export async function markNotLead(chatId: string, by: string): Promise<void> {
  // The same person can have been saved under a privacy ID and under the number.
  await q(
    `insert into wa_not_leads (chat_id, name, created_by)
     select x.chat_id, (select name from wa_contacts where chat_id = $1), $2
       from (select $1::text as chat_id
             union select o.chat_id from wa_contacts c join wa_contacts o on o.phone = c.phone where c.chat_id = $1 and c.phone is not null) x
     on conflict (chat_id) do nothing`,
    [chatId, by],
  );
}

/** A lead that turned out not to be one. Only for people who wrote first: the lead is removed, the number is kept out. */
export async function removeWroteFirstLead(leadId: number, by: string): Promise<boolean> {
  const l = await one<{ chat: string }>(
    `select coalesce(l.wa_chat_id, l.phone_norm || '@c.us') as chat from leads l join campaigns c on c.id = l.campaign_id where l.id = $1 and c.slug = $2`,
    [leadId, WROTE_FIRST],
  );
  if (!l?.chat) return false;
  await markNotLead(l.chat, by);
  await q('update wa_messages set lead_id = null, campaign_id = null where lead_id = $1', [leadId]);
  await q('delete from leads where id = $1', [leadId]);
  return true;
}

export interface NotLead {
  chatId: string;
  name: string | null;
  phone: string | null;
  at: Date;
}

export async function notLeads(): Promise<NotLead[]> {
  return q<NotLead>(
    `select n.chat_id as "chatId", n.name, case when n.chat_id like '%@c.us' then replace(n.chat_id, '@c.us', '') end as phone, n.created_at as at
       from wa_not_leads n
      where not (n.chat_id like '%@lid' and exists (select 1 from wa_contacts c join wa_not_leads o on o.chat_id = c.phone || '@c.us' where c.chat_id = n.chat_id))
      order by n.created_at desc limit 500`,
  );
}

export async function showAgain(chatId: string): Promise<void> {
  await q(
    `delete from wa_not_leads where chat_id = $1
        or chat_id in (select chat_id from wa_contacts where phone || '@c.us' = $1)`,
    [chatId],
  );
}

/** Deletes chats you said are not leads (after a day) and new people nobody decided about (KEEP_DAYS after the last message). */
export async function tidyNewPeople(): Promise<number> {
  const gone = await q<{ chat_id: string }>(
    `delete from wa_messages w
      where w.lead_id is null
        and (exists (select 1 from wa_not_leads n where n.chat_id = w.chat_id and n.created_at < now() - interval '1 day')
             or (w.new_person and not exists (select 1 from wa_messages k where k.chat_id = w.chat_id and k.sent_at > now() - interval '${KEEP_DAYS} days')))
      returning w.chat_id`,
  );
  const chats = [...new Set(gone.map((r) => r.chat_id))];
  if (chats.length === 0) return 0;
  await q(
    `delete from wa_contacts c where (c.chat_id = any($1) or c.phone || '@c.us' = any($1))
        and not exists (select 1 from wa_messages w where w.chat_id = c.chat_id or w.chat_id = c.phone || '@c.us')
        -- the link between a hidden number and its real one is what keeps a "not a lead" out
        and not exists (select 1 from wa_not_leads n where n.chat_id = c.chat_id and c.chat_id like '%@lid')`,
    [chats],
  );
  await q('delete from wa_threads where chat_id = any($1) and not exists (select 1 from wa_messages w where w.chat_id = wa_threads.chat_id)', [chats]);
  await q('delete from wa_replies where chat_id = any($1) and lead_id is null', [chats]);
  return chats.length;
}
