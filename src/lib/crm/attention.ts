// "To do": which leads are actually waiting on a person, and how soon. Everything else (people who
// only said hi / thanks, auto-replies, no's, leads you removed, leads you already answered and are waiting on, leads
// parked behind a future reminder, closed deals) stays out of the way.
//
// Server-only (reads the app timezone). First WHY a lead needs you:
//   reply they wrote something that needs you (interested, a question, wants a call, …) after
//         the last thing you did: a reply on any channel, a call, a note, a stage change or Done;
//   due   a reminder you set is due today (or overdue), whatever the stage;
//   (a reminder later than today parks the lead: it is not shown until then, unless they send a
//   website form or ask for a call after you set it);
//   cold  an interested / meeting / proposal lead with no touch from either side for COLD_DAYS.
//
// Then WHEN, the three lists on Today:
//   now    a website form, anyone asking for a call, a yes to a WhatsApp pitch, a booked call starting within CALL_SOON_MINUTES;
//   today  any other question or interest, a hot radar post, your reminders;
//   free   hot leads gone quiet, warm radar posts, people who said "later".
// A lead that kept waiting slides down so the lists stay honest: out of Now after NOW_DAYS, into When free after TODAY_DAYS.
import { env } from '../env';
import { URGENCY_SQL } from '../inbound/sql';
import { STAGE_SQL } from './stages';

export const ATTENTION = ['reply', 'due', 'cold'] as const;
export type Attention = (typeof ATTENTION)[number];
export const COLD_DAYS = 5;

export function isAttention(v: unknown): v is Attention {
  return typeof v === 'string' && (ATTENTION as readonly string[]).includes(v);
}

export const LANES = ['now', 'today', 'free'] as const;
export type Lane = (typeof LANES)[number];
/** A booked call moves to Now (and buzzes) this long before it starts, and stays there while it is likely still on. */
export const CALL_SOON_MINUTES = 15;
const CALL_LASTS_MINUTES = 30;
export const NOW_DAYS = 3;
export const TODAY_DAYS = 14;

export function isLane(v: unknown): v is Lane {
  return typeof v === 'string' && (LANES as readonly string[]).includes(v);
}

export const LANE_META: Record<Lane, { title: string; when: string; help: string }> = {
  now: { title: 'Now', when: 'Answer right away', help: 'New website enquiries, people asking for a call or saying yes on WhatsApp, and calls about to start.' },
  today: { title: 'Today', when: 'Before evening', help: 'Questions, prices, hot forum posts and your own reminders.' },
  free: { title: 'When free', when: 'No rush', help: `Good leads quiet for ${COLD_DAYS} days or more, people who said “later” or have waited over two weeks, and weaker forum posts.` },
};

function tzLiteral(): string {
  return `'${env.timezone.replace(/'/g, "''")}'`;
}

/** SQL: end of today in the app timezone (a timestamptz). */
export function endOfTodaySqlLiteral(): string {
  const tz = tzLiteral();
  return `((((now() at time zone ${tz})::date + 1)::timestamp) at time zone ${tz})`;
}

/** SQL: the last time anyone on your side touched the lead (never null). Leads table aliased `l`. */
export const LAST_TOUCH_SQL = `coalesce(greatest(l.last_outbound_at, l.last_activity_at, l.stage_changed_at, l.attention_cleared_at), '-infinity'::timestamptz)`;

/** SQL: they wrote something that needs you after your last touch. */
const waitingSql = `(l.needs_reply_at > ${LAST_TOUCH_SQL} and ${STAGE_SQL} is not null and (l.stage is not null or ${STAGE_SQL} <> 'lost'))`;

/** SQL: …and it is one to answer right away (URGENCY_SQL), with no call booked since. Beats a reminder you set before it. */
const freshNowSql = `(${waitingSql} and ${URGENCY_SQL} = 'now' and not (l.is_duplicate and l.stage is null)
      and not exists (select 1 from inbound_messages i where i.lead_id = l.id and i.kind = 'booking' and i.status = 'accepted' and i.starts_at > now() and i.received_at >= l.needs_reply_at))`;

/** SQL: 'reply' | 'due' | 'cold' | null for a lead (leads table aliased `l`). */
export function attentionSql(): string {
  return `(case
    when l.removed_at is not null then null
    when ${freshNowSql} then 'reply'
    when l.manual_followup_at is not null and l.manual_followup_at < ${endOfTodaySqlLiteral()} then 'due'
    when l.manual_followup_at is not null then null
    when l.is_duplicate and l.stage is null then null
    when ${waitingSql} then 'reply'
    when ${STAGE_SQL} in ('interested', 'meeting', 'proposal') and greatest(l.last_reply_at, ${LAST_TOUCH_SQL}) < now() - interval '${COLD_DAYS} days' then 'cold'
  end)`;
}

/** SQL: a booked call that is about to start or has just started. */
const CALL_SOON_SQL = `exists (select 1 from inbound_messages i where i.lead_id = l.id and i.kind = 'booking' and i.status = 'accepted'
      and i.starts_at between now() - interval '${CALL_LASTS_MINUTES} minutes' and now() + interval '${CALL_SOON_MINUTES} minutes')`;

/** SQL: 'now' | 'today' | 'free' | null: the list on Today a lead belongs in (null: it does not need you). */
export function laneSql(): string {
  return `(case ${attentionSql()}
    when 'cold' then 'free'
    when 'due' then case when ${CALL_SOON_SQL} then 'now' else 'today' end
    when 'reply' then case when l.needs_reply_at < now() - interval '${TODAY_DAYS} days' then 'free' else case ${URGENCY_SQL}
      when 'now' then case when l.needs_reply_at < now() - interval '${NOW_DAYS} days' then 'today' else 'now' end
      when 'radar' then case when exists (select 1 from inbound_messages i where i.lead_id = l.id and i.kind = 'radar' and i.status = 'warm') then 'free' else 'today' end
      else case when l.reply_intent = 'later' then 'free' else 'today' end end end
  end)`;
}

/** SQL: only leads that can need you at all. Put it in front of the rules above so big lists stay fast. */
export const MAY_NEED_YOU_SQL = `(l.removed_at is null and (l.last_reply_at is not null or l.manual_followup_at is not null or l.stage is not null))`;

/** SQL (a full select): how many people need you today (Now + Today). The number on the app icon, the Today tab and the morning message. */
export function todoCountSql(): string {
  return `select count(*)::int as n from leads l where ${MAY_NEED_YOU_SQL} and ${laneSql()} in ('now', 'today')`;
}

/**
 * SQL order: Now, Today, When free. Inside a list: a call about to start, then people who wrote (newest
 * first), then your reminders (earliest first), then forum posts (newest first), then leads gone quiet (hottest stage first).
 */
export function laneOrderSql(): string {
  const a = attentionSql();
  return `case ${laneSql()} when 'now' then 0 when 'today' then 1 else 2 end,
    case ${a} when 'due' then case when ${CALL_SOON_SQL} then 0 else 2 end
      when 'reply' then case ${URGENCY_SQL} when 'radar' then 3 else 1 end else 4 end,
    case when ${a} = 'due' then l.manual_followup_at end asc nulls last,
    case when ${a} = 'reply' then l.needs_reply_at end desc nulls last,
    case ${STAGE_SQL} when 'proposal' then 0 when 'meeting' then 1 when 'interested' then 2 else 3 end,
    l.starred desc, l.id desc`;
}
