import React from 'react';
import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  AlarmClock,
  ArrowLeft,
  ArrowRightLeft,
  CalendarCheck,
  ExternalLink,
  Globe,
  Mail,
  MessageCircle,
  Phone,
  Radar,
  Reply,
  Send,
  ShieldAlert,
  Sparkles,
  StickyNote,
  XCircle,
} from 'lucide-react';
import { ReadyElsewhere } from '@/components/brief/ReadyElsewhere';
import { ReplyComposer } from '@/components/inbox/ReplyComposer';
import { WaReplyComposer } from '@/components/whatsapp/WaReplyComposer';
import { readyReply, wantLine } from '@/lib/brief/ready';
import { briefSettings } from '@/lib/brief/settings';
import { replyContext } from '@/lib/mail/reply';
import { waSessions } from '@/lib/metrics/whatsapp';
import { AttentionBadge, Avatar, IntentBadge, ReminderBadge, StageBadge } from '@/components/crm/LeadBits';
import { InboundPanel } from '@/components/crm/InboundPanel';
import { MarkSeen } from '@/components/PhoneAlerts';
import { Fold } from '@/components/ui';
import { FocusActions } from '@/components/crm/FocusActions';
import { LANE_META } from '@/lib/crm/attention';
import { DealEditor, DeleteActivityButton, LeadActionBar, LogCallPanel, NoteComposer, ReminderPicker, StagePicker, StarButton } from '@/components/crm/LeadControls';
import { present } from '@/lib/crm/present';
import { one } from '@/lib/db';
import { emailThreadHref, leadWorkspace, waChatHref, type TimelineItem } from '@/lib/crm/queries';
import { CALL_OUTCOMES, STAGE_META, isStage } from '@/lib/crm/stages';
import { SuspensionPanel } from '@/components/suspension/Parts';
import { leadPlan } from '@/lib/suspension/list';
import { formatDate, formatDateTime } from '@/lib/time';
import { WROTE_FIRST } from '@/lib/whatsapp/first-contact';
import { BringBackButton, RemoveButton } from '@/components/crm/Remove';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const row = Number.isInteger(id) ? await one<{ name: string | null }>('select name from leads where id = $1', [id]) : null;
  return { title: row?.name ?? 'Lead' };
}

