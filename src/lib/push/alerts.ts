// Which leads buzz the phone, and when. Rules (docs/ALERTS.md, shown to you as ALERT_PLAN in ./words.ts):
//   - a lead to answer now (website form, anyone asking for a call, a yes to a WhatsApp pitch, a suspension lead who says
//     something, somebody new asking about your work on WhatsApp) buzzes once, right away, unless you already opened it;
//   - one buzz per lead until you answer: more messages in the next hours stay quiet, unless they ask for a call;
//   - if you neither opened nor answered it 15 minutes later, it buzzes one more time, then never again;
//   - while you are chatting with them (you typed something in the last hour) your phone shows the message anyway: one
//     buzz only if it still waits for you after 15 minutes;
//   - a newly booked call buzzes once, and again shortly before it starts;
//   - in quiet hours nothing buzzes except a booked call about to start; the rest arrives as one message after.
//   - the same new leads and bookings also go to your own WhatsApp once, unless one of your n8n workflows
//     already sends you that one there;
//   - at 8:30 one message says who needs you today (./morning.ts).
// Everything else (a hello, an "ok", price questions, radar posts, reminders) only shows as the number on the app icon.
import { CALL_SOON_MINUTES, LAST_TOUCH_SQL, laneSql, todoCountSql } from '@/lib/crm/attention';
import { emailIntentSql, stripQuoted, waIntentSql } from '@/lib/crm/intent';
import { one, q, withAdvisoryLock } from '@/lib/db';
import { env } from '@/lib/env';
import { morningMessage } from './morning';
import { WROTE_FIRST } from '@/lib/whatsapp/first-contact';
import { ownWhatsApp, sendToMe } from './own-whatsapp';
import { deviceCount, sendPush } from './send';
import { isQuiet, pushSettings, type PushSettings } from './settings';
import { whatHappened } from './words';

export const REPEAT_MINUTES = 15;
/** After a buzz, more messages from the same lead stay quiet this long, or until you answer. */
const QUIET_AFTER_HOURS = 3;
/** You typed to them this recently: you are in the chat. */
const CHATTING_MINUTES = 60;
/** Anything older than this when alerts could first go out is left to the Today list. */
export const STALE_HOURS = 16;

/** WhatsApp did not take a message: leave it alone this long before trying again. */
const WHATSAPP_PAUSE_MS = 5 * 60_000;
/** Forms whose n8n workflow already WhatsApps you every enquiry (see docs/ALERTS.md). */
const FORMS_ALREADY_ON_WHATSAPP = ['rkdigitalmedia.in', 'Builders landing page'];
/** …and campaigns whose reply workflow WhatsApps you when a lead turns hot. Suspension leads: only the phone alert, as you asked. */
const CAMPAIGNS_ALREADY_ON_WHATSAPP = ['wa-india-gads', 'ig-rohit-kumar-seo', 'ig-ai-automation', 'wa-suspension-leads'];

const clip = (v: string, n: number) => (v.length > n ? `${v.slice(0, n - 1).trimEnd()}…` : v);

/** The number on the app icon: everyone in Now and Today (same as the Today badge). */
export async function badgeCount(): Promise<number> {
  return (await one<{ n: number }>(todoCountSql()))?.n ?? 0;
}

function clock(d: Date): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: env.timezone, hour: 'numeric', minute: '2-digit', hour12: true }).format(d);
}
function day(d: Date): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: env.timezone, weekday: 'short', day: 'numeric', month: 'short' }).format(d);
}

interface Extra {
  whatsapp?: 'skipped' | null;
  wantsCall?: boolean;
  /** No second buzz for this one. */
  once?: boolean;
}

async function add(now: Date, key: string, kind: 'lead' | 'booked' | 'starting', leadId: number, title: string, body: string, x: Extra = {}): Promise<void> {
  const row = await one(
    `insert into lead_alerts (dedupe_key, kind, lead_id, title, body, url, created_at, whatsapp, wants_call, repeat_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict (dedupe_key) do nothing returning id`,
    [key, kind, leadId, clip(title, 90), clip(body, 220), `/leads/${leadId}`, now, x.whatsapp ?? null, !!x.wantsCall, x.once ? now : null],
  );
  // One that never went out (quiet hours) and is about the same lead says less than this one.
  if (row && kind === 'lead') await q(`update lead_alerts set closed = 'replaced' where lead_id = $1 and kind = 'lead' and closed is null and sent_at is null and dedupe_key <> $2`, [leadId, key]);
}

