'use server';

// "Remove" and "Bring back" (see src/lib/crm/removed.ts). Nothing here changes WhatsApp or a mailbox, or a sheet, except
// that a suspension lead is closed in its sheet (and opened again), because messages would still go out to it.
import { revalidatePath } from 'next/cache';
import { assertSameOrigin, requireSession } from '@/lib/auth/session';
import { bringBackEmail, bringBackLeads, forgetChat, removeLeads, removeSender } from '@/lib/crm/removed';
import { one, q } from '@/lib/db';
import { markNotLead, showAgain } from '@/lib/whatsapp/new-people';
import { removedChanged } from '@/lib/suspension/hooks';

/** Who: leads, a WhatsApp chat or an email conversation that is not a lead, or (to bring back) an email address. */
export type Who = { leadIds: number[] } | { chatId: string } | { thread: string } | { email: string };
export type RemoveResult = { ok: true; undo: Who } | { ok: false; error: string };

const GONE = 'This is not here any more. Pull down to refresh.';

async function guard(): Promise<string> {
  await assertSameOrigin();
  return (await requireSession()).email;
}

async function done(actor: string, action: string, who: Who) {
  const target = 'leadIds' in who ? `lead:${who.leadIds.slice(0, 20).join(',')}` : 'chatId' in who ? 'whatsapp chat' : 'email sender';
  await q('insert into audit_log (actor, action, target, detail) values ($1, $2, $3, $4)', [actor, action, target, JSON.stringify('leadIds' in who ? { leads: who.leadIds.length } : {})]);
  await removedChanged();
  revalidatePath('/', 'layout'); // every list, count and badge changes
}

const cleanIds = (ids: unknown) => (Array.isArray(ids) ? [...new Set(ids.filter((n): n is number => Number.isInteger(n) && n > 0))].slice(0, 500) : []);

export async function removeWho(who: Who): Promise<RemoveResult> {
  const actor = await guard();
  let undo: Who | null = null;
  if ('leadIds' in who) {
    const leadIds = cleanIds(who.leadIds);
    if ((await removeLeads(leadIds, actor)) > 0) undo = { leadIds };
  } else if ('chatId' in who && typeof who.chatId === 'string' && who.chatId) {
    await markNotLead(who.chatId, actor);
    undo = { chatId: who.chatId };
  } else if ('thread' in who && typeof who.thread === 'string') {
    const lead = await one<{ id: number }>('select lead_id as id from mail_messages where thread_key = $1 and lead_id is not null order by sent_at desc nulls last limit 1', [who.thread]);
    if (lead) {
      await removeLeads([lead.id], actor);
      undo = { leadIds: [lead.id] };
    } else {
      const email = await removeSender(who.thread, actor);
      if (email) undo = { email };
    }
  }
  if (!undo) return { ok: false, error: GONE };
  await done(actor, 'remove', undo);
  return { ok: true, undo };
}

export async function bringBack(who: Who): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await guard();
  if ('leadIds' in who) await bringBackLeads(cleanIds(who.leadIds));
  else if ('chatId' in who && typeof who.chatId === 'string') {
    await showAgain(who.chatId);
    await forgetChat(who.chatId);
  } else if ('email' in who && typeof who.email === 'string') await bringBackEmail(who.email);
  else return { ok: false, error: GONE };
  await done(actor, 'bring_back', who);
  return { ok: true };
}
