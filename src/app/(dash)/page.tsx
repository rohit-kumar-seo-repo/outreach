import Link from 'next/link';
import { Activity, ArrowRight, BarChart3, Bell, Check, Coffee, ListChecks, PartyPopper, Phone, ShieldAlert, Sun, Trophy, UserPlus, Zap } from 'lucide-react';
import { DismissableItem } from '@/components/crm/FocusActions';
import { LeadList } from '@/components/crm/LeadList';
import { ChannelIcon, HealthPill, Scoreboard } from '@/components/crm/Scoreboard';
import { AnimatedNumber, Reveal } from '@/components/motion';
import { AlertsBanner } from '@/components/PhoneAlerts';
import { Fold } from '@/components/ui';
import { NewPersonButtons } from '@/components/whatsapp/NewPerson';
import { COLD_DAYS, LANE_META, type Lane } from '@/lib/crm/attention';
import { greeting, longToday, money, presentAll } from '@/lib/crm/present';
import { todayData, type LeadCard } from '@/lib/crm/queries';
import { OPEN_STAGES, STAGE_META } from '@/lib/crm/stages';
import { parseRange, scoreboard, sourceStates, type SourceState } from '@/lib/metrics/scoreboard';
import { vapidKeys } from '@/lib/push/send';
import { formatPhone } from '@/lib/normalize';
import { suspensionSummary } from '@/lib/suspension/list';
import { relativeTime } from '@/lib/time';
import { newPeople, type NewPerson } from '@/lib/whatsapp/new-people';

export const metadata = { title: 'Today' };

const FINISHED_RECENTLY_MS = 14 * 86400_000;
const NEW_PEOPLE_SHOWN = 3;

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

/** One sentence that says what needs you, or that nothing does. */
function summary(now: number, today: number, free: number): string {
  const rest = free ? ` ${plural(free, 'lead', 'leads')} can wait until you are free.` : '';
  if (now && today) return `${plural(now, 'person needs', 'people need')} an answer right away, and ${today} more before evening.${rest}`;
  if (now) return `${plural(now, 'person needs', 'people need')} an answer right away.${rest}`;
  if (today) return `Nothing urgent. ${plural(today, 'person needs', 'people need')} you before evening.${rest}`;
  return free ? `Nobody is waiting on you.${rest}` : 'Nothing needs you right now. Everyone else is waiting on their side or was filtered out.';
}

