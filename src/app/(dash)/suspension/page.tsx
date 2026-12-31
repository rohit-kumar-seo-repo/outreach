import Link from 'next/link';
import { ArrowRight, ChevronDown, Clock, FileSpreadsheet, PhoneCall, Reply, Search, StickyNote } from 'lucide-react';
import { NextStepRow } from '@/components/crm/LeadList';
import { Avatar, ContactButtons, ReminderBadge } from '@/components/crm/LeadBits';
import { LogCallPanel, NoteComposer, StageMenu } from '@/components/crm/LeadControls';
import { RemoveButton } from '@/components/crm/Remove';
import { Reveal } from '@/components/motion';
import { Checked, LeadMoves, SuspensionSwitch } from '@/components/suspension/Controls';
import { PostLink, ProblemChips, Research } from '@/components/suspension/Parts';
import { Fold, PageHeader } from '@/components/ui';
import { CALL_FILTERS, isCallFilter, matches, type CallFilter, type Filter } from '@/lib/suspension/filter';
import { suspensionList, type SuspensionLead } from '@/lib/suspension/list';
import type { Group } from '@/lib/suspension/plan';
import { relativeTime } from '@/lib/time';

export const metadata = { title: 'Suspension leads' };

function LeadItem({ x }: { x: SuspensionLead }) {
  const { lead, plan, problem, want } = x;
  const name = lead.name || lead.links.phoneLabel || `Lead #${lead.id}`;
  const first = x.messages[0];
  const said = lead.replyText ? <>&ldquo;{lead.replyText}&rdquo;</> : lead.attention ? want : null;
  return (
    <li className={`card relative transition-shadow hover:shadow-[var(--shadow-pop)] ${lead.lane ? `ring-grad lane-${lead.lane}` : ''}`}>
      <Link href={`/leads/${lead.id}`} className="absolute inset-0 z-0 rounded-[inherit]" aria-label={`Open ${name}`} />
      <div className="pointer-events-none relative z-10 p-3.5 sm:p-4">
        <div className="flex gap-3">
          <Avatar name={name} stage={lead.stage} />
          <div className="min-w-0 flex-1">
            <div className="flex items-start gap-2">
              <span className="min-w-0 flex-1 text-[15px] font-semibold leading-snug text-ink [overflow-wrap:anywhere]">{name}</span>
              <RemoveButton who={{ leadIds: [lead.id] }} name={name} className="-my-1.5 -mr-1.5" />
            </div>
            <p className="text-[12.5px] text-ink-3">{[lead.city, x.country, lead.links.phoneLabel].filter(Boolean).join(' · ')}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <StageMenu leadId={lead.id} stage={lead.stage} name={name} />
              <span className="inline-flex items-center gap-1 text-[12.5px] text-ink-3">
                <PhoneCall size={12} aria-hidden /> {lead.lastCallLabel ?? 'Not called yet'}
              </span>
              <ReminderBadge label={lead.reminderLabel} tone={lead.reminderTone} />
            </div>
          </div>
        </div>
        <div className="mt-2.5">
          <ProblemChips problem={problem}>
            <PostLink href={problem.post} className="pointer-events-auto -my-2 px-1" />
          </ProblemChips>
          {problem.more && <p className="mt-1.5 text-[13px] leading-snug text-ink-2">{problem.more}</p>}
        </div>
        <Research text={problem.research} className="mt-1.5" />
        {problem.contact && <p className="mt-1.5 text-[12.5px] text-ink-3">{problem.contact}</p>}
        <p className="mt-2.5 flex gap-2 text-[13.5px] leading-snug text-ink">
          <Clock size={15} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
          <span>{plan.line}</span>
        </p>
        {said && (
          <p className="mt-2 flex gap-2 text-[13.5px] leading-snug text-ink">
            <Reply size={15} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
            <span className="line-clamp-3">{said}</span>
          </p>
        )}
        {x.note && (
          <p className="mt-2 flex gap-2 text-[13.5px] leading-snug text-ink">
            <StickyNote size={15} className="mt-0.5 shrink-0 text-amber-600" aria-hidden />
            <span className="[overflow-wrap:anywhere]">
              {x.note.body} <span className="text-ink-3">· {relativeTime(x.note.at)}</span>
            </span>
          </p>
        )}
        {lead.attention && (
          <div className="mt-2.5">
            <NextStepRow lead={lead} />
          </div>
        )}
        {plan.status === 'Draft' && first.text && <p className="mt-2.5 whitespace-pre-wrap rounded-xl rounded-tr-sm bg-[#d9fdd3] px-3 py-2 text-[13.5px] leading-snug text-[#111b21] [overflow-wrap:anywhere]">{first.text}</p>}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-dashed border-line pt-3">
          <div className="pointer-events-auto min-w-0">
            <LeadMoves leadId={lead.id} name={name} canApprove={plan.canApprove && plan.status === 'Draft'} canHold={plan.canHold} canTake={false} />
          </div>
          <div className="pointer-events-auto ml-auto">
            <ContactButtons links={lead.links} name={name} waHref={lead.replyChannel === 'whatsapp' ? lead.replyHref : null} emailHref={lead.replyChannel === 'email' ? lead.replyHref : null} />
          </div>
        </div>
        <details className="group pointer-events-auto mt-3 border-t border-line pt-1">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between text-[13.5px] font-medium text-brand [&::-webkit-details-marker]:hidden">
            Log a call or add a remark
            <ChevronDown size={17} className="text-ink-3 transition-transform duration-200 group-open:rotate-180" aria-hidden />
          </summary>
          <div className="space-y-4 pb-1 pt-1">
            <LogCallPanel leadId={lead.id} stage={lead.stage} autoOpenOnCall={false} />
            <NoteComposer leadId={lead.id} />
          </div>
        </details>
      </div>
    </li>
  );
}

