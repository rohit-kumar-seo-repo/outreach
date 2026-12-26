-- Calmer phone alerts (docs/ALERTS.md).
-- A "Namaste" or an "ok" from a lead on a short, valuable list waits for you on Today but does not buzz, so the last
-- message that really says something is kept apart from the last message.
alter table leads add column real_reply_at timestamptz;
update leads set real_reply_at = needs_reply_at where needs_reply_at is not null;

-- Our side of a chat: typed by you (true), sent by an automation (false), not known (null).
alter table wa_messages add column typed boolean;
update wa_messages set typed = true where source = 'dashboard_reply';

-- Asking for a call is worth a buzz of its own, even shortly after another one about the same lead.
alter table lead_alerts add column wants_call boolean not null default false;

-- Suspension leads: every message on your side that is not one of the planned texts was typed by you.
-- (New messages say so themselves; this is for the ones stored before.)
update wa_messages m set typed = true
  from leads l join campaigns c on c.id = l.campaign_id
 where l.id = m.lead_id and m.from_me and m.typed is null and btrim(coalesce(m.body, '')) <> ''
   and c.config->>'hotReplies' = 'true' and coalesce(l.raw->>'Message 1', '') <> ''
   and regexp_replace(m.body, '\s+', '', 'g') not in (
         regexp_replace(coalesce(l.raw->>'Message 1', ''), '\s+', '', 'g'),
         regexp_replace(coalesce(l.raw->>'Follow-up Message', ''), '\s+', '', 'g'),
         regexp_replace(coalesce(l.raw->>'Meet Message', ''), '\s+', '', 'g'));
