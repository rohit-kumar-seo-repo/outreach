-- The first re-check (2026-12-22) also imported old form checks sent from our own site addresses or from
-- made-up ones (@example.…). They are ignored from now on (src/lib/inbound/map.ts); this removes the ones already in.
-- Only leads that a website form created, and that nothing else has touched.
delete from leads l
 using campaigns c
 where c.id = l.campaign_id
   and c.channel = 'website'
   and l.source_row_key like 'in:%'
   and (l.email_norm ~ '@(rohitkumarseo\.tech|rohitkumarseo\.com|adssuspensionrecovery\.com|rkdigitalmedia\.in)$'
     or l.email_norm ~ '@example\.[a-z.]+$')
   and not exists (select 1 from inbound_messages m where m.lead_id = l.id and m.kind <> 'form')
   and not exists (select 1 from lead_activities a where a.lead_id = l.id);