function Panel({ title, children, className = '', action }: { title?: string; children: React.ReactNode; className?: string; action?: React.ReactNode }) {
  return (
    <section className={`card p-4 sm:p-5 ${className}`}>
      {title && (
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-[14px] font-semibold text-ink">{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

const ICON: Record<TimelineItem['kind'], { icon: typeof Phone; cls: string }> = {
  call: { icon: Phone, cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  note: { icon: StickyNote, cls: 'bg-amber-50 text-amber-700 ring-amber-200' },
  stage: { icon: ArrowRightLeft, cls: 'bg-indigo-50 text-indigo-700 ring-indigo-200' },
  reminder: { icon: AlarmClock, cls: 'bg-slate-50 text-ink-2 ring-slate-200' },
  sent: { icon: Send, cls: 'bg-slate-50 text-ink-2 ring-slate-200' },
  send_failed: { icon: XCircle, cls: 'bg-critical-50 text-critical ring-red-200' },
  reply: { icon: Mail, cls: 'bg-sky-50 text-sky-700 ring-sky-200' },
  our_reply: { icon: Reply, cls: 'bg-brand-50 text-brand ring-indigo-200' },
  wa_in: { icon: MessageCircle, cls: 'bg-green-50 text-green-700 ring-green-200' },
  wa_out: { icon: MessageCircle, cls: 'bg-slate-50 text-ink-2 ring-slate-200' },
  ig_in: { icon: MessageCircle, cls: 'bg-pink-50 text-pink-700 ring-pink-200' },
  ig_out: { icon: MessageCircle, cls: 'bg-slate-50 text-ink-2 ring-slate-200' },
  form: { icon: Globe, cls: 'bg-indigo-50 text-indigo-700 ring-indigo-200' },
  booking: { icon: CalendarCheck, cls: 'bg-teal-50 text-teal-700 ring-teal-200' },
  radar: { icon: Radar, cls: 'bg-amber-50 text-amber-700 ring-amber-200' },
};

function titleFor(t: TimelineItem): string {
  if (t.kind === 'call') return `Call · ${CALL_OUTCOMES[t.outcome as keyof typeof CALL_OUTCOMES]?.label ?? 'logged'}`;
  if (t.kind === 'note') return 'Note';
  if (t.kind === 'stage') return `Moved to ${isStage(t.outcome) ? STAGE_META[t.outcome].label : t.outcome}`;
  if (t.kind === 'reminder') return t.outcome === 'cleared' ? 'Reminder cleared' : `Reminder set for ${t.body ? formatDateTime(t.body) : '—'}`;
  return t.title;
}

function Timeline({ items }: { items: TimelineItem[] }) {
  if (items.length === 0) return <p className="py-4 text-center text-[13px] text-ink-3">Nothing has happened with this lead yet.</p>;
  return (
    <ol className="relative">
      {items.map((t, i) => {
        const { icon: Icon, cls } = ICON[t.kind];
        const inbound = t.kind === 'reply' || t.kind === 'wa_in' || t.kind === 'ig_in';
        const showBody = t.body && t.kind !== 'reminder' && t.kind !== 'stage';
        return (
          <li key={t.key} className="relative flex gap-3 pb-5 last:pb-0">
            {i < items.length - 1 && <span className="absolute left-[15px] top-8 bottom-0 w-px bg-line" aria-hidden />}
            <span className={`relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ring-1 ring-inset ${cls}`}>
              <Icon size={15} aria-hidden />
            </span>
            <div className="min-w-0 flex-1 pt-1">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                  <span className={`text-[13.5px] ${inbound ? 'font-semibold text-ink' : 'font-medium text-ink'}`}>{titleFor(t)}</span>
                  <span className="text-[11.5px] text-ink-3">{t.at ? formatDateTime(t.at) : 'time unknown'}</span>
                </div>
                {t.activityId && (t.kind === 'note' || t.kind === 'call') && <DeleteActivityButton id={t.activityId} />}
              </div>
              {showBody && (
                <p className={`mt-1 whitespace-pre-wrap break-words text-[13px] leading-relaxed ${inbound ? 'rounded-xl rounded-tl-sm bg-slate-50 px-3 py-2 text-ink ring-1 ring-line' : 'text-ink-2'}`}>
                  {t.body}
                </p>
              )}
              {(t.meta || t.href) && (
                <div className="mt-1 flex flex-wrap items-center gap-x-3 text-[11.5px] text-ink-3">
                  {t.meta && t.kind !== 'reply' && t.kind !== 'our_reply' && <span>{t.meta}</span>}
                  {t.meta && (t.kind === 'reply' || t.kind === 'our_reply') && <span className="truncate">Subject: {t.meta}</span>}
                  {t.href && (
                    <Link href={t.href} className="inline-flex min-h-8 items-center text-[12.5px] font-medium text-brand hover:underline">
                      Open conversation
                    </Link>
                  )}
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  if (children === null || children === undefined || children === '') return null;
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line py-2 text-[13px] last:border-0">
      <dt className="shrink-0 text-ink-3">{label}</dt>
      <dd className="min-w-0 text-right text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** The strip under the header: which list on Today this lead is in. */
const RECENT_ITEMS = 6;
const LANE_BANNER = { now: 'Answer right away', today: 'On your list for today', free: 'No rush: when you are free' } as const;
const LANE_WASH = { now: 'bg-rose-50/80', today: 'bg-amber-50/70', free: 'bg-blue-50/70' } as const;

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const w = await leadWorkspace(id);
  if (!w) notFound();
  const l = present(w.card);
  const [{ me }, suspension] = await Promise.all([briefSettings(), w.card.problem ? leadPlan(id) : null]);
  const want = wantLine(w.card, me);
  const ready = w.suppressed ? null : readyReply(w.card, me);
  const name = l.name || l.email || l.links.phoneLabel || `Lead #${l.id}`;
  const waHref = w.waChat ? waChatHref(w.waChat.session, w.waChat.chatId) : null;
  const emailHref = w.latestThread ? emailThreadHref(w.latestThread) : null;
  // The conversation their latest message is in: the ready reply is sent there, right from this page.
  const inWhatsApp = l.replyChannel === 'whatsapp' && w.waChat && l.replyHref === waHref ? w.waChat : null;
  const inEmail = l.replyChannel === 'email' && w.latestThread && l.replyHref === emailHref ? w.latestThread : null;
  const [sessions, mail] = await Promise.all([inWhatsApp ? waSessions() : [], inEmail ? replyContext(inEmail) : null]);
  const waWorks = !!inWhatsApp && sessions.some((x) => x.name === inWhatsApp.session && x.status === 'WORKING');
  const mailWorks = !!mail?.replyable && mail.options.some((o) => o.canSend);
  // Stays a moment after you send, so you can see that it went out.
  const justAnswered = !!l.answeredAt && !!l.replyAt && l.answeredAt > l.replyAt && Date.now() - l.answeredAt.getTime() < 10 * 60_000;
  const inboundLatest = l.replyChannel === 'website' || l.replyChannel === 'booking' || l.replyChannel === 'radar';
  const ahead = w.inbound.filter((i) => i.kind === 'booking' && i.status === 'accepted' && i.startsAt && i.startsAt.getTime() > Date.now() - 2 * 3600_000).sort((a, b) => a.startsAt!.getTime() - b.startsAt!.getTime());
  const inboundShown = [...ahead, ...w.inbound.filter((i) => !ahead.includes(i))].slice(0, 2);
  // A forum post has nobody to call or email until they answer.
  const isPost = l.channel === 'radar' && !l.links.tel && !l.email;
  const website = w.website ? (/^https?:\/\//i.test(w.website) ? w.website : `https://${w.website}`) : null;

  return (
    <div className="mx-auto max-w-5xl">
      <MarkSeen leadId={l.id} />
      <div className="mb-3 flex items-center justify-between">
        <Link href="/leads" className="-ml-2 flex items-center gap-1 rounded-lg px-2 py-1.5 text-[13.5px] font-medium text-ink-2 hover:bg-white hover:text-ink">
          <ArrowLeft size={17} aria-hidden /> Leads
        </Link>
        <div className="flex items-center gap-1.5">
          {!w.removedAt && <RemoveButton who={{ leadIds: [l.id] }} name={name} look="button" after="back" />}
          <StarButton leadId={l.id} starred={l.starred} />
        </div>
      </div>

      {w.removedAt && (
        <div className="card mb-3 flex items-center gap-3 px-4 py-3">
          <p className="min-w-0 flex-1 text-[13.5px] leading-snug text-ink-2">
            <strong className="block font-semibold text-ink">You removed this lead</strong>
            It stays out of your lists, also when they write again.
          </p>
          <BringBackButton who={{ leadIds: [l.id] }} name={name} />
        </div>
      )}

      <header className="card overflow-hidden">
        <div className={`stage-wash tint-${l.stage ?? 'none'} p-4 sm:p-5`}>
          <div className="flex items-start gap-3.5">
            <Avatar name={name} stage={l.stage} size={56} />
            <div className="min-w-0 flex-1">
              <h1 className="text-[21px] font-bold leading-tight tracking-tight text-ink sm:text-[24px] [overflow-wrap:anywhere]">{name}</h1>
              {(l.category || l.city || w.country) && <p className="mt-0.5 text-[13px] text-ink-3">{[l.category, l.city, w.country].filter(Boolean).join(' · ')}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <StageBadge stage={l.stage} />
                <AttentionBadge attention={l.attention} lane={l.lane} label={l.attentionLabel} />
                {l.attention === 'reply' && l.replyIntent !== 'other' && <IntentBadge intent={l.replyIntent} />}
                <ReminderBadge label={l.reminderLabel} tone={l.reminderTone} />
                <Link href={`/campaigns/${l.campaignSlug}`} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11.5px] font-medium text-ink-2 hover:bg-slate-200">
                  {l.campaignName}
                </Link>
              </div>
            </div>
          </div>
          {want && (
            <div className="mt-3.5 rounded-2xl bg-white/75 px-3.5 py-2.5 ring-1 ring-line/70">
              <h2 className="text-[12.5px] font-medium text-ink-3">What they want</h2>
              <p className="text-pretty text-[16.5px] font-semibold leading-snug text-ink [overflow-wrap:anywhere]">{want}</p>
            </div>
          )}
          {(l.links.phoneLabel || l.email) && (
            <div className="mt-2 flex flex-wrap gap-x-5 text-[13.5px] text-ink-2">
              {l.links.phoneLabel && (
                <a href={l.links.tel ?? undefined} className="flex min-h-9 items-center gap-1.5 hover:text-ink">
                  <Phone size={14} className="shrink-0" aria-hidden /> {l.links.phoneLabel}
                </a>
              )}
              {l.email && (
                <a href={`mailto:${l.email}`} className="flex min-h-9 min-w-0 items-center gap-1.5 hover:text-ink">
                  <Mail size={14} className="shrink-0" aria-hidden /> <span className="truncate">{l.email}</span>
                </a>
              )}
            </div>
          )}
          {(() => {
            // Instagram leads: where they came from and what they told the DM bot (filled by /api/ingest/instagram)
            const ig = (w.raw as { instagram?: { page?: string; reel_keyword?: string; first_comment?: string; answers?: Record<string, string | undefined> | null } }).instagram;
            if (!ig) return null;
            const a = ig.answers ?? {};
            const rows: [string, string | undefined][] = [
              ['Came from', `@${ig.page ?? 'instagram'}${ig.reel_keyword ? ` · reel keyword ${ig.reel_keyword}` : ''}`],
              ['Their comment', ig.first_comment],
              ['Business + city', a.business],
              ['Biggest problem', a.problem],
              ['Enquiries a month', a.volume],
              ['Call back', a.phone],
            ];
            const user = l.name?.replace(/^@/, '');
            return (
              <div className="mt-3 rounded-xl bg-white/70 p-3 text-[13px] ring-1 ring-pink-100">
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                  {rows.filter(([, v]) => v).map(([k, v]) => (
                    <React.Fragment key={k}>
                      <dt className="text-ink-3">{k}</dt>
                      <dd className="text-ink [overflow-wrap:anywhere]">{v}</dd>
                    </React.Fragment>
                  ))}
                </dl>
                {user && (
                  <a href={`https://ig.me/m/${encodeURIComponent(user)}`} target="_blank" rel="noreferrer" className="mt-2 inline-block font-medium text-pink-700 hover:underline">
                    Open the chat in Instagram
                  </a>
                )}
              </div>
            );
          })()}
          {!isPost && (
            <div className="mt-4">
              <LeadActionBar links={l.links} waHref={waHref} emailHref={emailHref} name={name} />
            </div>
          )}
        </div>
        {l.attention && l.lane && (
          <div className={`lane-${l.lane} flex flex-col gap-2.5 border-t border-line ${LANE_WASH[l.lane]} px-4 py-3 sm:flex-row sm:items-center sm:gap-3`}>
            <span className="flex min-w-0 flex-1 items-start gap-2.5 text-[13px] text-ink">
              <span className="pulse-dot mt-1.5 shrink-0" aria-hidden />
              <span>
                <strong className="font-semibold">{l.next?.kind === 'meeting' ? 'You have a call' : LANE_BANNER[l.lane]}.</strong> {l.next?.kind === 'meeting' ? `It starts at ${formatDateTime(l.bookedAt)}.` : l.next ? `Next: ${l.next.label.charAt(0).toLowerCase()}${l.next.label.slice(1)}.` : `${LANE_META[l.lane].when}.`}
                {ready ? (
                  <>
                    {' '}
                    <a href="#reply" className="link whitespace-nowrap font-medium">
                      See the ready reply
                    </a>
                  </>
                ) : (
                  l.next &&
                  !l.next.href.startsWith(`/leads/${l.id}`) && (
                    <>
                      {' '}
                      <Link href={l.next.href} className="link whitespace-nowrap font-medium">
                        Open the conversation
                      </Link>
                    </>
                  )
                )}
              </span>
            </span>
            <FocusActions leadId={l.id} attention={l.attention} tone="plain" />
          </div>
        )}
        {w.suppressed && (
          <div className="flex items-start gap-2 border-t border-red-200 bg-critical-50 px-4 py-2.5 text-[13px] text-ink">
            <ShieldAlert size={16} className="mt-0.5 shrink-0 text-critical" aria-hidden />
            Do not contact: on the suppression list ({w.suppressionReason}).
          </div>
        )}
      </header>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          {suspension && l.attention !== 'reply' && <SuspensionPanel leadId={l.id} name={name} data={suspension} />}
          {ahead.length > 0 && inboundShown.filter((i) => ahead.includes(i)).map((i) => <InboundPanel key={i.id} item={i} />)}
          {/* Their own words. A website form shows its own card below instead. */}
          {((l.replyText && !inboundLatest) || w.sheetReplyNote) && (
            <section className="card p-4 sm:p-5">
              {l.replyText && !inboundLatest && (
                <>
                  <div className="mb-1.5 flex items-baseline justify-between gap-3">
                    <h2 className="text-[14px] font-semibold text-ink">Their words</h2>
                    {l.replyAt && <span className="text-[12px] text-ink-3">{formatDateTime(l.replyAt)}</span>}
                  </div>
                  <p className="rounded-2xl rounded-tl-sm bg-sky-50/70 px-4 py-3 text-[14.5px] leading-relaxed text-ink ring-1 ring-sky-100 [overflow-wrap:anywhere]">{l.replyText === '(media)' ? 'A voice note, picture or file' : l.replyText}</p>
                </>
              )}
              {w.sheetReplyNote && <p className="mt-2 text-[12px] text-ink-3">Sheet note: {w.sheetReplyNote}</p>}
            </section>
          )}
          {inboundShown.filter((i) => !ahead.includes(i)).map((i) => (
            <InboundPanel key={i.id} item={i} />
          ))}
          {(ready || (justAnswered && !w.suppressed && ((inWhatsApp && waWorks) || (inEmail && mailWorks)))) && (
            <section id="reply" className={`card scroll-mt-24 p-4 sm:p-5 ${ready ? 'ring-1 ring-indigo-200' : ''}`} aria-label="Your reply">
              <h2 className="mb-1 flex items-center justify-between gap-2 text-[14px] font-semibold text-ink">
                <span className="flex items-center gap-2">
                  <Sparkles size={16} className="text-indigo-600" aria-hidden />
                  {ready ? (ready.mode === 'checkin' ? 'A check-in, ready for you to check' : 'Reply ready for you to check') : 'Your reply'}
                </span>
                {(inWhatsApp || inEmail) && l.replyHref && (
                  <Link href={l.replyHref} className="link -my-1.5 inline-flex min-h-9 shrink-0 items-center text-[13px] font-medium">
                    Open the chat
                  </Link>
                )}
              </h2>
              {inWhatsApp && waWorks ? (
                <div className="-mx-2 rounded-2xl bg-[#f0f2f5] px-2 py-2">
                  <WaReplyComposer key={l.id} ready={ready} titled session={inWhatsApp.session} chatId={inWhatsApp.chatId} initialKey={randomUUID()} canSend reason={null} />
                </div>
              ) : inEmail && mail && mailWorks ? (
                <ReplyComposer
                  key={l.id}
                  flat
                  ready={ready}
                  thread={inEmail}
                  initialKey={randomUUID()}
                  options={mail.options.map((o) => ({ address: o.address, canSend: o.canSend, reason: o.reason }))}
                  defaultFrom={mail.defaultFrom}
                  defaultTo={mail.defaultTo}
                  subject={mail.subject}
                  warnings={mail.blocked.map((b) => `${b.address} ${b.reason}.`)}
                />
              ) : (
                ready && (
                  <ReadyElsewhere
                    key={l.id}
                    ready={ready}
                    wa={l.replyChannel === 'instagram' || l.replyChannel === 'email' ? null : l.links.wa}
                    email={l.replyChannel === 'instagram' || l.replyChannel === 'whatsapp' ? null : l.email}
                    subject={l.replyChannel === 'email' && mail ? mail.subject : 'Your enquiry'}
                    instagram={l.replyChannel === 'instagram' ? l.replyHref : null}
                  />
                )
              )}
            </section>
          )}

          {suspension && l.attention === 'reply' && <SuspensionPanel leadId={l.id} name={name} data={suspension} />}

          <Panel title="Stage">
            <StagePicker leadId={l.id} stage={l.stage} />
            {w.stageSource === 'sheet' && w.sheetStageText && <p className="mt-1 text-[12px] text-ink-3">Set from the sheet&rsquo;s Lead Stage: &ldquo;{w.sheetStageText}&rdquo;. Picking a stage here takes over.</p>}
            <div className="mt-4 border-t border-line pt-4">
              <ReminderPicker leadId={l.id} current={l.reminderLabel} />
            </div>
          </Panel>

          {!isPost && (
            <Panel>
              <LogCallPanel leadId={l.id} stage={l.stage} />
            </Panel>
          )}

          <Panel title="Activity">
            <NoteComposer leadId={l.id} />
            <div className="mt-5">
              <Timeline items={w.timeline.slice(0, RECENT_ITEMS)} />
              {w.timeline.length > RECENT_ITEMS && (
                <details className="group mt-3">
                  <summary className="btn w-full cursor-pointer list-none justify-center group-open:hidden [&::-webkit-details-marker]:hidden">Show {w.timeline.length - RECENT_ITEMS} older</summary>
                  <Timeline items={w.timeline.slice(RECENT_ITEMS)} />
                </details>
              )}
            </div>
          </Panel>
        </div>

        <aside className="space-y-4">
          <Panel title="Details">
            <dl>
              <Detail label="Website">
                {website && (
                  <a href={website} target="_blank" rel="noopener noreferrer" className="link inline-flex items-center gap-1">
                    {w.website?.replace(/^https?:\/\//i, '').replace(/\/$/, '')} <ExternalLink size={12} aria-hidden />
                  </a>
                )}
              </Detail>
              <Detail label="Location">{[l.city, w.country].filter(Boolean).join(', ')}</Detail>
              <Detail label="Category">{l.category}</Detail>
              <Detail label="Meeting">{w.sheetMeetingTime}</Detail>
              <Detail label="Calls">{l.callCount > 0 ? `${l.callCount}${l.lastCallLabel ? ` · last: ${l.lastCallLabel}` : ''}` : null}</Detail>
              <Detail label="Campaign">
                <Link href={`/campaigns/${l.campaignSlug}`} className="link">
                  {l.campaignName}
                </Link>
              </Detail>
            </dl>
            {w.otherCampaigns.length > 0 && (
              <div className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-[12.5px] text-ink-2">
                Also in:{' '}
                {w.otherCampaigns.map((o, i) => (
                  <span key={o.id}>
                    {i > 0 && ', '}
                    <Link className="link" href={`/leads/${o.id}`}>
                      {o.campaignName}
                    </Link>
                  </span>
                ))}
              </div>
            )}
          </Panel>

          <Panel title="Deal value">
            <DealEditor leadId={l.id} value={l.dealValue} currency={l.dealCurrency} />
          </Panel>

          {/* Leads that came to us have no sheet row and no sends to show. */}
          {(w.sourceName || w.sendsAccepted > 0) && (
            <Fold title="Outreach history and sheet row" hint={`${w.sendsAccepted} ${w.sendsAccepted === 1 ? 'message' : 'messages'} sent${w.firstContactedAt ? `, first on ${formatDate(w.firstContactedAt)}` : ''}`}>
              <Panel>
                <dl>
                  <Detail label="Messages sent">
                    {w.sendsAccepted}
                    {w.followupsAccepted > 0 ? ` (${w.followupsAccepted} follow-up${w.followupsAccepted === 1 ? '' : 's'})` : ''}
                  </Detail>
                  <Detail label="First contacted">{w.firstContactedAt ? formatDate(w.firstContactedAt) : null}</Detail>
                  <Detail label="Last contacted">{l.lastContactedAt ? formatDate(l.lastContactedAt) : null}</Detail>
                  <Detail label="Next follow-up">{w.nextFollowupAt ? formatDate(w.nextFollowupAt) : null}</Detail>
                  <Detail label="Sheet status">{w.sheetStatus}</Detail>
                  <Detail label="Sheet lead stage">{w.sheetStageText}</Detail>
                  <Detail label="Sheet">
                    {w.sourceName &&
                      (w.sourceUrl ? (
                        <a className="link inline-flex items-center gap-1" href={w.sourceUrl} target="_blank" rel="noopener noreferrer">
                          {w.sourceName}
                          {w.rowNumber ? `, row ${w.rowNumber}` : ''} <ExternalLink size={12} aria-hidden />
                        </a>
                      ) : (
                        `${w.sourceName}${w.rowNumber ? `, row ${w.rowNumber}` : ''}`
                      ))}
                  </Detail>
                  {Object.entries(w.raw)
                    .filter(([, v]) => v !== null && v !== undefined && typeof v !== 'object' && String(v).trim() !== '')
                    .map(([k, v]) => (
                      <Detail key={k} label={k}>
                        {String(v).slice(0, 400)}
                      </Detail>
                    ))}
                </dl>
                {!w.presentInSource && <p className="mt-2 text-[12px] text-warn">This row is no longer in the sheet; its history is kept.</p>}
              </Panel>
            </Fold>
          )}
        </aside>
      </div>
    </div>
  );
}
