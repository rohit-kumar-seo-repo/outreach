-- People who write to one of your WhatsApp numbers first. Their chat is kept without a lead until you say what
-- it is: "It's a lead" or "Not a lead" (see src/lib/whatsapp/new-people.ts).

-- Everyone you said is not a lead: their chat stays out of the app, also when they write again.
create table wa_not_leads (
  chat_id     text primary key,       -- "<digits>@c.us", or "<privacy id>@lid" while the number is hidden
  name        text,
  created_at  timestamptz not null default now(),
  created_by  text
);

-- Saved from somebody the app did not know. Only these are removed again when nobody decides.
alter table wa_messages add column new_person boolean not null default false;
create index wa_messages_no_lead on wa_messages (sent_at desc) where lead_id is null;
