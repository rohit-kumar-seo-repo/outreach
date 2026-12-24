import Link from 'next/link';
import { ArrowLeft, Search, UserX } from 'lucide-react';
import { DismissableItem } from '@/components/crm/FocusActions';
import { Avatar } from '@/components/crm/LeadBits';
import { BringBackButton } from '@/components/crm/Remove';
import { EmptyState, fmt } from '@/components/ui';
import { removedList, type RemovedPerson } from '@/lib/crm/removed';
import { formatPhone } from '@/lib/normalize';
import { relativeTime } from '@/lib/time';
import type { Who } from '@/app/actions/remove';

export const metadata = { title: 'Removed' };

const LIMIT = 200;
const whoIs = (p: RemovedPerson): Who => (p.leadId ? { leadIds: [p.leadId] } : p.chatId ? { chatId: p.chatId } : { email: p.email ?? '' });

function PersonLink({ lead, children }: { lead: number | null; children: React.ReactNode }) {
  return lead ? (
    <Link href={`/leads/${lead}`} className="min-w-0 flex-1">
      {children}
    </Link>
  ) : (
    <div className="min-w-0 flex-1">{children}</div>
  );
}

export default async function RemovedPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const search = (await searchParams).q?.trim() ?? '';
  const { rows, total } = await removedList(search, LIMIT);
  return (
    <div className="mx-auto max-w-3xl">
      <Link href="/leads" className="-ml-2 mb-1 inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-[13.5px] font-medium text-ink-2 hover:bg-white hover:text-ink">
        <ArrowLeft size={17} aria-hidden /> Leads
      </Link>
      <h1 className="text-[24px] font-bold tracking-tight text-ink">Removed</h1>
      <p className="mt-0.5 text-[13.5px] text-ink-2">They stay out of every list, also after a refresh and when they write again. Nothing changes in your sheets, WhatsApp or mailboxes.</p>
      {(total > 8 || search) && (
        <form className="relative mt-4" role="search">
          <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden />
          <input name="q" defaultValue={search} type="search" enterKeyHint="search" placeholder="Name, phone or email" aria-label="Search removed people" className="field min-h-11 w-full !pl-10" />
        </form>
      )}
      {rows.length === 0 ? (
        <div className="card mt-4">
          <EmptyState icon={<UserX size={26} className="text-ink-3" aria-hidden />} title={search ? `Nobody matches “${search}”` : 'Nobody here'}>
            {search ? 'Try a shorter name or part of the number.' : 'Tap the cross on anyone who is not a lead, and they move here.'}
          </EmptyState>
        </div>
      ) : (
        <ul className="card mt-4 divide-y divide-line overflow-hidden">
          {rows.map((p) => (
            <DismissableItem key={p.leadId ?? p.chatId ?? p.email} className="overflow-hidden">
              <div className="flex min-h-16 items-center gap-3 px-3.5 py-3 sm:px-4">
                <Avatar name={p.name} stage={null} size={40} />
                <PersonLink lead={p.leadId}>
                  <span className="block truncate text-[14.5px] font-semibold text-ink">{p.name}</span>
                  <span className="block truncate text-[12.5px] text-ink-3">{[relativeTime(p.at), formatPhone(p.phone) ?? p.detail].filter(Boolean).join(' · ')}</span>
                  {p.againAt && <span className="mt-0.5 block text-[12.5px] font-medium text-amber-800">Wrote again {relativeTime(p.againAt)}</span>}
                </PersonLink>
                <BringBackButton who={whoIs(p)} name={p.name} />
              </div>
            </DismissableItem>
          ))}
        </ul>
      )}
      {total > rows.length && <p className="mt-3 text-center text-[12.5px] text-ink-3">The latest {fmt(rows.length)} of {fmt(total)}. Search to find the others.</p>}
    </div>
  );
}