const GROUPS: { id: Group; title: string; hint: string }[] = [
  { id: 'you', title: 'Needs you', hint: 'Answer, call or approve' },
  { id: 'next', title: 'Going out next', hint: 'Sent for you on the planned day' },
  { id: 'waiting', title: 'Waiting for their answer', hint: 'You get an alert when they write back' },
];
const FOLDED: { id: Group; title: string; hint: string }[] = [
  { id: 'yours', title: 'With you', hint: 'You are talking to them, nothing goes out by itself' },
  { id: 'done', title: 'Closed', hint: 'Said no, removed or closed by you' },
];

function List({ leads }: { leads: SuspensionLead[] }) {
  return (
    <ul className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
      {leads.map((x) => (
        <LeadItem key={x.lead.id} x={x} />
      ))}
    </ul>
  );
}

const hrefOf = (f: Filter) => {
  const p = new URLSearchParams();
  if (f.country) p.set('country', f.country);
  if (f.call) p.set('call', f.call);
  if (f.term) p.set('q', f.term);
  return `/suspension${p.size ? `?${p}` : ''}`;
};

function Chip({ href, on, label, n }: { href: string; on: boolean; label: string; n: number }) {
  return (
    <Link href={href} scroll={false} aria-current={on ? 'true' : undefined} className={`chip ${on ? '!bg-ink !text-white' : ''}`}>
      {label} <span className="tabular opacity-70">{n}</span>
    </Link>
  );
}

