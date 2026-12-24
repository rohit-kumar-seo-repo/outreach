import Link from 'next/link';
import { Download, UserX } from 'lucide-react';
import { LeadList } from '@/components/crm/LeadList';
import { LeadFilters } from '@/components/crm/LeadFilters';
import { SelectLeads, SelectToggle } from '@/components/crm/Remove';
import { PipelineBoard } from '@/components/crm/PipelineBoard';
import { EmptyState, fmt } from '@/components/ui';
import { campaignOptions } from '@/lib/metrics/campaigns';
import { presentAll } from '@/lib/crm/present';
import { isLane, LANE_META, LANES } from '@/lib/crm/attention';
import { isChannel, listPipeline, stageCounts, type PipelineQuery, type PipelineView } from '@/lib/crm/queries';
import { removedList } from '@/lib/crm/removed';
import { OPEN_STAGES, STAGES, STAGE_META, isStage, type Stage } from '@/lib/crm/stages';
import { LEAD_STATUS } from '@/components/status';

export const metadata = { title: 'Leads' };

type SP = Record<string, string | undefined>;
const PAGE = 60;

function qs(sp: SP, patch: SP): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v) u.set(k, v);
  u.delete('focus');
  const s = u.toString();
  return s ? `/leads?${s}` : '/leads';
}