/** Done today out of everything that needed you today. */
function ProgressRing({ done, left }: { done: number; left: number }) {
  const all = done + left;
  const R = 32;
  const C = 2 * Math.PI * R;
  const pct = all === 0 ? 1 : done / all;
  return (
    <div className="relative h-[76px] w-[76px] shrink-0" role="img" aria-label={all === 0 ? 'Nothing to do' : `${done} of ${all} done today`}>
      <svg width="76" height="76" viewBox="0 0 76 76" aria-hidden>
        <defs>
          <linearGradient id="ring-g" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#34d399" />
            <stop offset="100%" stopColor="#22d3ee" />
          </linearGradient>
        </defs>
        <circle cx="38" cy="38" r={R} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="7" />
        {pct > 0 && (
          <circle
            className="ring-progress"
            cx="38"
            cy="38"
            r={R}
            fill="none"
            stroke="url(#ring-g)"
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={C}
            strokeDashoffset={C * (1 - pct)}
            style={{ ['--ring-full' as string]: C }}
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
        {all === 0 ? (
          <Check size={26} className="text-emerald-300" aria-hidden />
        ) : (
          <>
            <span className="text-[22px] font-bold tabular">{done}</span>
            <span className="mt-0.5 text-[10.5px] font-medium text-indigo-100/75">of {all} done</span>
          </>
        )}
      </div>
    </div>
  );
}

function HeroChip({ lane, value }: { lane: Lane; value: number }) {
  return (
    <Link href={`/#${lane}`} className={`glass lane-${lane} flex items-center gap-2 px-2.5 py-2 sm:px-3`}>
      <span className="text-[19px] font-bold leading-none tabular sm:text-[22px]">
        <AnimatedNumber value={value} />
      </span>
      <span className="min-w-0 text-[12px] font-medium leading-tight text-indigo-100/80 sm:text-[12.5px]">{LANE_META[lane].title}</span>
    </Link>
  );
}

const LANE_ICON: Record<Lane, React.ReactNode> = {
  now: <Zap size={16} aria-hidden />,
  today: <Sun size={16} aria-hidden />,
  free: <Coffee size={16} aria-hidden />,
};

function LaneSection({ lane, leads, total, delay }: { lane: Lane; leads: LeadCard[]; total: number; delay: number }) {
  if (leads.length === 0) return null;
  const m = LANE_META[lane];
  return (
    <Reveal as="section" className="mt-6" delay={delay}>
      <span id={lane} className="block scroll-mt-24" aria-hidden />
      <div className="mb-3 flex items-center gap-3">
        <span className={`icon-grad lane-${lane}`}>{LANE_ICON[lane]}</span>
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-[16.5px] font-semibold tracking-tight text-ink">
            {m.title}
            <span className="rounded-full bg-white px-2 py-0.5 text-[12px] font-semibold text-ink-2 ring-1 ring-line tabular">{total}</span>
          </h2>
          <p className="text-[12.5px] text-ink-3">{m.when}</p>
        </div>
        {total > leads.length && (
          <Link href={`/leads?view=focus&lane=${lane}`} className="flex min-h-10 shrink-0 items-center gap-1 text-[13px] font-medium text-brand hover:underline">
            All {total} <ArrowRight size={14} aria-hidden />
          </Link>
        )}
      </div>
      <LeadList leads={presentAll(leads)} actions />
    </Reveal>
  );
}

/** Somebody nobody knows yet wrote on WhatsApp: one question, two answers. Tapping the card opens the chat. */
function NewPeopleSection({ people, total }: { people: NewPerson[]; total: number }) {
  if (people.length === 0) return null;
  return (
    <Reveal as="section" className="mt-6" delay={0.055}>
      <div className="mb-3 flex items-center gap-3">
        <span className="icon-grad attn-call">
          <UserPlus size={16} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-[16.5px] font-semibold tracking-tight text-ink">
            New on WhatsApp
            <span className="rounded-full bg-white px-2 py-0.5 text-[12px] font-semibold text-ink-2 ring-1 ring-line tabular">{total}</span>
          </h2>
          <p className="text-[12.5px] text-ink-3">They wrote to you first. Is it a lead?</p>
        </div>
        {total > people.length && (
          <Link href="/whatsapp/inbox?view=new_people" className="flex min-h-10 shrink-0 items-center gap-1 text-[13px] font-medium text-brand hover:underline">
            See all <ArrowRight size={14} aria-hidden />
          </Link>
        )}
      </div>
      <ul className="grid grid-cols-1 gap-2.5 xl:grid-cols-2">
        {people.map((p) => {
          const name = p.name ?? formatPhone(p.phone) ?? 'Someone new';
          return (
            <DismissableItem key={p.chatId} className="card relative overflow-hidden transition-shadow hover:shadow-[var(--shadow-pop)]">
              <Link href={`/whatsapp/inbox?view=new_people&openChat=${encodeURIComponent(p.chatId)}&openSession=${encodeURIComponent(p.session)}`} className="absolute inset-0 z-0 rounded-[inherit]" aria-label={`Open the chat with ${name}`} />
              <div className="pointer-events-none relative z-10 p-3.5 sm:p-4">
                <div className="flex items-baseline gap-2">
                  <span className="min-w-0 truncate text-[15px] font-semibold text-ink">{name}</span>
                  <span className="ml-auto shrink-0 text-[11.5px] text-ink-3">{relativeTime(p.lastAt)}</span>
                </div>
                <div className="truncate text-[12.5px] text-ink-3">
                  {[p.name ? formatPhone(p.phone) : null, p.toPhone ? `to your number …${p.toPhone.slice(-4)}` : null, p.messages > 1 ? `${p.messages} messages` : null].filter(Boolean).join(' · ')}
                </div>
                <p className="mt-1.5 line-clamp-2 text-[13.5px] leading-snug text-ink-2">{p.body ? <>&ldquo;{p.body}&rdquo;</> : 'Sent a voice note, picture or file'}</p>
                <div className="mt-3">
                  <NewPersonButtons session={p.session} chatId={p.chatId} name={name} />
                </div>
              </div>
            </DismissableItem>
          );
        })}
      </ul>
    </Reveal>
  );
}

/** Sources that stopped sending while leads are still waiting, or just ran out of leads. */
function sourceIssues(states: SourceState[]): SourceState[] {
  const now = Date.now();
  return states.filter((s) => s.health === 'idle' || (s.health === 'finished' && s.lastSendAt && now - s.lastSendAt.getTime() < FINISHED_RECENTLY_MS));
}

function OutreachCheck({ issues }: { issues: SourceState[] }) {
  if (issues.length === 0) return null;
  return (
    <ul className="grid grid-cols-1 gap-2 xl:grid-cols-2">
      {issues.map((s) => (
        <li key={s.id} className="card relative transition-shadow hover:shadow-[var(--shadow-pop)]">
          <Link href={`/campaigns/${s.slug}`} className="absolute inset-0 rounded-[inherit]" aria-label={`Open ${s.name}`} />
          <div className="pointer-events-none flex items-start gap-3 p-3.5">
            <ChannelIcon channel={s.channel} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-[14.5px] font-semibold text-ink">{s.name}</span>
                <HealthPill health={s.health} />
              </div>
              <p className="mt-0.5 text-[12.5px] leading-snug text-ink-2">
                {s.health === 'idle'
                  ? `${plural(s.remaining, 'lead is', 'leads are')} still waiting, but the last message went out ${s.lastSendAt ? relativeTime(s.lastSendAt) : 'at an unknown time'}. Check that its workflow is running.`
                  : `Everyone on its list has been contacted (last message ${relativeTime(s.lastSendAt)}). Add more leads to keep it going.`}
              </p>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

export default async function TodayPage({ searchParams }: { searchParams: Promise<{ tab?: string; range?: string }> }) {
  const sp = await searchParams;
  const tab = sp.tab === 'results' ? 'results' : 'todo';
  const range = parseRange(sp.range);
  const [d, board, states, keys, people, suspension] = await Promise.all([
    todayData(),
    tab === 'results' ? scoreboard(range) : null,
    tab === 'todo' ? sourceStates() : null,
    vapidKeys(),
    tab === 'todo' ? newPeople(NEW_PEOPLE_SHOWN) : { rows: [], total: 0 },
    tab === 'todo' ? suspensionSummary() : null,
  ]);
  const newPeopleSection = <NewPeopleSection people={people.rows} total={people.total} />;
  const fc = d.focusCounts;
  const won = money(d.wonThisMonth.value, d.wonThisMonth.currency);
  const todo = fc.now + fc.today;
  const issues = states ? sourceIssues(states) : [];
  const toCheck = issues.length + d.openAlerts;
  const open = OPEN_STAGES.reduce((n, s) => n + d.counts[s], 0);

  return (
    <>
      {/* Midnight hero: what needs you, how far along you are, and the one big button for when you are free or on the road. */}
      <Reveal>
        <section className="hero px-5 pb-5 pt-5 sm:mx-0 sm:px-7 sm:pb-6 sm:pt-6">
          <span className="hero-blob -left-16 -top-12 h-48 w-48 bg-indigo-500" aria-hidden />
          <span className="hero-blob -right-10 top-8 h-40 w-40 bg-fuchsia-500 [animation-delay:-7s]" aria-hidden />
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-indigo-100/80">
            <span className="font-medium">{longToday()}</span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 ring-1 ring-white/15">
              <span className={`h-1.5 w-1.5 rounded-full ${d.lastSyncAt ? 'bg-emerald-400' : 'bg-amber-400'}`} aria-hidden />
              {d.lastSyncAt ? `Synced ${relativeTime(d.lastSyncAt)}` : 'Not synced yet'}
            </span>
          </div>
          <div className="mt-3 flex items-center gap-4">
            <div className="min-w-0 flex-1">
              <h1 className="text-[26px] font-bold leading-[1.1] tracking-tight sm:text-[36px]">
                {greeting()}, <span className="text-aurora">Rohit</span>
              </h1>
              {/* On a phone the three chips below already say this, so the sentence only shows when all is clear. */}
              <p className={`mt-2 max-w-2xl text-[14px] leading-snug text-indigo-100/85 sm:block sm:text-[15.5px] ${todo > 0 ? 'hidden' : ''}`}>{summary(fc.now, fc.today, fc.free)}</p>
            </div>
            <ProgressRing done={d.doneToday} left={todo} />
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2">
            <HeroChip lane="now" value={fc.now} />
            <HeroChip lane="today" value={fc.today} />
            <HeroChip lane="free" value={fc.free} />
          </div>

          <Link href="/call" className="grad-call btn-shine group mt-3 flex items-center gap-3.5 rounded-2xl px-4 py-3 transition-transform active:scale-[0.99] sm:px-5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/20 ring-1 ring-white/30">
              <Phone size={19} aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-semibold">Start calling</span>
              <span className="block text-[12.5px] text-emerald-50/90">
                {d.callQueue > 0 ? `${plural(d.callQueue, 'lead', 'leads')} ready, one at a time` : 'Nobody to call right now'}
                {d.callsToday > 0 ? ` · ${plural(d.callsToday, 'call', 'calls')} today` : ''}
              </span>
            </span>
            <ArrowRight size={20} className="shrink-0 transition-transform group-hover:translate-x-0.5" aria-hidden />
          </Link>
        </section>
      </Reveal>

      <AlertsBanner publicKey={keys.publicKey} />

      {/* The two questions this page answers. */}
      <span id="view" className="block scroll-mt-20" aria-hidden />
      <nav className="seg mt-4" aria-label="View">
        <Link href="/" aria-current={tab === 'todo' ? 'page' : undefined} scroll={false}>
          <ListChecks size={17} aria-hidden /> To do
          {todo > 0 && <span className={`rounded-full px-1.5 py-0.5 text-[11.5px] tabular ${tab === 'todo' ? 'bg-white/20' : 'bg-brand-50 text-brand'}`}>{todo}</span>}
        </Link>
        <Link href={`/?tab=results${range !== '7d' ? `&range=${range}` : ''}`} aria-current={tab === 'results' ? 'page' : undefined} scroll={false}>
          <BarChart3 size={17} aria-hidden /> What we got
        </Link>
      </nav>

      {tab === 'todo' ? (
        <>
          {fc.total === 0 && people.total > 0 ? (
            newPeopleSection
          ) : fc.total === 0 ? (
            <Reveal className="mt-6" delay={0.05}>
              <div className="card flex flex-col items-center px-6 py-10 text-center">
                <span className="icon-grad attn-call !h-12 !w-12 !rounded-2xl">
                  <PartyPopper size={22} aria-hidden />
                </span>
                <h2 className="mt-3 text-[17px] font-semibold text-ink">All clear</h2>
                <p className="mt-1 max-w-sm text-[13.5px] text-ink-2">
                  Nobody is waiting on you, and no good lead has gone quiet. New leads that need you will show up here.
                </p>
                <Link href="/?tab=results" className="btn btn-primary mt-4">
                  See what we got <ArrowRight size={15} aria-hidden />
                </Link>
              </div>
            </Reveal>
          ) : (
            <>
              {todo === 0 && (
                <Reveal className="mt-5" delay={0.04}>
                  <p className="card flex items-center gap-3 p-4 text-[13.5px] text-ink-2">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
                      <Check size={18} strokeWidth={3} aria-hidden />
                    </span>
                    <span>
                      <strong className="block text-[15px] font-semibold text-ink">Nobody is waiting on you</strong>
                      The ones below can wait until you have a quiet moment.
                    </span>
                  </p>
                </Reveal>
              )}
              <LaneSection lane="now" leads={d.lanes.now} total={fc.now} delay={0.04} />
              {newPeopleSection}
              <LaneSection lane="today" leads={d.lanes.today} total={fc.today} delay={0.07} />
              {/* No rush, so it stays closed while somebody is waiting. */}
              {todo > 0 && fc.free > 0 ? (
                <Fold className="lane-free mt-6" title={`${LANE_META.free.title} (${fc.free})`} hint={LANE_META.free.when} icon={<span className="icon-grad lane-free">{LANE_ICON.free}</span>}>
                  <span id="free" className="block scroll-mt-24" aria-hidden />
                  <LeadList leads={presentAll(d.lanes.free)} actions />
                  {fc.free > d.lanes.free.length && (
                    <Link href="/leads?view=focus&lane=free" className="btn mt-3 w-full justify-center">
                      All {fc.free} <ArrowRight size={14} aria-hidden />
                    </Link>
                  )}
                </Fold>
              ) : (
                <LaneSection lane="free" leads={d.lanes.free} total={fc.free} delay={0.1} />
              )}
            </>
          )}

          {suspension && (
            <Link href="/suspension" className="card mt-7 flex min-h-16 items-center gap-3 px-4 py-3 transition-shadow hover:shadow-[var(--shadow-pop)]">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-700">
                <ShieldAlert size={19} aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14.5px] font-semibold text-ink">Suspension leads</span>
                <span className="block text-[12.5px] leading-snug text-ink-2">{suspension.line}</span>
              </span>
              <ArrowRight size={17} className="shrink-0 text-ink-3" aria-hidden />
            </Link>
          )}

          {/* The machinery and what was screened out: one tap away, never in the way. */}
          <Fold
            className="mt-3"
            title="Behind the scenes"
            hint={toCheck > 0 ? <span className="font-medium text-warn">{plural(toCheck, 'thing', 'things')} to check when you have time</span> : 'Everything is running'}
            icon={<Activity size={18} className={`shrink-0 ${toCheck > 0 ? 'text-warn' : 'text-ink-3'}`} aria-hidden />}
          >
            <div className="space-y-3">
              {d.openAlerts > 0 && (
                <Link href="/alerts" className="card flex items-center gap-3 px-4 py-3 text-[13.5px] text-ink">
                  <Bell size={17} className="shrink-0 text-warn" aria-hidden />
                  <span className="flex-1">{plural(d.openAlerts, 'system alert', 'system alerts')}: failed runs, sync errors or limits</span>
                  <ArrowRight size={16} aria-hidden />
                </Link>
              )}
              <OutreachCheck issues={issues} />
              <div className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                <p className="flex-1 text-[13px] leading-relaxed text-ink-2">
                  <strong className="font-semibold text-ink">Kept out of your way:</strong> {plural(fc.screened, 'reply', 'replies')} in the last 30 days that were only a hi, thanks, an auto-reply or a no
                  {' · '}
                  {plural(fc.waitingOnThem, 'open lead', 'open leads')} you already answered (waiting on them)
                  {fc.parked > 0 ? ` · ${fc.parked} parked until a later reminder` : ''}. Good leads come back in When free after {COLD_DAYS} quiet days.
                </p>
                <Link href="/inbox?view=screened" className="btn shrink-0 justify-center">
                  Review screened
                </Link>
              </div>
            </div>
          </Fold>
        </>
      ) : (
        <>
          <Reveal className="mt-5" delay={0.04}>
            {board && <Scoreboard board={board} hrefFor={(r) => `/?tab=results${r !== '7d' ? `&range=${r}` : ''}`} moreHref="/campaigns" />}
          </Reveal>

          {/* Where every open lead stands right now: colour-graded tiles, one per stage, plus wins. */}
          <Reveal as="section" className="mt-8" delay={0.08}>
            <div className="mb-3 flex items-end justify-between gap-2">
              <div>
                <h2 className="text-[16.5px] font-semibold tracking-tight text-ink">In your pipeline now</h2>
                <p className="text-[12.5px] text-ink-3">Every lead that replied, by where it stands.</p>
              </div>
              <Link href="/leads" className="flex items-center gap-1 text-[13px] font-medium text-brand hover:underline">
                {open} open <ArrowRight size={14} aria-hidden />
              </Link>
            </div>
            <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-6">
              {OPEN_STAGES.map((s) => (
                <Link key={s} href={`/leads?view=${s}`} className={`tile tint-${s} px-3 pb-3 pt-3.5`}>
                  <span className="relative z-10 flex items-center gap-1.5 text-[12px] font-medium text-ink-2">
                    <span className="h-2 w-2 rounded-full bg-gradient-to-br from-[var(--g1)] to-[var(--g2)]" aria-hidden />
                    {STAGE_META[s].short}
                  </span>
                  <span className="relative z-10 mt-1.5 block text-[24px] font-bold leading-none tracking-tight text-ink tabular">
                    <AnimatedNumber value={d.counts[s]} />
                  </span>
                </Link>
              ))}
              <Link href="/leads?view=won" className="tile tint-won px-3 pb-3 pt-3.5">
                <span className="relative z-10 flex items-center gap-1.5 text-[12px] font-medium text-emerald-700">
                  <Trophy size={13} aria-hidden /> Won
                </span>
                <span className="relative z-10 mt-1.5 block text-[24px] font-bold leading-none tracking-tight text-ink tabular">
                  <AnimatedNumber value={d.wonThisMonth.n} />
                </span>
                <span className="relative z-10 mt-1 block truncate text-[11px] text-ink-3">{won ?? 'this month'}</span>
              </Link>
            </div>
          </Reveal>
        </>
      )}
    </>
  );
}
