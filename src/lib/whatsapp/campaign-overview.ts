// Read side of the WhatsApp campaign pages: the few numbers worth seeing per campaign.
import { q } from '../db';
import { env } from '../env';
import { STAGE_SQL, OPEN_STAGES } from '../crm/stages';
import { wroteFirstSql } from './first-contact';

export interface CampaignNumbers {
  slug: string;
  name: string;
  /** Its n8n workflow is switched on. */
  workflowOn: boolean;
  newToday: number;
  /** Open leads: they answered with something worth your time and are not won or lost. */
  interested: number;
  won: number;
  contacted: number;
  left: number;
  lastSendAt: Date | null;
}

export async function campaignNumbers(): Promise<CampaignNumbers[]> {
  return q<CampaignNumbers>(
    `select c.slug, c.name, (c.status = 'active') as "workflowOn",
            (select count(*)::int from send_attempts sa where sa.campaign_id = c.id and sa.result = 'accepted' and sa.step = 0
                and (sa.occurred_at at time zone $1)::date = (now() at time zone $1)::date) as "newToday",
            (select max(sa.occurred_at) from send_attempts sa where sa.campaign_id = c.id and sa.result = 'accepted') as "lastSendAt",
            coalesce(l.interested, 0) as interested, coalesce(l.won, 0) as won, coalesce(l.contacted, 0) as contacted, coalesce(l.remaining, 0) as "left"
       from campaigns c
       left join lateral (
         select count(*) filter (where ${STAGE_SQL} = any($2) and (not l.is_duplicate or l.stage is not null))::int as interested,
                count(*) filter (where l.stage = 'won')::int as won,
                count(*) filter (where l.sends_accepted > 0)::int as contacted,
                count(*) filter (where l.present_in_source and l.status in ('ready', 'queued', 'awaiting_approval', 'needs_draft', 'failed'))::int as remaining
           from leads l where l.campaign_id = c.id) l on true
      where c.channel = 'whatsapp' and not ${wroteFirstSql('c')}
      order by c.name`,
    [env.timezone, OPEN_STAGES],
  );
}