/** Notes every event that deserves a buzz. Each has its own key, so running this again adds nothing. */
async function collect(now: Date): Promise<void> {
  const leads = await q<{
    id: number;
    name: string | null;
    at: Date;
    form: { source: string; title: string | null; body: string | null } | null;
    intent: string | null;
    campaign: string;
    slug: string;
    said: string | null;
    hasMedia: boolean;
    answeredBefore: boolean;
    onOwnNumber: boolean;
    chatting: boolean;
    buzzed: boolean;
    buzzedForCall: boolean;
  }>(
    `select l.id, l.name, l.real_reply_at as at, coalesce(w.intent, m.intent, l.reply_intent) as intent, c.name as campaign, c.slug,
            coalesce(w.body, m.body) as said, coalesce(w.has_media, false) as "hasMedia", l.last_outbound_at is not null as "answeredBefore",
            -- they wrote to the very number your copies go to: that phone has the message already
            coalesce((select split_part(s.phone, ':', 1) || '@c.us' = (select value->>'chatId' from app_state where key = 'own_whatsapp') from wa_sessions s where s.name = w.session), false) as "onOwnNumber",
            exists (select 1 from wa_messages o where o.lead_id = l.id and o.from_me and o.typed and o.sent_at <= l.real_reply_at
                     and o.sent_at > l.real_reply_at - interval '${CHATTING_MINUTES} minutes') as chatting,
            coalesce(b.buzzed, false) as buzzed, coalesce(b.for_call, false) as "buzzedForCall",
            (select json_build_object('source', i.source, 'title', i.title, 'body', i.body) from inbound_messages i
              where i.lead_id = l.id and i.kind = 'form' and i.needs_you and i.received_at >= l.needs_reply_at order by i.received_at desc limit 1) as form
       from leads l join campaigns c on c.id = l.campaign_id
       left join lateral (select x.body, x.has_media, x.session, ${waIntentSql('x')} as intent from wa_messages x
                           where x.lead_id = l.id and not x.from_me and x.sent_at = l.real_reply_at order by x.id desc limit 1) w on true
       left join lateral (select left(x.body_text, 2000) as body, ${emailIntentSql('x')} as intent from mail_messages x
                           where x.lead_id = l.id and x.is_outreach_reply and x.sent_at = l.real_reply_at limit 1) m on true
       -- your phone already told you about this lead, and you have not answered since
       left join lateral (select true as buzzed, bool_or(a.wants_call) as for_call from lead_alerts a
                           where a.lead_id = l.id and a.kind = 'lead' and a.created_at > ${LAST_TOUCH_SQL}
                             and a.created_at > l.real_reply_at - interval '${QUIET_AFTER_HOURS} hours' having count(*) > 0) b on true
      where l.real_reply_at > $1::timestamptz - interval '${STALE_HOURS} hours' and l.real_reply_at > ${LAST_TOUCH_SQL}
        and l.last_reply_at is not null and ${laneSql()} = 'now'
        and (l.seen_at is null or l.seen_at < l.real_reply_at)`,
    [now],
  );
  for (const l of leads) {
    const who = l.name ?? 'Someone';
    const wantsCall = l.intent === 'callback';
    if (l.buzzed && (l.form || !wantsCall || l.buzzedForCall)) continue;
    // Mid-conversation you see their message come in: only remind you if it is still open a while later.
    if (l.chatting && now.getTime() - l.at.getTime() < REPEAT_MINUTES * 60_000) continue;
    const covered = l.chatting || l.onOwnNumber || (l.form ? FORMS_ALREADY_ON_WHATSAPP.includes(l.form.source) : CAMPAIGNS_ALREADY_ON_WHATSAPP.includes(l.slug));
    const extra: Extra = { whatsapp: covered ? 'skipped' : null, wantsCall, once: l.chatting };
    const key = `lead:${l.id}:${l.at.getTime()}`;
    if (l.form) {
      const wants = l.form.body ? `“${clip(l.form.body.replace(/\s+/g, ' '), 140)}”` : l.form.title ? `Wants: ${l.form.title}` : '';
      await add(now, key, 'lead', l.id, wantsCall ? `Website lead, wants a call: ${who}` : `New website lead: ${who}`, [wants, l.form.source].filter(Boolean).join(' · '), extra);
      continue;
    }
    const said = stripQuoted(l.said ?? '').replace(/\s+/g, ' ').trim();
    const wroteFirst = l.slug === WROTE_FIRST && !l.answeredBefore && !wantsCall;
    const title = l.chatting ? 'Waiting for your answer' : wroteFirst ? 'Wrote to you on WhatsApp' : whatHappened({ intent: l.intent, said, hasMedia: l.hasMedia });
    await add(now, key, 'lead', l.id, `${title}: ${who}`, [said ? `“${clip(said, 120)}”` : '', l.slug === WROTE_FIRST && !wantsCall ? '' : l.campaign].filter(Boolean).join(' · '), extra);
  }
  const calls = await q<{ ext: string; leadId: number; name: string | null; title: string | null; startsAt: Date; bookedAt: Date }>(
    `select i.ext_id as ext, i.lead_id as "leadId", l.name, i.title, i.starts_at as "startsAt", i.received_at as "bookedAt"
       from inbound_messages i join leads l on l.id = i.lead_id
      where i.kind = 'booking' and i.status = 'accepted' and i.starts_at > $1::timestamptz and l.removed_at is null
        and (i.received_at > $1::timestamptz - interval '${STALE_HOURS} hours' or i.starts_at <= $1::timestamptz + interval '${CALL_SOON_MINUTES} minutes')`,
    [now],
  );
  for (const c of calls) {
    const who = c.name ?? 'Someone';
    const mins = Math.round((c.startsAt.getTime() - now.getTime()) / 60000);
    if (mins <= CALL_SOON_MINUTES) await add(now, `starting:${c.ext}:${c.startsAt.getTime()}`, 'starting', c.leadId, `Call at ${clock(c.startsAt)}: ${who}`, `${c.title ?? 'Booked call'}. Tap for the meeting link.`, { whatsapp: 'skipped' });
    else if (now.getTime() - c.bookedAt.getTime() < STALE_HOURS * 3600_000) await add(now, `booked:${c.ext}:${c.startsAt.getTime()}`, 'booked', c.leadId, `Call booked: ${who}`, `${day(c.startsAt)}, ${clock(c.startsAt)}. ${c.title ?? ''}`.trim());
  }
}

