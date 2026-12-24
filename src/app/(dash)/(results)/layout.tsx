/** Results: what the outreach produced. The answer first; the detailed views sit under More (the active tab is decided client-side). */
import { BarChart3 } from 'lucide-react';
import { TabNav } from '@/components/TabNav';

const TABS = [
  { href: '/campaigns', label: 'By source' },
  { href: '/results', label: 'More', also: ['/overview', '/sending', '/reports'] },
];

export default function ResultsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2.5 text-[24px] font-bold tracking-tight text-ink">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 via-violet-500 to-fuchsia-500 text-white shadow-sm sm:h-9 sm:w-9">
            <BarChart3 size={19} aria-hidden />
          </span>
          Results
        </h1>
        <TabNav tabs={TABS} label="Results sections" />
      </div>
      <div data-section>{children}</div>
    </div>
  );
}
