// Writes to the "Suspension Leads" tab. The app never touches the sheet itself: a small n8n workflow does, which checks
// every change against the row as it is at that moment (the same rules as refuse() in plan.ts) and cannot send anything.
//
// Two ways in:
//   saveChange()  you press a button (approve, hold, a new text, on/off): done when n8n says so, or you see why not;
//   tellSheet()   you took a lead over by answering, calling, closing or removing it: kept in sheet_updates and repeated
//                 until n8n has it, so the automation stops writing to somebody you are already talking to.
import { one, q } from '../db';
import { env } from '../env';
import { recordIntegrationError, redact, resolveIntegrationErrors } from '../errors';
import { registry } from '../registry';
import { fetchJson, HttpError } from '../sync/http';
import { cleanRaw } from '../sync/sheet-mapping';
import { bridgeConfigured } from '../sync/sheets-sync';
import { cell, refuse, statusOf, SUSPENSION_SOURCE, SWITCH_ROW, type Change, type Row, type SheetStatus } from './plan';
import { saveSwitch } from './switch';

/** SQL: the row of lead `l` with the changes that are still on their way to the sheet. */
export const ROW_SQL = `(l.raw || coalesce((select u.change from sheet_updates u where u.lead_id = l.id and u.done_at is null order by u.id desc limit 1), '{}'::jsonb))`;
const IS_SUSPENSION = `l.source_id = (select id from sources where key = '${SUSPENSION_SOURCE}')`;

const ERROR_KEY = 'suspension:save';
/** After this many tries you are told; it keeps trying. */
const TELL_AFTER = 5;
const GIVE_UP_HOURS = 48;

/** The webhook lives next to the Data Bridge: same server, same key, its own path. */
export function suspensionUrl(bridgeUrl: string): string {
  return bridgeUrl.replace(/[^/]+\/?$/, 'outreach-dashboard-suspension');
}

type Sent = { ok: true; row: Row } | { ok: false; refused: boolean; error: string };

async function send(id: string, change: Record<string, string>): Promise<Sent> {
  if (!bridgeConfigured()) return { ok: false, refused: false, error: 'The app is not connected to n8n.' };
  try {
    const res = await fetchJson<{ ok?: boolean; row?: Row; error?: string }>(suspensionUrl(env.bridgeUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Outreach-Bridge-Key': env.bridgeKey },
      body: JSON.stringify({ id, set: change }),
      timeoutMs: 25_000,
      retries: 0,
    });
    if (res.ok === true && res.row) return { ok: true, row: res.row };
    return { ok: false, refused: typeof res.error === 'string', error: res.error ?? 'n8n did not confirm the change.' };
  } catch (err) {
    if (err instanceof HttpError && err.status === 400) return { ok: false, refused: true, error: 'The sheet does not allow this any more. Reload the page to see where this lead is now.' };
    return { ok: false, refused: false, error: redact((err as Error).message).slice(0, 160) };
  }
}

/** The app's copy of the row follows the sheet at once instead of at the next sync. */
async function keep(leadId: number, row: Row): Promise<void> {
  const src = registry().sources.find((s) => s.key === SUSPENSION_SOURCE)!;
  const state = src.statusRules.find((r) => new RegExp(r.match, 'i').test(cell(row, 'Status')))?.state;
  await q(
    `update leads set raw = $2, sheet_status = $3, sheet_state = coalesce($4, sheet_state), scheduled_date = case when $5 ~ '^\\d{4}-\\d{2}-\\d{2}$' then $5::date else scheduled_date end, updated_at = now() where id = $1`,
    [leadId, JSON.stringify(cleanRaw(src, row)), cell(row, 'Status') || null, state ?? null, cell(row, 'Send From')],
  );
}

export type SaveChange = { ok: true } | { ok: false; error: string };

export async function saveChange(leadId: number, change: Change): Promise<SaveChange> {
  const lead = await one<{ key: string; row: Row }>(`select l.source_row_key as key, ${ROW_SQL} as row from leads l where l.id = $1 and ${IS_SUSPENSION} and l.removed_at is null`, [leadId]);
  if (!lead) return { ok: false, error: 'This lead is not in the suspension list.' };
  const no = refuse(lead.row, change);
  if (no) return { ok: false, error: no };
  if (env.previewMode) {
    await keep(leadId, { ...lead.row, ...change });
    return { ok: true };
  }
  const r = await send(rowId(lead.row, lead.key), change as Record<string, string>);
  if (!r.ok) return { ok: false, error: r.refused ? r.error : `Not saved: ${r.error} Please try again.` };
  await keep(leadId, r.row);
  await q(`update sheet_updates set done_at = now(), result = 'replaced' where lead_id = $1 and done_at is null`, [leadId]);
  return { ok: true };
}