interface Open {
  id: number;
  kind: 'lead' | 'booked' | 'starting';
  title: string;
  body: string;
  url: string;
  leadId: number;
  /** still an answer-now lead, and you have not answered since this alert */
  live: boolean;
  seen: boolean;
}

const OPEN_COLS = `a.id, a.kind, a.title, a.body, a.url, a.lead_id as "leadId",
  coalesce(${laneSql()} = 'now' and ${LAST_TOUCH_SQL} <= a.created_at, false) as live, coalesce(l.seen_at > coalesce(a.sent_at, a.created_at), false) as seen`;

async function phoneAlerts(now: Date, s: PushSettings, quiet: boolean, badge: number): Promise<number> {
  let sent = 0;
  const pending = await q<Open>(`select ${OPEN_COLS} from lead_alerts a join leads l on l.id = a.lead_id where a.closed is null and a.sent_at is null order by a.created_at`);
  const ready: Open[] = [];
  for (const a of pending) {
    if (a.kind === 'lead' && (!a.live || a.seen)) await q(`update lead_alerts set closed = 'handled' where id = $1`, [a.id]);
    else if (!quiet || a.kind === 'starting') ready.push(a);
  }
  // Several at once (after the night): one message, not a row of buzzes. Calls about to start always go alone.
  const together = ready.filter((a) => a.kind !== 'starting');
  const batches = together.length > 1 ? [together, ...ready.filter((a) => a.kind === 'starting').map((a) => [a])] : ready.map((a) => [a]);
  for (const b of batches) {
    const msg =
      b.length === 1
        ? { title: b[0].title, body: b[0].body, url: b[0].url, tag: `lead-${b[0].leadId}` }
        : { title: `${b.length} new: ${clip(b.map((a) => a.title.split(': ')[1] ?? a.title).join(', '), 70)}`, body: 'They came in while your phone was quiet. Tap to see who to call first.', url: '/', tag: 'lead-batch' };
    if ((await sendPush({ ...msg, badge })) > 0) {
      await q(`update lead_alerts set sent_at = $2 where id = any($1)`, [b.map((a) => a.id), now]);
      sent += 1;
    }
  }
  if (!s.repeat || quiet) return sent;
  const again = await q<Open>(
    `select ${OPEN_COLS} from lead_alerts a join leads l on l.id = a.lead_id
      where a.kind = 'lead' and a.closed is null and a.repeat_at is null
        and a.sent_at <= $1::timestamptz - interval '${REPEAT_MINUTES} minutes' and a.sent_at > $1::timestamptz - interval '3 hours'`,
    [now],
  );
  for (const a of again) {
    if (!a.live || a.seen) await q(`update lead_alerts set closed = 'handled' where id = $1`, [a.id]);
    else if ((await sendPush({ title: `Still waiting: ${a.title.split(': ')[1] ?? a.title}`, body: a.body, url: a.url, tag: `lead-${a.leadId}`, badge })) > 0) {
      await q('update lead_alerts set repeat_at = $2 where id = $1', [a.id, now]);
      sent += 1;
    }
  }
  return sent;
}

