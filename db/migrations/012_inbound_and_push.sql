-- Leads that come to us (2026-12-22): website forms, booked calls and radar posts, plus phone alerts.
-- Every arrival is one inbound_messages row, idempotent on ext_id, so the instant push from n8n and the
-- 15-minute re-check through the Data Bridge can both deliver the same lead without doubling it.
alter table campaigns drop constraint if exists campaigns_channel_check;
alter table campaigns add constraint campaigns_channel_check
  check (channel in ('email', 'whatsapp', 'instagram', 'website', 'booking', 'radar'));

create table inbound_messages (
  id           bigserial primary key,
  ext_id       text not null unique,
  kind         text not null check (kind in ('form', 'booking', 'radar')),
  source       text not null,                  -- the site ("rohitkumarseo.com"), "cal.com", or the forum
  lead_id      bigint references leads(id) on delete cascade,
  campaign_id  int references campaigns(id) on delete set null,
  title        text,                           -- service asked for / meeting type / post title
  body         text,                           -- their own words
  intent       text,                           -- see src/lib/crm/intent.ts
  needs_you    boolean not null default false,
  link         text,                           -- page the form was on / meeting link / the post
  starts_at    timestamptz,                    -- booked calls
  status       text,                           -- booked calls: accepted | cancelled | rescheduled
  details      jsonb not null default '{}',
  received_at  timestamptz not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index inbound_messages_lead on inbound_messages (lead_id, received_at desc);
create index inbound_messages_starts on inbound_messages (starts_at) where kind = 'booking' and status = 'accepted';

-- When you last opened the lead: a "Now" lead you have not opened gets one second buzz.
alter table leads add column seen_at timestamptz;

-- One row per phone / browser that turned alerts on. The endpoint is the device's private push address.
create table push_subscriptions (
  id          bigserial primary key,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  device      text,
  created_at  timestamptz not null default now(),
  last_ok_at  timestamptz,
  last_error  text,
  failures    int not null default 0
);

-- What was (or will be) buzzed. dedupe_key makes each event alert once.
create table lead_alerts (
  id          bigserial primary key,
  dedupe_key  text not null unique,
  kind        text not null check (kind in ('lead', 'booked', 'starting')),
  lead_id     bigint references leads(id) on delete cascade,
  title       text not null,
  body        text not null,
  url         text not null,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz,
  repeat_at   timestamptz,                     -- the one second buzz
  closed      text                             -- why it will not (or no longer) buzz: handled | expired
);
create index lead_alerts_open on lead_alerts (created_at) where closed is null;
