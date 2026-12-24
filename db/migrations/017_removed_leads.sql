-- "Remove" on a lead: it leaves every list, count and alert at once and stays out, also when the sheet is read again,
-- when the person writes again, or when they turn up on another list (see src/lib/crm/removed.ts).
-- The lead itself is kept, so "Bring back" returns it with its stage, notes and messages.
alter table leads add column removed_at timestamptz;
alter table leads add column removed_by text;
create index leads_removed on leads (removed_at desc) where removed_at is not null;

-- How a removed person is recognised again: 'email' (address), 'phone' (last 10 digits), 'instagram' (username) or
-- 'whatsapp' (privacy id of a chat whose number is hidden).
create table removed_people (
  kind        text not null check (kind in ('email', 'phone', 'instagram', 'whatsapp')),
  value       text not null,
  created_at  timestamptz not null default now(),
  created_by  text,
  primary key (kind, value)
);

create function phone_key(p text) returns text language sql immutable as $$
  select case when length(regexp_replace(coalesce(p, ''), '\D', '', 'g')) >= 10 then right(regexp_replace(p, '\D', '', 'g'), 10) end
$$;

-- Leads come in from several places (sheets, forms, bookings, WhatsApp, Instagram). Doing this here covers them all,
-- before a list or an alert can see the lead.
create function keep_removed_out() returns trigger language plpgsql as $$
begin
  if new.removed_at is null
     and (tg_op = 'INSERT' or (new.email_norm, new.phone_norm, new.ig_username, new.wa_chat_id) is distinct from (old.email_norm, old.phone_norm, old.ig_username, old.wa_chat_id))
     and exists (
       select 1 from removed_people r
        where (r.kind = 'email' and r.value = lower(new.email_norm))
           or (r.kind = 'phone' and r.value = phone_key(new.phone_norm))
           or (r.kind = 'phone' and new.wa_chat_id like '%@c.us' and r.value = phone_key(split_part(new.wa_chat_id, '@', 1)))
           or (r.kind = 'instagram' and r.value = lower(new.ig_username))
           or (r.kind = 'whatsapp' and r.value = new.wa_chat_id))
  then
    new.removed_at := now();
    new.removed_by := 'same person';
  end if;
  return new;
end $$;

create trigger leads_keep_removed_out before insert or update of email_norm, phone_norm, ig_username, wa_chat_id on leads
  for each row execute function keep_removed_out();
