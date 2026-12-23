import type { CampaignControls, CampaignState } from '@/lib/whatsapp/campaign-rules';

/** "Up to 10 new businesses a day, every day, 11 am to 1 pm." */
export function onMeans(c: CampaignControls, s: CampaignState): string {
  if (s.perDay === null) return `Sends new messages ${c.schedule}.`;
  if (s.perDay === 0) return 'On, but set to 0 messages a day, so nothing goes out.';
  return `Up to ${s.perDay} new ${s.perDay === 1 ? 'business' : 'businesses'} a day, ${c.schedule}.`;
}
