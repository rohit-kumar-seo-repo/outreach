import { ReadyRepliesPanel } from '@/components/brief/ReadyRepliesPanel';
import { briefSettings } from '@/lib/brief/settings';
import { firstAbout } from '@/lib/brief/write';
import { one } from '@/lib/db';

export const metadata = { title: 'Ready replies' };

export default async function ReadyRepliesPage() {
  const [s, first, problem] = await Promise.all([
    briefSettings(),
    firstAbout().catch(() => null),
    one<{ message: string }>(`select message from integration_errors where source_key = 'reply-writer' and resolved_at is null order by last_seen_at desc limit 1`),
  ]);
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-[24px] font-bold tracking-tight text-ink">Ready replies</h1>
      <p className="mb-5 mt-1 text-[14px] text-ink-2">Each lead that needs you gets one line on what they want and a reply to check. Nothing is sent until you press send.</p>
      {s.on && problem && <p className="card mb-4 border-amber-200 bg-amber-50 px-4 py-3 text-[13.5px] text-ink">The AI is not answering right now, so you see the simple replies. It tries again every 10 minutes.</p>}
      <ReadyRepliesPanel key={s.about === null ? 'first' : 'own'} on={s.on} me={s.me} about={s.about ?? first ?? ''} isOwn={s.about !== null} />
      <p className="mt-4 px-1 text-[12.5px] leading-relaxed text-ink-3">
        To write them, the messages of a lead that needs you go to the AI in your own OpenAI account. Phone numbers, email addresses, links and names the app knows are taken out first.
      </p>
    </div>
  );
}
