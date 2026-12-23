'use client';

// Two parts of a page: one at a time on a phone, side by side on a wide screen. Switching is instant (both are already there).
import { useState, type ReactNode } from 'react';

export function PhoneTabs({ tabs, start = 0, label }: { tabs: { id: string; label: string; count?: number; content: ReactNode }[]; start?: number; label: string }) {
  const [now, setNow] = useState(start);
  return (
    <div>
      <div className="seg mb-5 lg:!hidden" role="group" aria-label={label}>
        {tabs.map((t, i) => (
          <button key={t.id} type="button" aria-pressed={i === now} aria-controls={t.id} onClick={() => setNow(i)}>
            {t.label}
            {t.count ? <span className={`rounded-full px-1.5 text-[11.5px] tabular ${i === now ? 'bg-white/20' : 'bg-indigo-50 text-brand'}`}>{t.count}</span> : null}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
        {tabs.map((t, i) => (
          <div key={t.id} id={t.id} className={`min-w-0 ${i === now ? '' : 'hidden lg:block'}`}>
            {t.content}
          </div>
        ))}
      </div>
    </div>
  );
}
