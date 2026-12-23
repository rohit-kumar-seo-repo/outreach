import { UserX } from 'lucide-react';
import { showPersonAgain } from '@/app/actions/whatsapp';
import { EmptyState, PageHeader } from '@/components/ui';
import { formatPhone } from '@/lib/normalize';
import { relativeTime } from '@/lib/time';
import { notLeads } from '@/lib/whatsapp/new-people';

export const metadata = { title: 'Not leads' };

export default async function NotLeadsPage() {
  const people = await notLeads();
  return (
    <>
      <PageHeader title="Not leads" subtitle="These chats stay out of the app, also when they write again. Their messages are deleted here after a day; nothing changes in WhatsApp." />
      {people.length === 0 ? (
        <div className="card">
          <EmptyState icon={<UserX size={26} className="text-ink-3" aria-hidden />} title="Nobody here">
            When you tap &ldquo;Not a lead&rdquo; on a new person, they move here.
          </EmptyState>
        </div>
      ) : (
        <ul className="card divide-y divide-line overflow-hidden">
          {people.map((p) => (
            <li key={p.chatId} className="flex min-h-16 items-center gap-3 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14.5px] font-semibold text-ink">{p.name ?? formatPhone(p.phone) ?? 'Hidden number'}</div>
                <div className="truncate text-[12.5px] text-ink-3">{[p.name ? formatPhone(p.phone) : null, relativeTime(p.at)].filter(Boolean).join(' · ')}</div>
              </div>
              <form action={showPersonAgain}>
                <input type="hidden" name="chatId" value={p.chatId} />
                <button type="submit" className="btn shrink-0">
                  Show again
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
