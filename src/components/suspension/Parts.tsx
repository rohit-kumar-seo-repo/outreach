import { CheckCircle2, ChevronDown, CircleDashed, CircleSlash, Clock, ExternalLink, ShieldX } from 'lucide-react';
import type { LeadPlan } from '@/lib/suspension/list';
import type { PlannedMessage } from '@/lib/suspension/plan';
import type { Problem } from '@/lib/suspension/problem';
import { LeadMoves, PlanMessage } from './Controls';

/** Why Google suspended them and how often they already tried, as two small labels. */
export function ProblemChips({ problem, children }: { problem: Problem; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[12px] font-medium text-rose-800 ring-1 ring-inset ring-rose-100">
        <ShieldX size={13} aria-hidden /> {problem.policy ?? 'Reason not known yet'}
      </span>
      {problem.appeals ? (
        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[12px] font-medium text-amber-900 ring-1 ring-inset ring-amber-100">
          {problem.appeals} {problem.appeals === 1 ? 'appeal' : 'appeals'} rejected
        </span>
      ) : null}
      {children}
    </div>
  );
}

/** What is known about the case, line by line. */
export function Research({ text, className = '' }: { text: string | null; className?: string }) {
  if (!text) return null;
  return <p className={`whitespace-pre-line text-[13px] leading-snug text-ink-2 [overflow-wrap:anywhere] ${className}`}>{text}</p>;
}

export function PostLink({ href, className = '' }: { href: string | null; className?: string }) {
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={`link inline-flex min-h-9 items-center gap-1 text-[13px] font-medium ${className}`}>
      Their post <ExternalLink size={13} aria-hidden />
    </a>
  );
}

const STATE = {
  sent: { icon: CheckCircle2, cls: 'text-good-text' },
  next: { icon: Clock, cls: 'text-brand' },
  maybe: { icon: CircleDashed, cls: 'text-ink-3' },
  off: { icon: CircleSlash, cls: 'text-ink-3' },
} as const;

function MessageRow({ leadId, m, open }: { leadId: number; m: PlannedMessage; open: boolean }) {
  const { icon: Icon, cls } = STATE[m.state];
  return (
    <details className="group border-t border-line first:border-0" open={open}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 py-2 [&::-webkit-details-marker]:hidden">
        <Icon size={18} className={`shrink-0 ${cls}`} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className={`block text-[14px] font-semibold ${m.state === 'off' ? 'text-ink-3' : 'text-ink'}`}>{m.title}</span>
          <span className="block text-[12.5px] leading-snug text-ink-2">{m.when}</span>
        </span>
        <ChevronDown size={17} className="shrink-0 text-ink-3 transition-transform duration-200 group-open:rotate-180" aria-hidden />
      </summary>
      <div className="pb-3">
        <PlanMessage leadId={leadId} message={m} />
      </div>
    </details>
  );
}

/** Lead page: what is wrong with their account, and every message the automation sent or will send. */
export function SuspensionPanel({ leadId, name, data }: { leadId: number; name: string; data: LeadPlan }) {
  const { problem, plan, messages, on } = data;
  const facts: [string, string | null][] = [
    ['They said', problem.more],
    ['Contact', problem.contact],
  ];
  return (
    <section className="card p-4 sm:p-5" aria-labelledby="suspension-title">
      <div className="flex items-start justify-between gap-3">
        <h2 id="suspension-title" className="text-[14px] font-semibold text-ink">
          Suspended Google Ads account
        </h2>
        <PostLink href={problem.post} className="-my-2 shrink-0" />
      </div>
      <div className="mt-2">
        <ProblemChips problem={problem} />
      </div>
      <Research text={problem.research} className="mt-2.5" />
      {facts.some(([, v]) => v) && (
        <dl className="mt-3 space-y-1 text-[13.5px]">
          {facts
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <div key={k} className="flex gap-2">
                <dt className="shrink-0 text-ink-3">{k}:</dt>
                <dd className="min-w-0 text-ink [overflow-wrap:anywhere]">{v}</dd>
              </div>
            ))}
        </dl>
      )}
      <div className="mt-4 rounded-2xl bg-slate-50 p-3.5 ring-1 ring-line">
        <p className="text-[14px] font-medium leading-snug text-ink">{plan.line}</p>
        <div className="mt-3 empty:hidden">
          <LeadMoves leadId={leadId} name={name} canApprove={plan.canApprove} canHold={plan.canHold} canTake={plan.automatic} back={plan.status !== 'Draft'} />
        </div>
      </div>
      <h3 className="mt-4 text-[13px] font-semibold text-ink-2">{on ? 'Messages' : 'Messages (sending is off)'}</h3>
      <div className="mt-1">
        {messages.map((m) => (
          <MessageRow key={`${m.id}-${m.state}`} leadId={leadId} m={m} open={m.id === 'first' && plan.status === 'Draft'} />
        ))}
      </div>
    </section>
  );
}
