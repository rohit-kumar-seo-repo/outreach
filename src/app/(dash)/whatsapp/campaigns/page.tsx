import Link from 'next/link';
import { Suspense } from 'react';
import { ArrowRight, ChevronRight, WifiOff } from 'lucide-react';
import { Bubble, CampaignSwitch } from '@/components/whatsapp/CampaignControls';
import { fmt, Fold, Notice } from '@/components/ui';
import { waSessions } from '@/lib/metrics/whatsapp';
import { campaignState, CONTROLS } from '@/lib/whatsapp/campaign-rules';
import { campaignNumbers, type CampaignNumbers } from '@/lib/whatsapp/campaign-overview';
import { liveSettings } from '@/lib/whatsapp/live-settings';
import { relativeTime } from '@/lib/time';
import { onMeans } from './words';

export const metadata = { title: 'WhatsApp campaigns' };

const RECENT_MS = 14 * 86400_000;

function Row({ c }: { c: CampaignNumbers }) {
  return (
    <li>
      <Link href={`/whatsapp/campaigns/${c.slug}`} className="flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-slate-50">
        <span className="min-w-0 flex-1">
          <span className="block text-[14.5px] font-semibold leading-snug text-ink">{c.name.replace(/^WhatsApp — /, '')}</span>
          <span className="block text-[12.5px] text-ink-3">
            {fmt(c.contacted)} contacted · {fmt(c.interested)} interested{c.lastSendAt ? ` · last message ${relativeTime(c.lastSendAt)}` : ''}
          </span>
        </span>
        <ChevronRight size={18} className="shrink-0 text-ink-3" aria-hidden />
      </Link>
    </li>
  );
}

/** The live switches and texts: read from the sheet, so they arrive a moment after the page. */
async function LiveCards({ numbers }: { numbers: CampaignNumbers[] }) {
  const live = await liveSettings(60);
  if (!live)
    return (
      <Notice tone="warn" title="Campaign settings are not available right now">
        The app could not read them from n8n. Your campaigns keep running as they are. Try again in a minute.
      </Notice>
    );
  return (
    <>
      {!live.fresh && (
        <div className="mb-3">
          <Notice tone="warn">Could not check n8n just now. This is how it was {relativeTime(live.at)}.</Notice>
        </div>
      )}
      <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {CONTROLS.map((c) => {
          const n = numbers.find((x) => x.slug === c.slug);
          const state = campaignState(c, live.values);
          const first = live.values[c.messages[0].keys[0]] ?? '';
          return (
            <li key={c.slug} className="card p-4">
              <h2 className="text-[17px] font-bold tracking-tight text-ink">{c.name}</h2>
              <div className="mt-1.5">
                <CampaignSwitch slug={c.slug} name={c.name} pauseKey={c.pauseKey} on={state.on} onMeans={onMeans(c, state)} />
              </div>
              <dl className="mt-3 grid grid-cols-3 divide-x divide-line rounded-2xl bg-slate-50 py-2.5 text-center ring-1 ring-line">
                {[
                  ['Sent today', n?.newToday ?? 0],
                  ['Interested', n?.interested ?? 0],
                  ['Left to send', n?.left ?? 0],
                ].map(([label, v]) => (
                  <div key={label} className="flex flex-col-reverse px-1">
                    <dt className="text-[12px] text-ink-3">{label}</dt>
                    <dd className={`text-[20px] font-bold leading-tight tabular ${label === 'Interested' && Number(v) > 0 ? 'text-good-text' : 'text-ink'}`}>{fmt(Number(v))}</dd>
                  </div>
                ))}
              </dl>
              {first && <Bubble text={first} className="mt-3 max-h-40 overflow-hidden" />}
              <div className="mt-3 flex flex-wrap gap-2">
                {n?.interested ? (
                  <Link href={`/whatsapp/campaigns/${c.slug}`} className="btn btn-primary flex-1 justify-center whitespace-nowrap">
                    See {fmt(n.interested)} interested
                  </Link>
                ) : null}
                <Link href={`/whatsapp/campaigns/${c.slug}?show=messages`} className="btn flex-1 justify-center whitespace-nowrap">
                  Change messages
                </Link>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function CardsLoading() {
  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2" role="status" aria-label="Reading the live settings">
      {CONTROLS.map((c) => (
        <div key={c.slug} className="card p-4">
          <h2 className="text-[17px] font-bold tracking-tight text-ink">{c.name}</h2>
          <div className="skel mt-3 block h-11 rounded-xl" />
          <div className="skel mt-3 h-16 rounded-2xl" />
          <div className="skel mt-3 h-32 rounded-2xl" />
        </div>
      ))}
    </div>
  );
}

export default async function WaCampaignsPage() {
  const [numbers, sessions] = await Promise.all([campaignNumbers(), waSessions()]);
  const off = sessions.filter((s) => s.status !== 'WORKING');
  const others = numbers.filter((n) => !CONTROLS.some((c) => c.slug === n.slug));
  const running = others.filter((n) => n.workflowOn && n.lastSendAt && Date.now() - n.lastSendAt.getTime() < RECENT_MS);
  const older = others.filter((n) => !running.includes(n));
  return (
    <>
      {off.length > 0 && (
        <Link href="/whatsapp/accounts" className="mb-3 flex items-center gap-3 rounded-2xl border border-amber-200 bg-warn-50 px-4 py-3 text-[13.5px] text-ink">
          <WifiOff size={17} className="shrink-0 text-warn" aria-hidden />
          <span className="flex-1">
            {off.length === 1 ? 'One WhatsApp number is' : `${off.length} WhatsApp numbers are`} not connected, so nothing goes out from {off.length === 1 ? 'it' : 'them'}.
          </span>
          <ArrowRight size={16} aria-hidden />
        </Link>
      )}
      <Suspense fallback={<CardsLoading />}>
        <LiveCards numbers={numbers} />
      </Suspense>
      {running.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 text-[15px] font-semibold text-ink">Also sending</h2>
          <ul className="card divide-y divide-line overflow-hidden">
            {running.map((c) => (
              <Row key={c.slug} c={c} />
            ))}
          </ul>
        </section>
      )}
      {older.length > 0 && (
        <Fold className="mt-6" title="Older campaigns" hint={`${older.length} that sent nothing in the last 14 days`}>
          <ul className="card divide-y divide-line overflow-hidden">
            {older.map((c) => (
              <Row key={c.slug} c={c} />
            ))}
          </ul>
        </Fold>
      )}
    </>
  );
}
