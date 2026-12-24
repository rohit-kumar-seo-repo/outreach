// "Remove" (not a lead, or not relevant). A removed lead keeps its row with removed_at set; STAGE_SQL, attentionSql() and
// the two inboxes leave such leads out, and the trigger in 017_removed_leads.sql keeps the same person out when they
// come in again from anywhere. "Bring back" undoes all of it.
import { one, q, tx } from '../db';
import { WROTE_FIRST } from '../whatsapp/first-contact';
import { removeWroteFirstLead } from '../whatsapp/new-people';

/** An address or number that this many leads share is a placeholder or a switchboard, not one person. */
const SHARED_BY = 10;

/** SQL (a full select): every (id, kind, value) that identifies the leads in $1. */
const KEYS_OF = `
  select l.id, k.kind, k.value
    from leads l left join wa_contacts w on w.chat_id = l.wa_chat_id
   cross join lateral (values
     ('email', nullif(lower(btrim(l.email_norm)), '')),
     ('phone', phone_key(l.phone_norm)),
     ('phone', case when l.wa_chat_id like '%@c.us' then phone_key(split_part(l.wa_chat_id, '@', 1)) else phone_key(w.phone) end),
     ('instagram', nullif(lower(l.ig_username), '')),
     ('whatsapp', case when l.wa_chat_id like '%@lid' then l.wa_chat_id end)) k(kind, value)
   where l.id = any($1::bigint[]) and k.value is not null`;

/** SQL: lead `l` is one of the people in CTE `k` (kind, value). */
const IS_ONE_OF = `exists (select 1 from k where (k.kind = 'email' and k.value = lower(l.email_norm))
     or (k.kind = 'phone' and k.value in (phone_key(l.phone_norm), case when l.wa_chat_id like '%@c.us' then phone_key(split_part(l.wa_chat_id, '@', 1)) end))
     or (k.kind = 'instagram' and k.value = lower(l.ig_username))
     or (k.kind = 'whatsapp' and k.value = l.wa_chat_id))`;

/** Removes these leads and every other lead of the same people. Returns how many of the given ones exist. */
export async function removeLeads(ids: number[], by: string): Promise<number> {
  if (ids.length === 0) return 0;
  return tx(async (c) => {
    const found = await q<{ id: number }>(`update leads set removed_at = coalesce(removed_at, now()), removed_by = $2 where id = any($1::bigint[]) returning id`, [ids, by], c);
    if (found.length === 0) return 0;
    const keys = await q<{ kind: string; value: string }>(
      `with mine as (select distinct kind, value from (${KEYS_OF}) x)
       select m.kind, m.value from mine m
        where (select count(*) from (select 1 from leads l
                where case m.kind when 'email' then lower(l.email_norm) = m.value when 'phone' then phone_key(l.phone_norm) = m.value
                      when 'instagram' then lower(l.ig_username) = m.value else l.wa_chat_id = m.value end limit ${SHARED_BY + 1}) n) <= ${SHARED_BY}`,
      [ids],
      c,
    );
    if (keys.length) {
      await rememberPeople(keys, by, c);
      await q(
        `with k as (select * from unnest($1::text[], $2::text[]) as x(kind, value))
         update leads l set removed_at = now(), removed_by = $3 where l.removed_at is null and ${IS_ONE_OF}`,
        [keys.map((k) => k.kind), keys.map((k) => k.value), by],
        c,
      );
    }
    return found.length;
  });
}

type Client = Parameters<typeof q>[2];

async function rememberPeople(keys: { kind: string; value: string }[], by: string, c?: Client): Promise<void> {
  await q(
    `insert into removed_people (kind, value, created_by) select x.kind, x.value, $3 from unnest($1::text[], $2::text[]) as x(kind, value) on conflict do nothing`,
    [keys.map((k) => k.kind), keys.map((k) => k.value), by],
    c,
  );
}

/** Somebody in the email inbox who is not linked to a lead: their address is kept out. Returns the address. */
export async function removeSender(threadKey: string, by: string): Promise<string | null> {
  const r = await one<{ email: string }>(
    `select lower(m.counterpart) as email from mail_messages m
      where m.thread_key = $1 and m.direction = 'inbound' and m.kind in ('message', 'auto_reply') and m.counterpart like '%@%'
        and not exists (select 1 from mailboxes b where lower(b.address) = lower(m.counterpart))
      order by m.sent_at desc nulls last limit 1`,
    [threadKey],
  );
  if (!r) return null;
  await rememberPeople([{ kind: 'email', value: r.email }], by);
  await q(`update leads set removed_at = now(), removed_by = $2 where removed_at is null and lower(email_norm) = $1`, [r.email, by]);
  return r.email;
}

