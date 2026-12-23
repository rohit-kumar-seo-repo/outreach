'use server';

// Changing a live WhatsApp campaign from the app: its switch, its messages and how many go out a day.
import { revalidatePath } from 'next/cache';
import { assertSameOrigin, requireSession } from '@/lib/auth/session';
import { q } from '@/lib/db';
import { controlsFor, type SettingKey, type SettingValues } from '@/lib/whatsapp/campaign-rules';
import { saveSettings } from '@/lib/whatsapp/live-settings';

export type CampaignSave = { ok: true; values: SettingValues } | { ok: false; error: string };

export async function changeCampaign(slug: string, changes: Record<string, string | number>): Promise<CampaignSave> {
  await assertSameOrigin();
  const actor = (await requireSession()).email;
  const c = controlsFor(String(slug));
  if (!c || !changes || typeof changes !== 'object') return { ok: false, error: 'This campaign cannot be changed here.' };
  const own = new Set<SettingKey | undefined>([c.pauseKey, c.limit?.key, c.sendersKey, ...c.messages.flatMap((m) => m.keys)]);
  if (Object.keys(changes).some((k) => !own.has(k as SettingKey))) return { ok: false, error: 'This campaign cannot be changed here.' };
  const r = await saveSettings(changes);
  await q('insert into audit_log (actor, action, target, detail) values ($1,$2,$3,$4)', [actor, r.ok ? 'change_live_campaign' : 'change_live_campaign_failed', c.slug, JSON.stringify(r.ok ? changes : { keys: Object.keys(changes), error: r.error })]);
  if (r.ok) {
    revalidatePath('/whatsapp/campaigns');
    revalidatePath(`/whatsapp/campaigns/${c.slug}`);
  }
  return r;
}
