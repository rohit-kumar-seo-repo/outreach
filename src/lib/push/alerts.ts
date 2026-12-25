// Which leads buzz the phone, and when. Rules (docs/ALERTS.md):
//   - a lead to answer now (website form, anyone asking for a call, a yes to a WhatsApp pitch, somebody new asking about
//     your work on WhatsApp) buzzes once, right away, unless you already opened it;
//   - if you have not opened it 15 minutes later, it buzzes one more time, then never again;
//   - a newly booked call buzzes once, and again shortly before it starts;
//   - in quiet hours nothing buzzes except a booked call about to start; the rest arrives as one message after.
//   - the same new leads and bookings also go to your own WhatsApp once, unless one of your n8n workflows
//     already sends you that one there;
//   - at 8:30 one message says who needs you today (./morning.ts).
// Everything else (price questions, radar posts, reminders) only shows as the number on the app icon.
import { CALL_SOON_MINUTES, laneSql, todoCountSql } from '@/lib/crm/attention';
import { one, q, withAdvisoryLock } from '@/lib/db';
import { env } from '@/lib/env';
import { morningMessage } from './morning';
import { WROTE_FIRST } from '@/lib/whatsapp/first-contact';
import { ownWhatsApp, sendToMe } from './own-whatsapp';
import { deviceCount, sendPush } from './send';
import { isQuiet, pushSettings, type PushSettings } from './settings';

export const REPEAT_MINUTES = 15;
/** Anything older than this when alerts could first go out is left to the Today list. */
export const STALE_HOURS = 16;

/** WhatsApp did not take a message: leave it alone this long before trying again. */
const WHATSAPP_PAUSE_MS = 5 * 60_000;
/** Forms whose n8n workflow already WhatsApps you every enquiry (see docs/ALERTS.md). */
const FORMS_ALREADY_ON_WHATSAPP = ['rkdigitalmedia.in', 'Builders landing page'];
/** …and campaigns whose reply workflow WhatsApps you when a lead turns hot. */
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

async function add(now: Date, key: string, kind: 'lead' | 'booked' | 'starting', leadId: number, title: string, body: string, whatsapp: 'skipped' | null = null): Promise<void> {
  await q(
    `insert into lead_alerts (dedupe_key, kind, lead_id, title, body, url, created_at, whatsapp) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (dedupe_key) do nothing`,
    [key, kind, leadId, clip(title, 90), clip(body, 220), `/leads/${leadId}`, now, whatsapp],
  );
}

/** Notes every event that deserves a buzz. Each has its own key, so running this again adds nothing. */
async function collect(now: Date): Promise<void> {
  const leads = await q<{ id: number; name: string | null; at: Date; category: string | null; form: { source: string; title: string | null; body: string | null } | null; intent: string | null; campaign: string; slug: string; said: string | null; onOwnNumber: boolean }>(
    `select l.id, l.name, l.needs_reply_at as at, l.category, l.reply_intent as intent, c.name as campaign, c.slug,
            (select w.body from wa_messages w where w.lead_id = l.id and not w.from_me and w.sent_at = l.needs_reply_at limit 1) as said,
            -- they wrote to the very number your copies go to: that phone has the message already
            exists (select 1 from wa_messages w join wa_sessions s on s.name = w.session
                     where w.lead_id = l.id and not w.from_me and w.sent_at = l.needs_reply_at
                       and split_part(s.phone, ':', 1) || '@c.us' = (select value->>'chatId' from app_state where key = 'own_whatsapp')) as "onOwnNumber",
            (select json_build_object('source', i.source, 'title', i.title, 'body', i.body) from inbound_messages i
              where i.lead_id = l.id and i.kind = 'form' and i.needs_you and i.received_at >= l.needs_reply_at order by i.received_at desc limit 1) as form
       from leads l join campaigns c on c.id = l.campaign_id
      where l.needs_reply_at > $1::timestamptz - interval '${STALE_HOURS} hours' and l.last_reply_at is not null and ${laneSql()} = 'now'
        and (l.seen_at is null or l.seen_at < l.needs_reply_at)
        -- a form sent in two steps, or a second message minutes later, is still the same buzz
        and not exists (select 1 from lead_alerts a where a.lead_id = l.id and a.kind = 'lead' and a.closed is null and a.created_at > $1::timestamptz - interval '30 minutes')`,
    [now],
  );
  for (const l of leads) {
    const who = l.name ?? 'Someone';
    const wantsCall = l.intent === 'callback';
    const covered = l.onOwnNumber || (l.form ? FORMS_ALREADY_ON_WHATSAPP.includes(l.form.source) : CAMPAIGNS_ALREADY_ON_WHATSAPP.includes(l.slug)) ? 'skipped' : null;
    if (l.form) await add(now, `lead:${l.id}:${l.at.getTime()}`, 'lead', l.id, wantsCall ? `Website lead, wants a call: ${who}` : `New website lead: ${who}`, [l.form.body ? `“${clip(l.form.body.replace(/\s+/g, ' '), 140)}”` : l.form.title ? `Wants: ${l.form.title}` : '', l.form.source].filter(Boolean).join(' · '), covered);
    else await add(now, `lead:${l.id}:${l.at.getTime()}`, 'lead', l.id, `${wantsCall ? 'Asked for a call' : l.slug === WROTE_FIRST ? 'Wrote to you on WhatsApp' : 'Said yes'}: ${who}`, [l.said ? `“${clip(l.said.replace(/\s+/g, ' '), 120)}”` : '', l.slug === WROTE_FIRST && !wantsCall ? '' : l.campaign].filter(Boolean).join(' · '), covered);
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
    if (mins <= CALL_SOON_MINUTES) await add(now, `starting:${c.ext}:${c.startsAt.getTime()}`, 'starting', c.leadId, `Call at ${clock(c.startsAt)}: ${who}`, `${c.title ?? 'Booked call'}. Tap for the meeting link.`, 'skipped');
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
  /** still waiting on you, and still an answer-now lead */
  live: boolean;
  seen: boolean;
}

const OPEN_COLS = `a.id, a.kind, a.title, a.body, a.url, a.lead_id as "leadId",
  coalesce(${laneSql()} = 'now', false) as live, coalesce(l.seen_at > coalesce(a.sent_at, a.created_at), false) as seen`;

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
