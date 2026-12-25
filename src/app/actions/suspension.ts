'use server';

// Suspension leads: approve, hold back, change a message, take one over, and the on/off switch of the automation.
// Nothing here sends a message; it changes the sheet the n8n workflows read (src/lib/suspension/changes.ts).
import { revalidatePath } from 'next/cache';
import { assertSameOrigin, requireSession } from '@/lib/auth/session';
import { one, q } from '@/lib/db';
import { env } from '@/lib/env';
import { ROW_SQL, saveChange, setSwitch, type SaveChange } from '@/lib/suspension/changes';
import { refreshSuspension } from '@/lib/suspension/list';
import { approval, hold, type Change, type Row } from '@/lib/suspension/plan';
import { switchState } from '@/lib/suspension/switch';

export type SuspensionMove = 'approve' | 'hold' | 'mine';
const EDITABLE = ['Message 1', 'Follow-up Message', 'Meet Message'] as const;
/** The page asks for a fresh copy at most this often. */
const FRESH_MS = 45_000;

async function guard(): Promise<string> {
  await assertSameOrigin();
  return (await requireSession()).email;
}

async function finish(actor: string, action: string, target: string, detail: object, r: SaveChange): Promise<SaveChange> {
  await q('insert into audit_log (actor, action, target, detail) values ($1,$2,$3,$4)', [actor, r.ok ? action : `${action}_failed`, target, JSON.stringify(r.ok ? detail : { ...detail, error: r.error })]);
  revalidatePath('/suspension');
  revalidatePath('/');
  if (target !== 'switch') revalidatePath(`/leads/${target}`);
  return r;
}

const badId = (id: unknown) => typeof id !== 'number' || !Number.isInteger(id) || id <= 0;

export async function moveSuspensionLead(leadId: number, move: SuspensionMove): Promise<SaveChange> {
  const actor = await guard();
  if (badId(leadId)) return { ok: false, error: 'Unknown lead.' };
  const lead = await one<{ row: Row }>(`select ${ROW_SQL} as row from leads l where l.id = $1`, [leadId]);
  if (!lead) return { ok: false, error: 'Unknown lead.' };
  const change: Change | null = move === 'approve' ? approval(lead.row) : move === 'hold' ? hold(lead.row) : move === 'mine' ? { Status: 'Rohit Talking' } : null;
  if (!change) return { ok: false, error: 'Unknown change.' };
  return finish(actor, `suspension_${move}`, String(leadId), { change }, await saveChange(leadId, change));
}

export async function saveSuspensionMessage(leadId: number, column: string, text: string): Promise<SaveChange> {
  const actor = await guard();
  const col = EDITABLE.find((c) => c === column);
  if (badId(leadId) || !col || typeof text !== 'string') return { ok: false, error: 'This message cannot be changed.' };
  const clean = text.replace(/\r\n/g, '\n').trim();
  return finish(actor, 'suspension_message', String(leadId), { column: col, text: clean }, await saveChange(leadId, { [col]: clean }));
}

export async function switchSuspension(on: boolean): Promise<SaveChange> {
  const actor = await guard();
  return finish(actor, on === true ? 'suspension_on' : 'suspension_off', 'switch', {}, await setSwitch(on === true));
}

/** True when the page should show itself again. */
export async function readSuspensionAgain(): Promise<boolean> {
  await guard();
  if (env.previewMode) return false;
  const at = (await switchState())?.at;
  if (at && Date.now() - at.getTime() < FRESH_MS) return false;
  try {
    return await refreshSuspension();
  } catch {
    // The regular sync reports a broken connection; this page just keeps showing its last copy.
    return false;
  }
}