/** The Lead ID as written in the sheet (the row key in the app is a cleaned form of it). */
const rowId = (row: Row, key: string) => cell(row, 'Lead ID') || key;

export async function setSwitch(on: boolean): Promise<SaveChange> {
  if (!env.previewMode) {
    const r = await send(SWITCH_ROW, { Status: on ? 'ON' : 'PAUSE' });
    if (!r.ok) return { ok: false, error: `Not saved: ${r.error} Please try again.` };
  }
  await saveSwitch(on);
  return { ok: true };
}

// ---------------------------------------------------------------------------------------------
// You took over

export type Took = 'talking' | 'closed' | 'wrong_number' | 'done';

function target(took: Took, status: SheetStatus): SheetStatus | null {
  if (took === 'closed') return status === 'Closed' ? null : 'Closed';
  if (took === 'talking') return status === 'Rohit Talking' ? null : 'Rohit Talking';
  if (took === 'wrong_number') return ['Draft', 'Approved', 'Asked', 'Followed Up'].includes(status) ? 'No WhatsApp' : null;
  // "Done" on somebody who wrote back means you dealt with it; on anybody else the plan goes on.
  return ['Meet Due', 'Meet Asked', 'Needs Rohit'].includes(status) ? 'Rohit Talking' : null;
}

async function queue(leadId: number, key: string, row: Row, change: Change, reason: 'you' | 'removed' | 'back', by: string): Promise<void> {
  await q(`update sheet_updates set done_at = now(), result = 'replaced' where lead_id = $1 and done_at is null`, [leadId]);
  await q(`insert into sheet_updates (lead_id, row_key, change, before, reason, created_by) values ($1, $2, $3, $4, $5, $6)`, [
    leadId,
    rowId(row, key),
    JSON.stringify(change),
    JSON.stringify(Object.fromEntries(Object.keys(change).map((k) => [k, cell(row, k)]))),
    reason,
    by,
  ]);
}

/** Leads that are not in this list are left alone, so it can be called for any lead. Returns how many rows change. */
export async function tellSheet(leadIds: number[], took: Took, by: string): Promise<number> {
  if (leadIds.length === 0) return 0;
  const rows = await q<{ id: number; key: string; row: Row }>(`select l.id, l.source_row_key as key, ${ROW_SQL} as row from leads l where l.id = any($1::bigint[]) and ${IS_SUSPENSION}`, [leadIds]);
  let n = 0;
  for (const r of rows) {
    const to = target(took, statusOf(r.row));
    if (!to) continue;
    await queue(r.id, r.key, r.row, { Status: to }, 'you', by);
    n++;
  }
  return n;
}

/**
 * "Remove" and "Bring back" (also when the person was removed on another list, or opted out): a removed lead is closed in
 * the sheet, one you brought back returns to where it was.
 */
export async function followRemoved(): Promise<number> {
  const gone = await q<{ id: number; key: string; row: Row; by: string | null }>(
    `select l.id, l.source_row_key as key, ${ROW_SQL} as row, l.removed_by as by from leads l
      where ${IS_SUSPENSION} and l.present_in_source and (l.removed_at is not null or l.suppressed) and ${ROW_SQL}->>'Status' is distinct from 'Closed'
        and not exists (select 1 from sheet_updates u where u.lead_id = l.id and u.reason = 'removed' and u.result <> 'saved' and u.result <> 'replaced' and u.created_at > now() - interval '6 hours')`,
  );
  for (const r of gone) await queue(r.id, r.key, r.row, { Status: 'Closed' }, 'removed', r.by ?? 'app');
  const back = await q<{ id: number; key: string; row: Row; before: string | null }>(
    `select l.id, l.source_row_key as key, ${ROW_SQL} as row, u.before->>'Status' as before from leads l
       join lateral (select * from sheet_updates u where u.lead_id = l.id order by u.id desc limit 1) u on u.reason = 'removed'
      where ${IS_SUSPENSION} and l.present_in_source and l.removed_at is null and not l.suppressed and ${ROW_SQL}->>'Status' = 'Closed'`,
  );
  for (const r of back) {
    // "Said yes, asking in a few minutes" is over by now: it is your turn.
    const to = r.before === 'Meet Due' ? 'Needs Rohit' : r.before;
    if (to && !refuse(r.row, { Status: to })) await queue(r.id, r.key, r.row, { Status: to }, 'back', 'app');
    else await q(`insert into sheet_updates (lead_id, row_key, change, reason, created_by, done_at, result) values ($1, $2, '{}', 'back', 'app', now(), 'stays closed')`, [r.id, rowId(r.row, r.key)]);
  }
  return gone.length + back.length;
}