/** Undo: these leads, and every other lead of the same people, are back where they were. */
export async function bringBackLeads(ids: number[]): Promise<number> {
  if (ids.length === 0) return 0;
  return tx(async (c) => {
    const back = await q<{ id: number }>(
      `with k as (select distinct kind, value from (${KEYS_OF}) x)
       update leads l set removed_at = null, removed_by = null where l.removed_at is not null and (l.id = any($1::bigint[]) or ${IS_ONE_OF}) returning l.id`,
      [ids],
      c,
    );
    const all = [...new Set([...ids, ...back.map((r) => r.id)])];
    await q(`delete from removed_people r using (${KEYS_OF}) x where r.kind = x.kind and r.value = x.value`, [all], c);
    return back.length;
  });
}

export async function bringBackEmail(email: string): Promise<void> {
  const leads = await q<{ id: number }>('select id from leads where removed_at is not null and lower(email_norm) = lower($1)', [email]);
  if (leads.length) await bringBackLeads(leads.map((l) => l.id));
  await q(`delete from removed_people where kind = 'email' and value = lower($1)`, [email]);
}

/** A WhatsApp chat you said is not a lead, shown again: the number is no longer kept out either. */
export async function forgetChat(chatId: string): Promise<void> {
  await q(
    `delete from removed_people where (kind = 'whatsapp' and value = $1) or (kind = 'phone' and value in (phone_key(case when $1 like '%@c.us' then split_part($1, '@', 1) end), (select phone_key(phone) from wa_contacts where chat_id = $1)))`,
    [chatId],
  );
}

export interface RemovedPerson {
  /** What to send back to bring them back. */
  leadId: number | null;
  chatId: string | null;
  email: string | null;
  name: string;
  detail: string | null;
  phone: string | null;
  at: Date;
  /** They wrote (or came in again) after you removed them. */
  againAt: Date | null;
}

/** Everyone you removed, newest first: leads (one row per person), WhatsApp chats and email senders without a lead. */
export async function removedList(search = '', limit = 200): Promise<{ rows: RemovedPerson[]; total: number }> {
  const s = search.trim().toLowerCase();
  const digits = s.replace(/\D/g, '');
  const rows = await q<RemovedPerson & { total: number }>(
    `with p as (
       select * from (
         select distinct on (coalesce(lower(l.email_norm), phone_key(l.phone_norm), lower(l.ig_username), l.id::text))
                l.id as "leadId", null::text as "chatId", l.email_norm as email, coalesce(l.name, l.email_norm, l.phone, 'Lead') as name, c.name as detail, l.phone_norm as phone,
                min(l.removed_at) over w as at,
                case when max(l.last_reply_at) over w > min(l.removed_at) over w then max(l.last_reply_at) over w end as "againAt"
           from leads l join campaigns c on c.id = l.campaign_id where l.removed_at is not null
         window w as (partition by coalesce(lower(l.email_norm), phone_key(l.phone_norm), lower(l.ig_username), l.id::text))
          order by coalesce(lower(l.email_norm), phone_key(l.phone_norm), lower(l.ig_username), l.id::text), (l.removed_by = 'same person'), l.last_reply_at desc nulls last, l.id) a
       union all
       select null, n.chat_id, null, coalesce(n.name, 'WhatsApp chat'), 'WhatsApp', case when n.chat_id like '%@c.us' then split_part(n.chat_id, '@', 1) end, n.created_at, null
         from wa_not_leads n
        where not (n.chat_id like '%@lid' and exists (select 1 from wa_contacts c join wa_not_leads o on o.chat_id = c.phone || '@c.us' where c.chat_id = n.chat_id))
       union all
       select null, null, r.value, r.value, 'Email', null, r.created_at,
              (select max(m.sent_at) from mail_messages m where lower(m.counterpart) = r.value and m.direction = 'inbound' and m.sent_at > r.created_at)
         from removed_people r where r.kind = 'email' and not exists (select 1 from leads l where l.removed_at is not null and lower(l.email_norm) = r.value))
     select p.*, count(*) over ()::int as total from p
      where $1 = '' or lower(p.name) like '%' || $1 || '%' or coalesce(p.email, '') like '%' || $1 || '%' or (length($2) >= 4 and coalesce(p.phone, '') like '%' || $2 || '%')
      order by p.at desc limit $3`,
    [s, digits, limit],
  );
  return { rows, total: rows[0]?.total ?? 0 };
}

/**
 * People who wrote to you first on WhatsApp and were removed: after a day their chat is deleted and no longer saved,
 * as for "Not a lead" on a new person. Leads you worked on (a call, a note, a stage, a deal) are kept as they are.
 */
export async function tidyRemoved(): Promise<number> {
  const rows = await q<{ id: number }>(
    `select l.id from leads l join campaigns c on c.id = l.campaign_id
      where c.slug = $1 and l.removed_at < now() - interval '1 day' and l.deal_value is null and coalesce(l.stage_source, '') <> 'manual'
        and not exists (select 1 from lead_activities a where a.lead_id = l.id)`,
    [WROTE_FIRST],
  );
  for (const r of rows) await removeWroteFirstLead(r.id, 'removed');
  return rows.length;
}
