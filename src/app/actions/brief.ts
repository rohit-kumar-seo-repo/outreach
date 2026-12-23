'use server';

// Ready replies: "Write another", and the settings page. Nothing here sends a message to anybody.
import { revalidatePath } from 'next/cache';
import { assertSameOrigin, requireSession } from '@/lib/auth/session';
import { q } from '@/lib/db';
import { factsOf } from '@/lib/brief/ready';
import { anotherRuleReply } from '@/lib/brief/rules';
import { ABOUT_MAX, briefSettings, saveBriefSettings, type BriefSettings } from '@/lib/brief/settings';
import { writeAnother } from '@/lib/brief/write';
import { cardsByIds } from '@/lib/crm/queries';

async function guard(): Promise<string> {
  await assertSameOrigin();
  return (await requireSession()).email;
}

/** A different reply for this lead. `seen`: the texts already shown, newest last. */
export async function anotherReply(leadId: number, seen: string[]): Promise<{ ok: true; text: string; by: 'ai' | 'rules' } | { ok: false; error: string }> {
  await guard();
  const [card] = Number.isInteger(leadId) ? await cardsByIds([leadId]) : [];
  if (!card) return { ok: false, error: 'This lead is no longer here.' };
  const had = (Array.isArray(seen) ? seen : []).slice(-4).map((s) => String(s).slice(0, 2000));
  const text = await writeAnother(card.id, had.at(-1) ?? '');
  if (text) return { ok: true, text, by: 'ai' };
  return { ok: true, text: anotherRuleReply(factsOf(card, (await briefSettings()).me), had), by: 'rules' };
}

export async function updateBriefSettings(patch: { on?: boolean; me?: string; about?: string | null }): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await guard();
  const next: Partial<BriefSettings> = {};
  if (typeof patch.on === 'boolean') next.on = patch.on;
  if (typeof patch.me === 'string') {
    next.me = patch.me.replace(/\s+/g, ' ').trim();
    if (!next.me || next.me.length > 80) return { ok: false, error: 'Write the name you want under your emails.' };
  }
  if (patch.about === null) next.about = null;
  else if (typeof patch.about === 'string') {
    next.about = patch.about.replace(/\r\n?/g, '\n').trim();
    if (next.about.length < 20) return { ok: false, error: 'Write at least one sentence about what you do.' };
    if (next.about.length > ABOUT_MAX) return { ok: false, error: `That is too long. Keep it under ${ABOUT_MAX.toLocaleString('en')} characters.` };
  }
  if (Object.keys(next).length === 0) return { ok: false, error: 'Nothing to change.' };
  const saved = await saveBriefSettings(next);
  // Replies written with the old text would still say the old things: they are written again (the most urgent first).
  if ('about' in next || 'me' in next) await q('update lead_briefs set reply = null, written_at = null, tries = 0, updated_at = now()');
  await q('insert into audit_log (actor, action, target, detail) values ($1,$2,$3,$4)', [actor, 'update_ready_replies', 'settings', JSON.stringify({ on: saved.on, changed: Object.keys(next) })]);
  revalidatePath('/replies');
  revalidatePath('/');
  return { ok: true };
}
