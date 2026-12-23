-- One line on what each lead wants and a reply ready to check, written by the AI in your own n8n
-- (see src/lib/brief/). At most one per lead: a new message from them makes it out of date.
create table lead_briefs (
  lead_id      bigint primary key references leads(id) on delete cascade,
  message_key  text not null,            -- which message of theirs it answers: "<channel>:<milliseconds>"
  mode         text not null check (mode in ('reply', 'checkin')),  -- answer them, or check in after they went quiet
  want         text,
  reply        text,
  tries        int not null default 0,   -- failed attempts for this message; after a few the built-in text stays
  written_at   timestamptz,              -- null: not written yet
  updated_at   timestamptz not null default now()
);
