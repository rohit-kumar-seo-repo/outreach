import Link from 'next/link';
import { ArrowRight, Clock, FileSpreadsheet, Reply } from 'lucide-react';
import { NextStepRow } from '@/components/crm/LeadList';
import { Avatar, ContactButtons } from '@/components/crm/LeadBits';
import { RemoveButton } from '@/components/crm/Remove';
import { Reveal } from '@/components/motion';
import { Checked, LeadMoves, SuspensionSwitch } from '@/components/suspension/Controls';
import { PostLink, ProblemChips } from '@/components/suspension/Parts';
import { Fold, PageHeader } from '@/components/ui';
import { suspensionList, type SuspensionLead } from '@/lib/suspension/list';
import type { Group } from '@/lib/suspension/plan';
import { relativeTime } from '@/lib/time';

export const metadata = { title: 'Suspension leads' };

function LeadItem({ x }: { x: SuspensionLead }) {
  const { lead, plan, problem, want } = x;
  const name = lead.name || lead.links.phoneLabel || `Lead #${lead.id}`;
  const first = x.messages[0];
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
            {lead.city && <p className="text-[12.5px] text-ink-3">{lead.city}</p>}
          </div>
        </div>
        <div className="mt-2.5">
          <ProblemChips problem={problem}>
            <PostLink href={problem.post} className="pointer-events-auto -my-2 px-1" />
          </ProblemChips>
          {problem.more && <p className="mt-1.5 text-[13px] leading-snug text-ink-2">{problem.more}</p>}
        </div>
        {lead.attention ? (
          <>
            {(want || lead.replyText) && (
              <p className="mt-2.5 flex gap-2 text-[13.5px] leading-snug text-ink">
                <Reply size={15} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
                <span className="line-clamp-3">{lead.replyText ? <>&ldquo;{lead.replyText}&rdquo;</> : want}</span>
              </p>
            )}
            <div className="mt-2.5">
              <NextStepRow lead={lead} />
            </div>
          </>
        ) : (
          <p className="mt-2.5 flex gap-2 text-[13.5px] leading-snug text-ink">
            <Clock size={15} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
            <span>{plan.line}</span>
          </p>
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

export default async function SuspensionPage() {
  const { leads, state } = await suspensionList();
  const of = (g: Group) => leads.filter((x) => x.plan.group === g);
  return (
    <>
      <PageHeader title="Suspension leads" subtitle="Businesses that asked for help with a suspended Google Ads account." />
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
      ) : (
        <>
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