let whatsappPausedUntil = 0;

/** The same new leads and bookings, once, on your own WhatsApp. Needs no phone alerts. */
async function whatsappAlerts(now: Date, s: PushSettings, quiet: boolean): Promise<number> {
  // Off, no number yet, or already dealt with: decided now, so switching it on later never sends old ones.
  const on = s.whatsapp && !!(await ownWhatsApp());
  await q(`update lead_alerts set whatsapp = 'skipped' where whatsapp is null and (not $1::boolean or closed is not null)`, [on]);
  if (!on || quiet || now.getTime() < whatsappPausedUntil) return 0;
  const pending = await q<Open>(`select ${OPEN_COLS} from lead_alerts a join leads l on l.id = a.lead_id where a.whatsapp is null order by a.created_at`);
  const gone = pending.filter((a) => a.kind === 'lead' && (!a.live || a.seen));
  if (gone.length) await q(`update lead_alerts set whatsapp = 'skipped' where id = any($1)`, [gone.map((a) => a.id)]);
  const ready = pending.filter((a) => !gone.includes(a));
  if (ready.length === 0) return 0;
  const text =
    ready.length === 1
      ? `*${ready[0].title}*\n${ready[0].body}\n\nOpen: ${env.publicUrl}${ready[0].url}`
      : `*${ready.length} new leads*\n${ready.slice(0, 10).map((a) => `• ${a.title}`).join('\n')}${ready.length > 10 ? `\n…and ${ready.length - 10} more` : ''}\n\nOpen: ${env.publicUrl}/`;
  const { result } = await sendToMe(text);
  if (result === 'failed') {
    whatsappPausedUntil = now.getTime() + WHATSAPP_PAUSE_MS;
    return 0;
  }
  await q(`update lead_alerts set whatsapp = 'sent' where id = any($1)`, [ready.map((a) => a.id)]);
  return 1;
}

/** Collects and sends. Safe to call often and from both the app and the worker. */
export async function runLeadAlerts(now = new Date()): Promise<{ sent: number }> {
  const res = await withAdvisoryLock('lead-alerts', async () => {
    const s = await pushSettings();
    const quiet = isQuiet(s, now);
    let sent = 0;
    await collect(now);
    // With no device (or alerts off) nothing can go out: let old ones lapse so turning alerts on never floods you.
    await q(`update lead_alerts set closed = 'expired' where closed is null and sent_at is null and (created_at < $1::timestamptz - interval '${STALE_HOURS} hours' or kind = 'starting' and created_at < $1::timestamptz - interval '${CALL_SOON_MINUTES} minutes')`, [now]);
    if ((await deviceCount()) > 0) {
      const badge = await badgeCount();
      if (s.now) sent += await phoneAlerts(now, s, quiet, badge);
      sent += await morningMessage(now, s, badge);
    }
    return sent + (await whatsappAlerts(now, s, quiet));
  });
  return { sent: res === 'locked' ? 0 : res };
}
