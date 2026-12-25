-- Changes the app makes to a lead's row in the "Suspension Leads" sheet tab: you answered or called, removed the lead,
-- or approved it. Kept until n8n confirms them, so an automatic message never goes out because one request got lost
-- (see src/lib/suspension/changes.ts).
create table sheet_updates (
  id           bigint generated always as identity primary key,
  lead_id      bigint not null references leads(id) on delete cascade,
  row_key      text not null,
  change       jsonb not null,
  -- the values before it, for "Undo"
  before       jsonb not null default '{}',
  reason       text not null check (reason in ('you', 'removed', 'back')),
  created_by   text not null,
  created_at   timestamptz not null default now(),
  tries        int not null default 0,
  next_try_at  timestamptz not null default now(),
  done_at      timestamptz,
  -- 'saved', 'refused: …' or 'replaced'
  result       text
);
create index sheet_updates_open on sheet_updates (lead_id) where done_at is null;
create index sheet_updates_lead on sheet_updates (lead_id, id desc);