/** Sends what is waiting, oldest first. */
export async function deliverUpdates(): Promise<{ saved: number; open: number }> {
  const due = await q<{ id: number; lead_id: number; row_key: string; change: Record<string, string>; tries: number; old: boolean }>(
    `select id, lead_id, row_key, change, tries, created_at < now() - interval '${GIVE_UP_HOURS} hours' as old
       from sheet_updates where done_at is null and next_try_at <= now() order by id limit 20`,
  );
  let saved = 0;
  for (const u of due) {
    // Taken for this round, so the app and the background worker never send the same one twice.
    const mine = await one<{ id: number }>(
      `update sheet_updates set tries = tries + 1, next_try_at = now() + least(tries + 1, 10) * interval '1 minute' where id = $1 and done_at is null and next_try_at <= now() returning id`,
      [u.id],
    );
    if (!mine) continue;
    const r: Sent = env.previewMode
      ? { ok: true, row: { ...(await one<{ raw: Row }>('select raw from leads where id = $1', [u.lead_id]))!.raw, ...u.change } }
      : await send(u.row_key, u.change);
    if (r.ok) {
      await keep(u.lead_id, r.row);
      await q(`update sheet_updates set done_at = now(), result = 'saved' where id = $1`, [u.id]);
      saved++;
    } else if (r.refused || u.old) {
      await q(`update sheet_updates set done_at = now(), result = $2 where id = $1`, [u.id, `${r.refused ? 'refused' : 'gave up'}: ${r.error}`.slice(0, 300)]);
    } else if (u.tries + 1 >= TELL_AFTER) {
      await recordIntegrationError(
        ERROR_KEY,
        `The suspension list could not be told that you took a lead over (${r.error}). An automatic WhatsApp message or email may still go out to them. The app keeps trying; to be safe, set the Status to "Rohit Talking" in the sheet.`,
        { rowKey: u.row_key },
      );
    }
  }
  const open = (await one<{ n: number }>('select count(*)::int as n from sheet_updates where done_at is null'))?.n ?? 0;
  if (open === 0) await resolveIntegrationErrors(ERROR_KEY);
  return { saved, open };
}

/** Not on WhatsApp, or the message did not arrive: a call is the way in, so the lead shows up on Today, once. */
export async function remindToCall(): Promise<number> {
  const rows = await q<{ id: number }>(
    `update leads l set manual_followup_at = now()
      where ${IS_SUSPENSION} and l.present_in_source and l.sheet_status in ('No WhatsApp', 'Failed') and l.removed_at is null and not l.suppressed and l.phone_norm is not null
        and l.manual_followup_at is null and l.stage is null and l.last_reply_at is null and l.last_call_at is null
        and not exists (select 1 from lead_activities a where a.lead_id = l.id and a.kind = 'reminder' and a.created_by = 'automatic')
      returning l.id`,
  );
  for (const r of rows) await q(`insert into lead_activities (lead_id, kind, outcome, body, created_by) values ($1, 'reminder', 'set', $2, 'automatic')`, [r.id, new Date().toISOString()]);
  return rows.length;
}

/** Everything that keeps the sheet and the app in step (background worker, every half minute; cheap when nothing changed). */
export async function keepInStep(): Promise<string | null> {
  const removed = await followRemoved();
  const calls = await remindToCall();
  const { saved, open } = await deliverUpdates();
  return removed || calls || saved ? `${saved} saved in the sheet, ${open} waiting, ${calls} to call` : null;
}
