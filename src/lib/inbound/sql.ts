import { RADAR_HOURS } from './map';

/** SQL (inbound_messages aliased `i`): counts right now. Radar posts drop out after RADAR_HOURS or once answered; spam never counts. */
export const INBOUND_LIVE_SQL = `(coalesce(i.status, '') <> 'spam' and (i.kind <> 'radar' or (i.needs_you and i.received_at > now() - interval '${RADAR_HOURS} hours')))`;

/** SQL: the last time anyone on your side touched the lead (never null). Leads table aliased `l`. */
export const LAST_TOUCH_SQL = `coalesce(greatest(l.last_outbound_at, l.last_activity_at, l.stage_changed_at, l.attention_cleared_at), '-infinity'::timestamptz)`;

/** SQL: what waits for you says something; not just the "hello" or "ok" of a valuable lead. */
const SAYS_SOMETHING = `l.real_reply_at > ${LAST_TOUCH_SQL}`;

/**
 * SQL (leads aliased `l`): 'now' for a lead to answer right away (a website form, anyone asking for a call, a yes to
 * the pitch in a "Hi first" WhatsApp campaign, where the chat is live, any answer in a campaign with few and valuable
 * leads (hotReplies; "tomorrow 4 pm" after you asked for a time is an answer, not "later"; a bare "hello" or "ok" is
 * for Today), or somebody who wrote to you first on WhatsApp:
 * until you have answered, and after that when they ask or want something),
 * 'radar' for a forum post, else 'normal'. Only meaningful while the lead is waiting on you.
 */
export const URGENCY_SQL = `(case
  when exists (select 1 from inbound_messages i where i.lead_id = l.id and i.kind = 'form' and i.needs_you and i.received_at >= l.needs_reply_at) then 'now'
  when exists (select 1 from inbound_messages i where i.lead_id = l.id and i.kind = 'radar' and i.received_at >= l.needs_reply_at) then 'radar'
  when l.reply_intent = 'callback' and ${SAYS_SOMETHING} then 'now'
  when l.reply_intent = 'interested' and exists (select 1 from campaigns c where c.id = l.campaign_id and c.config->>'askFirst' = 'true') then 'now'
  when exists (select 1 from campaigns c where c.id = l.campaign_id and c.config->>'hotReplies' = 'true')
    and ${SAYS_SOMETHING} and (l.reply_intent is distinct from 'later' or l.last_outbound_at > (select min(w.sent_at) from wa_messages w where w.lead_id = l.id and not w.from_me)) then 'now'
  when (l.last_outbound_at is null or l.reply_intent in ('interested', 'question'))
    and exists (select 1 from campaigns c where c.id = l.campaign_id and c.config->>'wroteFirst' = 'true') then 'now'
  else 'normal' end)`;