export default async function LeadsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const legacy = !!(sp.status || sp.followup || sp.outcome);
  const rawView = sp.view ?? (legacy ? 'contacts' : 'open');
  const view: PipelineView = rawView === 'focus' || rawView === 'all' || rawView === 'contacts' || rawView === 'open' || isStage(rawView) ? (rawView as PipelineView) : 'open';
  const followup = sp.followup === 'due' || sp.followup === 'today' || sp.followup === 'overdue' ? sp.followup : null;
  const page = Math.max(1, Number(sp.page ?? 1) || 1);
  const channel = isChannel(sp.channel) ? sp.channel : null;
  const lane = view === 'focus' && isLane(sp.lane) ? sp.lane : null;
  const base: Omit<PipelineQuery, 'view'> = {
    campaign: sp.campaign || null,
    channel,
    search: sp.q || null,
    due: sp.due === '1',
    starred: sp.starred === '1',
    status: sp.status || null,
    followup,
    outcome: sp.outcome || null,
  };
  const board = sp.mode === 'board' && view !== 'contacts' && view !== 'focus';
  const boardStages: Stage[] = view === 'all' || view === 'open' ? [...OPEN_STAGES, 'won'] : isStage(view) ? [view] : OPEN_STAGES;

  const [counts, campaigns, data, removed] = await Promise.all([
    stageCounts(base),
    campaignOptions(),
    board
      ? Promise.all(boardStages.map((s) => listPipeline({ ...base, view: s, limit: 40 }).then((r) => [s, r] as const)))
      : listPipeline({ ...base, view, lane, limit: PAGE, offset: (page - 1) * PAGE }),
    removedList('', 1),
  ]);
  const openTotal = OPEN_STAGES.reduce((n, s) => n + counts[s], 0);
  const tabs: { key: PipelineView; label: string; n: number; dot?: string }[] = [
    { key: 'focus', label: 'To do', n: counts.focus, dot: 'pulse' },
    { key: 'open', label: 'Open', n: openTotal },
    ...STAGES.map((s) => ({ key: s as PipelineView, label: STAGE_META[s].short, n: counts[s], dot: STAGE_META[s].dot })),
    { key: 'contacts', label: 'Everyone contacted', n: counts.contacts },
  ];
  // Only the lists with somebody in them. People who never replied are behind Filter.
  const shownTabs = tabs.filter((t) => t.key === view || t.key === 'open' || (t.key !== 'contacts' && t.n > 0));

  let list = null;
  let total = 0;
  if (!Array.isArray(data)) {
    const d = data as Awaited<ReturnType<typeof listPipeline>>;
    total = d.total;
    list = presentAll(d.rows);
  }

  return (
    <SelectLeads key={qs(sp, {})} ids={list?.map((l) => l.id) ?? []}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[24px] font-bold tracking-tight text-ink">Leads</h1>
          <p className="mt-0.5 text-[13.5px] text-ink-2">
            {view === 'focus' ? (lane ? `${LANE_META[lane].title}: ${LANE_META[lane].help}` : 'Everyone who needs you, most urgent first. Mark them done as you go.') : view === 'contacts' ? 'Everyone in your lists, also those who never replied.' : 'Everyone who answered. Tap the cross on anyone who is not a lead.'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-1">
          <a className="btn hidden sm:inline-flex" href={`/api/export/leads${qs(sp, {}).replace('/leads', '')}`}>
            <Download size={15} aria-hidden /> Export
          </a>
          {!!list?.length && <SelectToggle />}
        </div>
      </div>

      <div className="pb-3">
        <LeadFilters campaigns={campaigns.map((c) => ({ value: c.slug, label: c.name }))} showModeToggle={view !== 'contacts' && view !== 'focus'} everyone={view === 'contacts'} />
      </div>

      <nav className="no-scrollbar -mx-4 mb-4 flex gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0" aria-label="Stages">
        {shownTabs.map((t) => (
          <Link key={t.key} href={qs(sp, { view: t.key === 'open' ? undefined : t.key, lane: undefined, page: undefined, status: undefined, followup: undefined, outcome: undefined })} aria-current={view === t.key ? 'page' : undefined} className="chip">
            {t.dot === 'pulse' ? (
              <span className="lane-now pulse-dot !h-2 !w-2" aria-hidden />
            ) : (
              t.dot && <span className={`h-2 w-2 rounded-full ${t.dot}`} aria-hidden />
            )}
            {t.label}
            <span className={`tabular ${view === t.key ? 'text-white/70' : 'text-ink-3'}`}>{fmt(t.n)}</span>
          </Link>
        ))}
      </nav>

      {view === 'focus' && (
        <nav className="-mt-1 mb-4 flex flex-wrap gap-1.5" aria-label="How soon">
          {([null, ...LANES] as const).map((k) => (
            <Link key={k ?? 'all'} href={qs(sp, { lane: k ?? undefined, page: undefined })} aria-current={lane === k ? 'page' : undefined} className="chip">
              {k && <span className={`lane-${k} h-2 w-2 rounded-full bg-gradient-to-br from-[var(--a1)] to-[var(--a2)]`} aria-hidden />}
              {k ? LANE_META[k].title : 'All three'}
            </Link>
          ))}
        </nav>
      )}

      {legacy && (
        <p className="mb-3 text-[12.5px] text-ink-3">
          Showing {sp.status ? `status “${LEAD_STATUS[sp.status]?.label ?? sp.status}”` : ''}
          {sp.followup ? ` sequence follow-ups ${sp.followup}` : ''}
          {sp.outcome ? ` outcome ${sp.outcome}` : ''}.{' '}
          <Link href="/leads" className="link">
            Clear
          </Link>
        </p>
      )}

      {board ? (
        <PipelineBoard
          stages={boardStages}
          columns={Object.fromEntries((data as (readonly [Stage, Awaited<ReturnType<typeof listPipeline>>])[]).map(([s, r]) => [s, presentAll(r.rows)]))}
          totals={Object.fromEntries((data as (readonly [Stage, Awaited<ReturnType<typeof listPipeline>>])[]).map(([s, r]) => [s, r.total]))}
        />
      ) : list && list.length > 0 ? (
        <>
          <LeadList leads={list} actions={view === 'focus'} statusMenu={view !== 'focus' && view !== 'contacts'} />
          {total > PAGE && (
            <div className="mt-5 flex items-center justify-between text-[13px] text-ink-2">
              {page > 1 ? (
                <Link className="btn" href={qs(sp, { page: String(page - 1) })}>
                  ← Previous
                </Link>
              ) : (
                <span />
              )}
              <span className="tabular">
                {fmt((page - 1) * PAGE + 1)}–{fmt(Math.min(page * PAGE, total))} of {fmt(total)}
              </span>
              {page * PAGE < total ? (
                <Link className="btn" href={qs(sp, { page: String(page + 1) })}>
                  Next →
                </Link>
              ) : (
                <span />
              )}
            </div>
          )}
        </>
      ) : (
        <div className="card">
          <EmptyState title={sp.q ? `Nothing matches “${sp.q}”` : view === 'focus' ? 'Nothing needs you right now' : view === 'new' ? 'No new replies' : 'No leads here yet'}>
            {view === 'focus' && !sp.q
              ? 'Nobody in this list right now. The Open tab has your whole pipeline.'
              : sp.q
              ? view === 'contacts' ? 'Try a shorter name or part of the phone number.' : <Link href={qs(sp, { view: 'contacts', page: undefined })} className="link font-medium">Search everyone, also those who never replied</Link>
              : view === 'contacts'
                ? 'Leads appear once the spreadsheets sync through the n8n Data Bridge.'
                : 'Leads land in the pipeline when they reply, or when you log a call or set a stage on them.'}
          </EmptyState>
        </div>
      )}
      {removed.total > 0 && (
        <p className="mt-6 text-center">
          <Link href="/leads/removed" className="inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-[13px] font-medium text-ink-3 hover:bg-white hover:text-ink">
            <UserX size={15} aria-hidden /> Removed ({fmt(removed.total)})
          </Link>
        </p>
      )}
    </SelectLeads>
  );
}
