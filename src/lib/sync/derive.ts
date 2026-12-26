// Recomputes every lead's derived fields from the event tables. Idempotent; run after each sync.
import { q } from '../db';
import { registry } from '../registry';
import { finishRun, startRun } from './runs';
import { NEEDS_YOU_SQL, emailIntentSql, waIntentSql, waOnlyPoliteSql } from '../crm/intent';
import { INBOUND_LIVE_SQL } from '../inbound/sql';
import { classifyReplies } from './intent-sync';
import { reconcileWhatsApp } from './wa-store';

export const LEAD_STATUSES = [
  'ready',
  'awaiting_approval',
  'needs_draft',
  'queued',
  'sent',
  'followup_due',
  'replied',
  'in_conversation',
  'positive',
  'not_interested',
  'bounced',
  'unsubscribed',
  'completed',
  'failed',
  'invalid',
  'duplicate',
  'excluded',
  'unknown',
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export async function deriveLeads(): Promise<void> {
  const runId = await startRun('derive');
  try {
    // 0. WhatsApp chats: real numbers for privacy-ID chats, lead links, automatic greetings.
    await reconcileWhatsApp();
    // 0b. What each new reply means (interested, question, no, greeting, …).
    await classifyReplies();

    // 1. Duplicates inside a campaign: same email (email campaigns) or same WhatsApp chat.
    //    The row that was actually contacted (or the earliest row) stays primary.
    await q(
      `with ranked as (
         select l.id, first_value(l.id) over w as primary_id, row_number() over w as rn
           from leads l join campaigns c on c.id = l.campaign_id
          where (case when c.channel = 'whatsapp' then l.wa_chat_id else l.email_norm end) is not null
          window w as (partition by l.campaign_id, (case when c.channel = 'whatsapp' then l.wa_chat_id else l.email_norm end)
                       order by (exists (select 1 from send_attempts sa where sa.lead_id = l.id and sa.result = 'accepted')) desc,
                                l.present_in_source desc, l.source_row_number nulls last, l.id))
       update leads l set is_duplicate = (r.rn > 1), duplicate_of = case when r.rn > 1 then r.primary_id end
         from ranked r
        where l.id = r.id and (l.is_duplicate is distinct from (r.rn > 1) or l.duplicate_of is distinct from (case when r.rn > 1 then r.primary_id end))`,
    );

    // 2. Send aggregates (one row per step, so a send seen in n8n AND in the sheet counts once).
    await q(
      `with steps as (
         select lead_id, step,
                bool_or(result = 'accepted') as accepted,
                bool_or(result = 'failed') as failed,
                min(occurred_at) filter (where result = 'accepted') as first_at,
                max(occurred_at) filter (where result = 'accepted') as last_at
           from send_attempts where lead_id is not null and not is_internal group by lead_id, step),
       agg as (
         select lead_id,
                count(*) filter (where accepted)::int as sends,
                count(*) filter (where accepted and step > 0)::int as fus,
                max(step) filter (where accepted) as last_step,
                count(*) filter (where failed and not accepted)::int as failures,
                min(first_at) as first_at, max(last_at) as last_at
           from steps group by lead_id)
       update leads l set sends_accepted = coalesce(a.sends, 0), followups_accepted = coalesce(a.fus, 0), last_step = a.last_step,
              send_failures = coalesce(a.failures, 0), first_contacted_at = a.first_at, last_contacted_at = a.last_at
         from leads l2 left join agg a on a.lead_id = l2.id
        where l.id = l2.id
          and (l.sends_accepted, l.followups_accepted, l.last_step, l.send_failures, l.first_contacted_at, l.last_contacted_at)
              is distinct from (coalesce(a.sends, 0), coalesce(a.fus, 0), a.last_step, coalesce(a.failures, 0), a.first_at, a.last_at)`,
    );

    // 3. Replies (email + WhatsApp), latest classified sentiment, bounces, suppression.
    await q(
      `with em as (
         select lead_id, max(sent_at) as last_reply,
                (array_agg(sentiment order by sent_at desc) filter (where sentiment is not null))[1] as sentiment
           from mail_messages where is_outreach_reply and lead_id is not null group by lead_id),
       wa as (
         select lead_id, max(sent_at) as last_reply,
                (array_agg(sentiment order by sent_at desc) filter (where sentiment is not null))[1] as sentiment
           from wa_messages where not from_me and not is_auto and lead_id is not null group by lead_id),
       ig as (select lead_id, max(sent_at) as last_reply from ig_messages where not from_me and lead_id is not null group by lead_id),
       -- website forms and booked calls count as them writing to us; a radar post only while it is worth answering
       inb as (select i.lead_id, max(i.received_at) as last_reply from inbound_messages i where i.lead_id is not null and ${INBOUND_LIVE_SQL} group by i.lead_id),
       bo as (select lead_id, min(occurred_at) as at from bounces where lead_id is not null and bounce_type <> 'soft' group by lead_id),
       vals as (
         select l.id,
                greatest(em.last_reply, wa.last_reply, ig.last_reply, inb.last_reply) as last_reply,
                -- Whichever channel replied most recently decides the sentiment (a lead can reply by
                -- both email and WhatsApp; the newer classification wins, matching last_reply_at).
                case when wa.last_reply is not null and (em.last_reply is null or wa.last_reply >= em.last_reply) then coalesce(wa.sentiment, em.sentiment)
                     else coalesce(em.sentiment, wa.sentiment) end as sentiment,
                bo.at as bounced_at,
                s.reason as supp_reason
           from leads l
           left join em on em.lead_id = l.id
           left join wa on wa.lead_id = l.id
           left join ig on ig.lead_id = l.id
           left join inb on inb.lead_id = l.id
           left join bo on bo.lead_id = l.id
           left join lateral (
             select reason from suppressions s
              where (s.channel = 'email' and s.value_norm = l.email_norm)
                 or (s.channel = 'whatsapp' and (s.value_norm = l.phone_norm or s.value_norm = split_part(l.wa_chat_id, '@', 1)))
              order by (reason = 'hard_bounce') limit 1) s on true)
       update leads l set last_reply_at = v.last_reply, reply_sentiment = v.sentiment, bounced_at = v.bounced_at,
              suppressed = coalesce((v.supp_reason is not null and v.supp_reason <> 'hard_bounce') or v.sentiment = 'unsubscribe', false),
              suppression_reason = case when v.sentiment = 'unsubscribe' then 'unsubscribed' else v.supp_reason end
         from vals v
        where l.id = v.id
          and (l.last_reply_at, l.reply_sentiment, l.bounced_at, l.suppression_reason, l.suppressed)
              is distinct from (v.last_reply, v.sentiment, v.bounced_at, case when v.sentiment = 'unsubscribe' then 'unsubscribed' else v.supp_reason end,
                                coalesce((v.supp_reason is not null and v.supp_reason <> 'hard_bounce') or v.sentiment = 'unsubscribe', false))`,
    );

    // 3a. Our latest reply after the lead replied: sent from the dashboard, or typed in webmail
    //     (an outbound message in the lead's reply thread that is not an outreach send).
    await q(
      `with resp as (
         select lead_id, max(at) as at from (
           select r.lead_id, coalesce(r.sent_at, r.created_at) as at from mail_replies r
            where r.lead_id is not null and r.status in ('sent', 'unknown')
           union all
           select i.lead_id, o.sent_at from mail_messages i
             join mail_messages o on o.thread_key = i.thread_key and o.direction = 'outbound' and o.send_attempt_id is null
              and o.kind <> 'internal' and o.sent_at > i.sent_at
            where i.is_outreach_reply and i.lead_id is not null) x
          group by lead_id)
       update leads l set last_response_at = x.at
         from (select l2.id, resp.at from leads l2 left join resp on resp.lead_id = l2.id) x
        where l.id = x.id and l.last_response_at is distinct from x.at`,
    );

    // 3a2. The lead's reply intent: its latest substantive reply wins over a later "hi" / "thanks".
    await q(
      `with r as (
         select m.lead_id, m.sent_at as at, ${emailIntentSql('m')} as it, false as polite from mail_messages m where m.is_outreach_reply and m.lead_id is not null
         union all
         select w.lead_id, w.sent_at, ${waIntentSql('w')}, ${waOnlyPoliteSql('w')} from wa_messages w where not w.from_me and w.lead_id is not null
         union all
         select i.lead_id, i.received_at, coalesce(i.intent, 'interested'), false from inbound_messages i where i.lead_id is not null and ${INBOUND_LIVE_SQL}),
       pick as (
         select distinct on (lead_id) lead_id, it from r order by lead_id, (it not in ('greeting', 'ack', 'auto')) desc, polite, at desc nulls last)
       update leads l set reply_intent = x.it
         from (select l2.id, pick.it from leads l2 left join pick on pick.lead_id = l2.id) x
        where l.id = x.id and l.reply_intent is distinct from x.it`,
    );

    // 3a3. "Needs you" inputs: their latest message that needs a person, and the latest thing we
    //      sent after it on any channel (email replies come from 3a; WhatsApp from here). A lead is
    //      waiting on you while needs_reply_at is newer than everything you did (see src/lib/crm/attention.ts).
    //      real_reply_at leaves out a bare "hello" or "ok" of a valuable lead: only the rest is worth a buzz.
    await q(
      `with nr as (
         select lead_id, max(at) as at, max(at) filter (where not polite) as real_at from (
           select m.lead_id, m.sent_at as at, false as polite from mail_messages m
            where m.is_outreach_reply and m.lead_id is not null and ${emailIntentSql('m')} in ${NEEDS_YOU_SQL}
           union all
           select w.lead_id, w.sent_at, ${waOnlyPoliteSql('w')} from wa_messages w
            where not w.from_me and w.lead_id is not null and ${waIntentSql('w')} in ${NEEDS_YOU_SQL}
           union all
           -- Instagram: the DM bot marks the message where the lead asked for a call back / WhatsApp
           select g.lead_id, g.sent_at, false from ig_messages g where g.needs_you and g.lead_id is not null
           union all
           select i.lead_id, i.received_at, false from inbound_messages i where i.needs_you and i.lead_id is not null and ${INBOUND_LIVE_SQL}) x
          group by lead_id),
       ob as (
         select lead_id, max(at) as at from (
           select w.lead_id, w.sent_at as at from wa_messages w where w.from_me and w.lead_id is not null
           union all
           select r.lead_id, coalesce(r.sent_at, r.created_at) from wa_replies r where r.lead_id is not null and r.status in ('sent', 'unknown')
           union all
           -- only messages a person typed count as handling it; the bot's own answers don't
           select g.lead_id, g.sent_at from ig_messages g where g.from_me and g.lead_id is not null and g.stage = 'manual') y
          group by lead_id)
       update leads l set needs_reply_at = x.nr, real_reply_at = x.real_at, last_outbound_at = x.ob
         from (select l2.id, nr.at as nr, nr.real_at, greatest(ob.at, l2.last_response_at) as ob
                 from leads l2 left join nr on nr.lead_id = l2.id left join ob on ob.lead_id = l2.id) x
        where l.id = x.id and (l.needs_reply_at, l.real_reply_at, l.last_outbound_at) is distinct from (x.nr, x.real_at, x.ob)`,
    );

    // 3b. Latest recorded business outcome (qualified / meeting booked / won / lost).
    await q(
      `with latest as (
         select distinct on (lead_id) lead_id, outcome, occurred_on
           from lead_outcomes order by lead_id, occurred_on desc, recorded_at desc, id desc)
       update leads l set outcome = x.outcome, outcome_on = x.occurred_on
         from (select l2.id, latest.outcome, latest.occurred_on from leads l2 left join latest on latest.lead_id = l2.id) x
        where l.id = x.id and (l.outcome, l.outcome_on) is distinct from (x.outcome, x.occurred_on)`,
    );

    // 3c. Pipeline stage from a sheet's own sales-stage column (e.g. "Lead Stage" written by the
    //     reply-handling workflow). Fills an empty stage and keeps a sheet-sourced stage in step
    //     with the sheet; a stage a person set (or a recorded outcome) is never overwritten.
    //     Mirrors stageFromSheetText() in src/lib/crm/stages.ts.
    for (const src of registry().sources) {
      const col = src.columns.pipelineStage;
      if (!col) continue;
      await q(
        `with m as (
           select l.id, case
                    when coalesce(btrim(l.raw->>$3), '') <> '' then 'meeting'
                    when t ~* '(booked|meeting|call scheduled|demo)' then 'meeting'
                    when t ~* '(not interested|opt.?out|unsubscrib|declin|\\ylost\\y)' then 'lost'
                    when t ~* '(\\ywon\\y|signed|paid|converted)' then 'won'
                    when t ~* '(proposal|quote sent)' then 'proposal'
                    when t ~* '(interest|link sent|pricing|price)' then 'interested'
                    when t ~* '(handl|contacted|in talks|spoke|called)' then 'contacted'
                  end as st
             from leads l join sources s on s.id = l.source_id
             cross join lateral (select coalesce(l.raw->>$2, '') as t) x
            where s.key = $1)
         update leads l set stage = m.st, stage_source = 'sheet', stage_changed_at = now()
           from m
          where l.id = m.id and m.st is not null and l.stage is distinct from m.st
            and (l.stage is null or l.stage_source = 'sheet')`,
        [src.key, col, src.columns.meetingTime ?? ''],
      );
    }

    // 3d. …or from the sheet's status, where the list says what each status means for the stage (stageRules). A status
    //     that no longer says anything takes such a stage back. Dated by your last message, so it never hides a newer reply.
    for (const src of registry().sources) {
      if (!src.stageRules?.length) continue;
      await q(
        `with m as (
           select l.id, (select r->>'stage' from jsonb_array_elements($2::jsonb) with ordinality x(r, n) where l.sheet_status ~* (r->>'match') order by n limit 1) as st
             from leads l join sources s on s.id = l.source_id where s.key = $1)
         update leads l set stage = m.st, stage_source = case when m.st is not null then 'sheet' end, stage_changed_at = coalesce(l.last_outbound_at, l.last_reply_at, now())
           from m
          where l.id = m.id and l.stage is distinct from m.st and (l.stage_source = 'sheet' or (l.stage is null and m.st is not null))`,
        [src.key, JSON.stringify(src.stageRules)],
      );
    }

    // 4. Next follow-up per the campaign's real sequence rules (see config/registry.json).
    //    A lead with a recorded outcome (e.g. meeting booked, lost) gets no automatic follow-up date.
    for (const camp of registry().campaigns) {
      const f = camp.followup;
      let expr = 'null::timestamptz';
      if (f.mode === 'source_schedule') {
        expr = 'l.source_next_touch_at';
      } else if (f.mode === 'days_after_last' && f.cadenceDays?.length) {
        const cases = f.cadenceDays.map((d, i) => `when l.last_step = ${i} then l.last_contacted_at + interval '${Number(d)} days'`).join(' ');
        expr = `case ${cases} else null end`;
      }
      await q(
        `update leads l set next_followup_at = x.nf
           from (select l.id,
                   case when l.last_reply_at is not null or l.suppressed or l.bounced_at is not null or l.outcome is not null or l.sheet_state in ('replied', 'completed', 'bounced', 'excluded')
                        then l.manual_followup_at
                        else nullif(least(coalesce(${expr}, 'infinity'::timestamptz), coalesce(l.manual_followup_at, 'infinity'::timestamptz)), 'infinity'::timestamptz)
                   end as nf
                   from leads l join campaigns c on c.id = l.campaign_id where c.slug = $1) x
          where l.id = x.id and l.next_followup_at is distinct from x.nf`,
        [camp.slug],
      );
    }

    // 5. Status, in strict priority order. Every value is traceable to an event or a sheet state.
    const maxSteps = registry()
      .campaigns.filter((c) => c.followup.maxSteps !== undefined)
      .map((c) => `when c.slug = '${c.slug.replace(/'/g, "''")}' then ${Number(c.followup.maxSteps)}`)
      .join(' ');
    await q(
      `update leads l set status = x.st, updated_at = now()
         from (select l.id, case
                 when l.suppressed then 'unsubscribed'
                 when l.bounced_at is not null or l.sheet_state = 'bounced' then 'bounced'
                 when l.reply_sentiment = 'not_interested' then 'not_interested'
                 when l.last_reply_at is not null and l.last_response_at >= l.last_reply_at then 'in_conversation'
                 when l.reply_sentiment = 'positive' then 'positive'
                 when l.last_reply_at is not null or (l.sheet_state = 'replied' and l.sends_accepted > 0) then 'replied'
                 when l.is_duplicate and l.sends_accepted = 0 then 'duplicate'
                 when l.sends_accepted > 0 and l.next_followup_at is not null and l.next_followup_at <= now() then 'followup_due'
                 when l.sends_accepted > 0 and (l.sheet_state = 'completed' or l.last_step >= (case ${maxSteps || 'when false then 0'} else 999 end)) then 'completed'
                 when l.sends_accepted > 0 then 'sent'
                 when l.send_failures > 0 then 'failed'
                 when c.channel = 'email' and not coalesce(l.email_valid, false) then 'invalid'
                 when c.channel = 'whatsapp' and l.wa_chat_id is null then 'invalid'
                 when l.sheet_state = 'excluded' then 'excluded'
                 when l.sheet_state = 'queued' then 'queued'
                 when l.sheet_state = 'awaiting_approval' then 'awaiting_approval'
                 when l.sheet_state = 'ready' then 'ready'
                 when l.sheet_state = 'new' then 'needs_draft'
                 when l.sheet_state = 'completed' then 'completed'
                 else 'unknown' end as st
                 from leads l join campaigns c on c.id = l.campaign_id) x
        where l.id = x.id and l.status is distinct from x.st`,
    );

    // 6. Campaign start = first accepted send with a known time.
    await q(
      `update campaigns c set started_at = x.first_at
         from (select campaign_id, min(occurred_at) as first_at from send_attempts where result = 'accepted' and occurred_at is not null group by campaign_id) x
        where c.id = x.campaign_id and c.started_at is distinct from x.first_at`,
    );
    await finishRun(runId, 'success');
  } catch (err) {
    await finishRun(runId, 'error', {}, (err as Error).message);
    throw err;
  }
}