/** Country, call and search. Each count respects the other filters, so a number is what you get after the tap. */
function Filters({ leads, f }: { leads: SuspensionLead[]; f: Filter }) {
  const n = (over: Partial<Filter>) => leads.filter((x) => matches(x, { ...f, ...over })).length;
  // India first: those are the ones that can be called now.
  const countries = [...new Set(leads.map((x) => x.country))].sort((a, b) => Number(b === 'India') - Number(a === 'India') || a.localeCompare(b));
  return (
    <div className="card mt-4 space-y-3 p-4">
      <form action="/suspension" className="relative" role="search">
        {f.country && <input type="hidden" name="country" value={f.country} />}
        {f.call && <input type="hidden" name="call" value={f.call} />}
        <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden />
        <input key={f.term} name="q" type="search" enterKeyHint="search" defaultValue={f.term} aria-label="Search suspension leads" placeholder="Name, number, city or problem" className="field h-11 w-full rounded-xl pl-10" />
      </form>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Country">
        <Chip href={hrefOf({ ...f, country: null })} on={!f.country} label="All countries" n={n({ country: null })} />
        {countries.map((c) => (
          <Chip key={c} href={hrefOf({ ...f, country: c })} on={f.country === c} label={c} n={n({ country: c })} />
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Calls">
        <Chip href={hrefOf({ ...f, call: null })} on={!f.call} label="Any call status" n={n({ call: null })} />
        {(Object.keys(CALL_FILTERS) as CallFilter[]).map((c) => (
          <Chip key={c} href={hrefOf({ ...f, call: c })} on={f.call === c} label={CALL_FILTERS[c]} n={n({ call: c })} />
        ))}
      </div>
    </div>
  );
}

export default async function SuspensionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ leads, state }, sp] = await Promise.all([suspensionList(), searchParams]);
  const text = (k: string) => (typeof sp[k] === 'string' ? sp[k].trim() : '');
  const f: Filter = { country: text('country') || null, call: isCallFilter(sp.call) ? sp.call : null, term: text('q').slice(0, 80) };
  const filtered = !!(f.country || f.call || f.term);
  const found = filtered ? leads.filter((x) => matches(x, f)) : [];
  const of = (g: Group) => leads.filter((x) => x.plan.group === g);
  return (
    <>
      <PageHeader title="Suspension leads" subtitle="Businesses that asked for help with a suspended Google account." />
      {state && (
        <div className="card p-4">
          <SuspensionSwitch on={state.on} />
          <div className="mt-2 border-t border-line pt-2">
            <Checked at={state.at.toISOString()} text={`List checked ${relativeTime(state.at)}`} />
          </div>
        </div>
      )}
      {leads.length === 0 ? (
        <div className="card mt-4 flex flex-col items-center px-6 py-10 text-center">
          <FileSpreadsheet size={24} className="text-ink-3" aria-hidden />
          <h2 className="mt-3 text-[16px] font-semibold text-ink">{state ? 'No leads in the list yet' : 'The list has not been read yet'}</h2>
          <p className="mt-1 max-w-sm text-[13.5px] text-ink-2">New rows in the &ldquo;Suspension Leads&rdquo; tab show up here by themselves.</p>
          {!state && (
            <div className="mt-3">
              <Checked at={null} text="Read it now" />
            </div>
          )}
        </div>
      ) : filtered ? (
        <>
          <Filters leads={leads} f={f} />
          <div className="mb-3 mt-6 flex items-center justify-between gap-3">
            <h2 className="text-[16px] font-semibold tracking-tight text-ink">
              {found.length} {found.length === 1 ? 'lead' : 'leads'}
            </h2>
            <Link href="/suspension" className="inline-flex min-h-10 items-center text-[13px] font-medium text-brand hover:underline">
              Clear filters
            </Link>
          </div>
          {found.length ? <List leads={found} /> : <p className="card p-4 text-[13.5px] text-ink-2">No lead matches these filters.</p>}
        </>
      ) : (
        <>
          <Filters leads={leads} f={f} />
          {GROUPS.map((g, i) => {
            const own = of(g.id);
            return own.length ? (
              <Reveal as="section" key={g.id} className="mt-6" delay={0.03 * (i + 1)}>
                <h2 className="flex items-center gap-2 text-[16px] font-semibold tracking-tight text-ink">
                  {g.title}
                  <span className="rounded-full bg-white px-2 py-0.5 text-[12px] font-semibold text-ink-2 ring-1 ring-line tabular">{own.length}</span>
                </h2>
                <p className="mb-3 text-[12.5px] text-ink-3">{g.hint}</p>
                <List leads={own} />
              </Reveal>
            ) : null;
          })}
          {FOLDED.map((g) => {
            const own = of(g.id);
            return own.length ? (
              <Fold key={g.id} className="mt-6" title={`${g.title} (${own.length})`} hint={g.hint}>
                <List leads={own} />
              </Fold>
            ) : null;
          })}
          <Link href="/campaigns/wa-suspension-leads" className="mt-6 inline-flex min-h-10 items-center gap-1 text-[13px] font-medium text-brand hover:underline">
            How this list is doing <ArrowRight size={14} aria-hidden />
          </Link>
        </>
      )}
    </>
  );
}
