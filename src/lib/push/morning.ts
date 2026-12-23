// The one message at 8:30: how many people need you today, who is first, and today's calls.
import { todoCountSql } from '@/lib/crm/attention';
import { listPipeline } from '@/lib/crm/queries';
import type { LeadCard } from '@/lib/crm/queries';
import { one, q } from '@/lib/db';
import { env } from '@/lib/env';
import { localDate } from '@/lib/time';
import { WROTE_FIRST } from '@/lib/whatsapp/first-contact';
import { newPeople } from '@/lib/whatsapp/new-people';
import { sendPush } from './send';
import { isQuiet, localMinutes, type PushSettings } from './settings';

export const MORNING_AT = 8 * 60 + 30;
/** After this (the server was down, or quiet hours end late) the day has started: no morning message any more. */
const MORNING_UNTIL = 11 * 60;

const clock = (d: Date) => new Intl.DateTimeFormat('en-IN', { timeZone: env.timezone, hour: 'numeric', minute: '2-digit', hour12: true }).format(d);
const PRICE = /\b(price|prices|pricing|cost|costs|charges?|rates?|quote|quotation|budget|fees?|how much|kitna)\b/i;

/** "Harbour Lettings asked about your price" */
export function whoFirst(l: Pick<LeadCard, 'name' | 'attention' | 'urgency' | 'replyChannel' | 'replyIntent' | 'replyText' | 'bookedAt'> & { campaignSlug?: string }): string {
  const who = l.name ?? 'Someone';
  if (l.attention === 'due') return l.bookedAt ? `your call with ${who}` : `your reminder about ${who}`;
  if (l.urgency === 'radar') return `a forum post, “${who}”`;
  if (l.replyChannel === 'website') return `${who} filled in your website form`;
  if (l.replyIntent === 'callback') return `${who} asked for a call`;
  if (l.replyIntent === 'question') return PRICE.test(l.replyText ?? '') ? `${who} asked about your price` : `${who} asked a question`;
  if (l.replyIntent === 'interested') return `${who} is interested`;
  return l.campaignSlug === WROTE_FIRST ? `${who} wrote to you on WhatsApp` : `${who} wrote back`;
}

export function morningText(d: { todo: number; free: number; first: string | null; calls: Date[]; people?: number }): { title: string; body: string } {
  const parts: string[] = [];
  if (d.todo > 0) {
    parts.push(`${d.todo} ${d.todo === 1 ? 'lead needs' : 'leads need'} you today.`);
    if (d.first) parts.push(`First: ${d.first.length > 90 ? `${d.first.slice(0, 89).trimEnd()}…` : d.first}.`);
  } else {
    parts.push('Nobody is waiting on you today.');
    if (d.free > 0) parts.push(`${d.free} ${d.free === 1 ? 'lead' : 'leads'} for when you are free.`);
  }
  if (d.people) parts.push(`${d.people} new ${d.people === 1 ? 'person' : 'people'} on WhatsApp: lead or not?`);
  if (d.calls.length === 1) parts.push(`1 call at ${clock(d.calls[0])}.`);
  if (d.calls.length > 1) parts.push(`${d.calls.length} calls, the first at ${clock(d.calls[0])}.`);
  return { title: 'Good morning, Rohit', body: parts.join(' ') };
}

/** Sends today's message once. Returns 1 if it went out now. Called with the lead-alerts lock held. */
export async function morningMessage(now: Date, s: PushSettings, badge: number): Promise<number> {
  const mins = localMinutes(now);
  if (!s.morning || mins < MORNING_AT || mins >= MORNING_UNTIL || isQuiet(s, now)) return 0;
  const key = `morning:${localDate(now)}`;
  if (await one(`select 1 as x from lead_alerts where dedupe_key = $1 and sent_at is not null`, [key])) return 0;
  const [first, todo, free, people, calls] = await Promise.all([
    listPipeline({ view: 'focus', limit: 1 }),
    one<{ n: number }>(todoCountSql()),
    listPipeline({ view: 'focus', lane: 'free', limit: 1 }),
    newPeople(1),
    q<{ at: Date }>(
      `select i.starts_at as at from inbound_messages i
        where i.kind = 'booking' and i.status = 'accepted' and i.starts_at > $1::timestamptz
          and i.starts_at < (($2::date + 1)::timestamp at time zone $3) order by i.starts_at`,
      [now, localDate(now), env.timezone],
    ),
  ]);
  const lead = first.rows[0];
  const msg = morningText({ todo: todo?.n ?? 0, free: free.total, first: lead && lead.lane !== 'free' ? whoFirst(lead) : null, calls: calls.map((c) => c.at), people: people.total });
  await q(`insert into lead_alerts (dedupe_key, kind, title, body, url, created_at, whatsapp) values ($1, 'morning', $2, $3, '/', $4, 'skipped') on conflict (dedupe_key) do nothing`, [key, msg.title, msg.body, now]);
  if ((await sendPush({ ...msg, url: '/', tag: 'morning', badge })) === 0) return 0;
  await q('update lead_alerts set sent_at = $2 where dedupe_key = $1', [key, now]);
  return 1;
}

