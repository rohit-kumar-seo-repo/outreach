// What they sent us: the website form, the booked call or the radar post, with the one thing to do about it.
import { CalendarCheck, ExternalLink, Globe, Radar, Video } from 'lucide-react';
import type { InboundItem } from '@/lib/crm/queries';
import { formatDateTime } from '@/lib/time';
import { CopyText } from './CopyText';

const HEAD = {
  form: { icon: Globe, cls: 'from-indigo-500 to-sky-500' },
  booking: { icon: CalendarCheck, cls: 'from-teal-500 to-cyan-600' },
  radar: { icon: Radar, cls: 'from-amber-500 to-orange-600' },
} as const;

/** Links come from forms and forums: only plain web addresses are ever made clickable. */
const web = (u: string | null) => (u && /^https?:\/\//i.test(u) ? u : null);

export function InboundPanel({ item }: { item: InboundItem }) {
  const h = HEAD[item.kind];
  const link = web(item.link);
  const { Reply: reply, DM: dm, Page: _page, ...facts } = item.details;
  const title = item.kind === 'form' ? `Form on ${item.source}` : item.kind === 'booking' ? (item.status === 'accepted' ? 'Booked call' : `Booked call (${item.status})`) : `Post on ${item.source}`;
  return (
    <section className="card p-4 sm:p-5">
      <header className="flex items-center gap-3">
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white ${h.cls}`}>
          <h.icon size={18} aria-hidden />
        </span>
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
          <p className="text-[12.5px] text-ink-3">{item.kind === 'booking' && item.startsAt ? `Starts ${formatDateTime(item.startsAt)}` : formatDateTime(item.receivedAt)}</p>
        </div>
      </header>
      {item.kind !== 'booking' && item.body && <p className="mt-3 whitespace-pre-line rounded-2xl rounded-tl-sm bg-indigo-50/60 px-4 py-3 text-[14.5px] leading-relaxed text-ink ring-1 ring-indigo-100 [overflow-wrap:anywhere]">{item.body}</p>}
      {Object.keys(facts).length > 0 && (
        <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13.5px]">
          {Object.entries(facts).map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-ink-3">{k}</dt>
              <dd className="text-ink [overflow-wrap:anywhere]">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {item.kind === 'booking' && link && item.status === 'accepted' && (
        <a href={link} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-lg mt-4 w-full justify-center">
          <Video size={18} aria-hidden /> Join the call
        </a>
      )}
      {item.kind === 'radar' && (
        <>
          {reply && (
            <div className="mt-4">
              <h3 className="mb-1.5 text-[13px] font-semibold text-ink-2">Reply ready to paste</h3>
              <p className="max-h-56 overflow-y-auto whitespace-pre-line rounded-2xl bg-slate-50 px-4 py-3 text-[13.5px] leading-relaxed text-ink ring-1 ring-line">{reply}</p>
            </div>
          )}
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {reply && <CopyText text={reply} label="Copy the reply" />}
            {link && (
              <a href={link} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-lg justify-center">
                <ExternalLink size={17} aria-hidden /> Open the post
              </a>
            )}
            {dm && <CopyText text={dm} label="Copy the DM" />}
          </div>
        </>
      )}
      {item.kind === 'form' && link && (
        <a href={link} target="_blank" rel="noopener noreferrer" className="link mt-2 inline-flex min-h-9 items-center gap-1 text-[13px]">
          The page they wrote from <ExternalLink size={12} aria-hidden />
        </a>
      )}
    </section>
  );
}
