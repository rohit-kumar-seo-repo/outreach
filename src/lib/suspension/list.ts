// The suspension leads as the app shows them: the lead card, what is wrong with their Google Ads account, and what
// goes out next. Read from the app's own copy of the sheet, with your changes that are still on their way to it.
import { wantLine } from '../brief/ready';
import { briefSettings } from '../brief/settings';
import { present, type LeadCardView } from '../crm/present';
import { listPipeline } from '../crm/queries';
import { q } from '../db';
import { registry } from '../registry';
import { bridgeConfigured, syncOneSource } from '../sync/sheets-sync';
import { ROW_SQL } from './changes';
import { countryOf } from './filter';
import { afterCall, cell, plannedMessages, planOf, SUSPENSION_CAMPAIGN, SUSPENSION_SOURCE, type Group, type Plan, type PlannedMessage, type Row } from './plan';
import { problemOf, type Problem } from './problem';
import { switchState, type SwitchState } from './switch';

const MAX_SHOWN = 300;

export interface SuspensionLead {
  lead: LeadCardView;
  want: string | null;
  /** From the dialing code of their number. */
  country: string;
  /** The last thing you wrote down about them (a note or a call). */
  note: { body: string; at: Date } | null;
  problem: Problem;
  plan: Plan;
  messages: PlannedMessage[];
}

const GONE: Plan = { status: 'Closed', group: 'done', line: 'No longer in the sheet. Nothing goes out.', canApprove: false, canHold: false, automatic: false };

function planFor(row: Row, listed: boolean, on: boolean, waitsForYou: boolean, called: boolean, now: Date): Plan {
  if (!listed) return GONE;
  const plan = called ? afterCall(planOf(row, on, now)) : planOf(row, on, now);
  return waitsForYou ? { ...plan, group: 'you' } : plan;
}

const ORDER: Record<Group, number> = { you: 0, next: 1, waiting: 2, yours: 3, done: 4 };

export async function suspensionList(now = new Date()): Promise<{ leads: SuspensionLead[]; state: SwitchState | null }> {
  const [{ rows: cards }, state, { me }] = await Promise.all([listPipeline({ view: 'contacts', campaign: SUSPENSION_CAMPAIGN, limit: MAX_SHOWN }), switchState(), briefSettings()]);
  const rows = new Map((await q<{ id: number; row: Row; listed: boolean }>(`select l.id, ${ROW_SQL} as row, l.present_in_source as listed from leads l where l.id = any($1::bigint[])`, [cards.map((c) => c.id)])).map((r) => [Number(r.id), r]));
  const notes = new Map(
    (
      await q<{ id: number; body: string; at: Date }>(
        `select distinct on (lead_id) lead_id as id, body, occurred_at as at from lead_activities where lead_id = any($1::bigint[]) and kind in ('note', 'call') and body is not null order by lead_id, occurred_at desc`,
        [cards.map((c) => c.id)],
      )
    ).map((n) => [Number(n.id), { body: n.body, at: n.at }]),
  );
  const leads = cards.map((c) => {
    const r = rows.get(Number(c.id));
    const row = r?.row ?? {};
    const lead = present(c, now);
    return {
      lead,
      country: countryOf(lead.links.intlDigits),
      note: notes.get(Number(c.id)) ?? null,
      want: wantLine(c, me),
      problem: problemOf(row),
      plan: planFor(row, r?.listed ?? false, state?.on ?? false, !!c.attention, !!c.lastCallAt, now),
      messages: plannedMessages(row, now),
      from: cell(row, 'Send From'),
    };
  });
  leads.sort((a, b) => ORDER[a.plan.group] - ORDER[b.plan.group] || Number(!!b.lead.attention) - Number(!!a.lead.attention) || a.from.localeCompare(b.from) || a.lead.id - b.lead.id);
  return { leads: leads.map(({ from: _from, ...x }) => x), state };
}

export interface LeadPlan {
  problem: Problem;
  plan: Plan;
  messages: PlannedMessage[];
  on: boolean;
}

/** For the lead page. Null when the lead is not in this list. */
export async function leadPlan(leadId: number, now = new Date()): Promise<LeadPlan | null> {
  const [rows, state] = await Promise.all([
    q<{ row: Row; listed: boolean; called: boolean }>(`select ${ROW_SQL} as row, l.present_in_source as listed, l.last_call_at is not null as called from leads l join sources s on s.id = l.source_id where l.id = $1 and s.key = $2`, [leadId, SUSPENSION_SOURCE]),
    switchState(),
  ]);
  const r = rows[0];
  if (!r) return null;
  const on = state?.on ?? false;
  return { problem: problemOf(r.row), plan: planFor(r.row, r.listed, on, false, r.called, now), messages: plannedMessages(r.row, now), on };
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One line for Today, e.g. "2 go out tomorrow, 9 AM to 6 PM. 1 needs you." Null when the list is empty. */
export async function suspensionSummary(now = new Date()): Promise<{ total: number; line: string } | null> {
  const [rows, state] = await Promise.all([
    q<{ row: Row; called: boolean }>(
      `select ${ROW_SQL} as row, l.last_call_at is not null as called from leads l join sources s on s.id = l.source_id where s.key = $1 and l.present_in_source and l.removed_at is null and not l.suppressed limit ${MAX_SHOWN}`,
      [SUSPENSION_SOURCE],
    ),
    switchState(),
  ]);
  if (rows.length === 0) return null;
  return { total: rows.length, line: summaryLine(rows, state?.on ?? false, now) };
}

export function summaryLine(rows: { row: Row; called?: boolean }[], on: boolean, now: Date): string {
  const plans = rows.map((r) => ({ plan: planFor(r.row, true, on, false, !!r.called, now), first: plannedMessages(r.row, now)[0], from: cell(r.row, 'Send From') }));
  const of = (g: Group) => plans.filter((p) => p.plan.group === g);
  const next = of('next').sort((a, b) => a.from.localeCompare(b.from));
  const soonest = next.filter((p) => p.first.when === next[0].first.when);
  const approve = plans.filter((p) => p.plan.status === 'Draft').length;
  const parts = [
    of('you').length - approve > 0 ? `${count(of('you').length - approve, 'needs', 'need')} you` : null,
    approve ? `${count(approve, 'waits', 'wait')} for your OK` : null,
    !on ? 'Sending is off' : soonest.length ? `${count(soonest.length, 'goes', 'go')} out ${soonest[0].first.when.replace(/^(Today|Tomorrow)/, (w) => w.toLowerCase())}` : null,
    of('waiting').length ? `${of('waiting').length} waiting for an answer` : null,
  ].filter(Boolean);
  return parts.length ? `${parts.slice(0, 2).join('. ')}.` : `${count(rows.length, 'lead', 'leads')}, nothing planned.`;
}

/** Reads the sheet again right now (the page asks for it when its copy is getting old). */
export async function refreshSuspension(): Promise<boolean> {
  const src = registry().sources.find((s) => s.key === SUSPENSION_SOURCE);
  if (!src || !bridgeConfigured()) return false;
  await syncOneSource(src);
  return true;
}
