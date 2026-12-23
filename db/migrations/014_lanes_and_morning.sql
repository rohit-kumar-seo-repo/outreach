-- Now / Today / When free: weaker ("warm") forum posts now wait in When free instead of being left out.
update inbound_messages set needs_you = true where kind = 'radar' and status = 'warm' and not needs_you;

-- The morning message is remembered here too, so it goes out once a day.
alter table lead_alerts drop constraint if exists lead_alerts_kind_check;
alter table lead_alerts add constraint lead_alerts_kind_check check (kind in ('lead', 'booked', 'starting', 'morning'));
-- Whether the alert also went to your own WhatsApp (null: not decided yet). Alerts from before this existed never do.
alter table lead_alerts add column if not exists whatsapp text check (whatsapp in ('sent', 'skipped'));
update lead_alerts set whatsapp = 'skipped' where whatsapp is null;

-- "Hi, are you from …?" campaigns: the plain yes that n8n answers with the pitch by itself. Not a reply that needs you.
alter table wa_messages add column if not exists is_confirm boolean not null default false;
