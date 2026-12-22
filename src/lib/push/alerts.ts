// Which leads buzz the phone, and when. Rules (docs/ALERTS.md):
//   - a lead to answer now (website form, or anyone asking for a call) buzzes once, right away;
//   - if you have not opened it 15 minutes later, it buzzes one more time, then never again;
//   - a newly booked call buzzes once, and again shortly before it starts;
//   - in quiet hours nothing buzzes except a booked call about to start; the rest arrives as one message after.
// Everything else (price questions, radar posts, reminders) only shows as the number on the app icon.
import { attentionSql } from '@/lib/crm/attention';
import { one, q, withAdvisoryLock } from '@/lib/db';
import { env } from '@/lib/env';
import { URGENCY_SQL } from '@/lib/inbound/sql';
import { deviceCount, sendPush } from './send';
import { isQuiet, pushSettings } from './settings';

export const REPEAT_MINUTES = 15;
export const CALL_SOON_MINUTES = 15;
/** Anything older than this when alerts could first go out is left to the Today list. */
export const STALE_HOURS = 16;

const clip = (v: string, n: number) => (v.length > n ? `${v.slice(0, n - 1).trimEnd()}…` : v);

/** The number on the app icon: people waiting on you plus reminders due (same as the Today badge). */
export async function badgeCount(): Promise<number> {
  return (await one<{ n: number }>(`select count(*)::int as n from leads l where (l.last_reply_at is not null or l.manual_followup_at is not null) and ${attentionSql()} in ('reply', 'due')`))?.n ?? 0;
}

function clock(d: Date): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: env.timezone, hour: 'numeric', minute: '2-digit', hour12: true }).format(d);
}
function day(d: Date): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: env.timezone, weekday: 'short', day: 'numeric', month: 'short' }).format(d);
}

async function add(now: Date, key: string, kind: 'lead' | 'booked' | 'starting', leadId: number, title: string, body: string): Promise<void> {
  await q(
    `insert into lead_alerts (dedupe_key, kind, lead_id, title, body, url, created_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict (dedupe_key) do nothing`,
    [key, kind, leadId, clip(title, 90), clip(body, 220), `/leads/${leadId}`, now],
  );
}

/** Notes every event that deserves a buzz. Each has its own key, so running this again adds nothing. */
async function collect(now: Date): Promise<void> {
  const leads = await q<{ id: number; name: string | null; at: Date; category: string | null; form: { source: string; title: string | null; body: string | null } | null; intent: string | null; campaign: string }>(
    `select l.id, l.name, l.needs_reply_at as at, l.category, l.reply_intent as intent, c.name as campaign,
            (select json_build_object('source', i.source, 'title', i.title, 'body', i.body) from inbound_messages i
              where i.lead_id = l.id and i.kind = 'form' and i.needs_you and i.received_at >= l.needs_reply_at order by i.received_at desc limit 1) as form
       from leads l join campaigns c on c.id = l.campaign_id
      where l.needs_reply_at > $1::timestamptz - interval '${STALE_HOURS} hours' and ${attentionSql()} = 'reply' and ${URGENCY_SQL} = 'now'
        -- a form sent in two steps, or a second message minutes later, is still the same buzz
        and not exists (select 1 from lead_alerts a where a.lead_id = l.id and a.kind = 'lead' and a.closed is null and a.created_at > $1::timestamptz - interval '30 minutes')`,
    [now],
  );
  for (const l of leads) {
    const who = l.name ?? 'Someone';
    const wantsCall = l.intent === 'callback';
    if (l.form) await add(now, `lead:${l.id}:${l.at.getTime()}`, 'lead', l.id, wantsCall ? `Website lead, wants a call: ${who}` : `New website lead: ${who}`, [l.form.body ? `“${clip(l.form.body.replace(/\s+/g, ' '), 140)}”` : l.form.title ? `Wants: ${l.form.title}` : '', l.form.source].filter(Boolean).join(' · '));
    else await add(now, `lead:${l.id}:${l.at.getTime()}`, 'lead', l.id, `Asked for a call: ${who}`, `Replied to ${l.campaign}. Tap to call.`);
  }
  const calls = await q<{ ext: string; leadId: number; name: string | null; title: string | null; startsAt: Date; bookedAt: Date }>(
    `select i.ext_id as ext, i.lead_id as "leadId", l.name, i.title, i.starts_at as "startsAt", i.received_at as "bookedAt"
       from inbound_messages i join leads l on l.id = i.lead_id
      where i.kind = 'booking' and i.status = 'accepted' and i.starts_at > $1::timestamptz
        and (i.received_at > $1::timestamptz - interval '${STALE_HOURS} hours' or i.starts_at <= $1::timestamptz + interval '${CALL_SOON_MINUTES} minutes')`,
    [now],
  );
  for (const c of calls) {
    const who = c.name ?? 'Someone';
    const mins = Math.round((c.startsAt.getTime() - now.getTime()) / 60000);
    if (mins <= CALL_SOON_MINUTES) await add(now, `starting:${c.ext}:${c.startsAt.getTime()}`, 'starting', c.leadId, `Call at ${clock(c.startsAt)}: ${who}`, `${c.title ?? 'Booked call'}. Tap for the meeting link.`);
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
  coalesce(${attentionSql()} = 'reply', false) as live, coalesce(l.seen_at > coalesce(a.sent_at, a.created_at), false) as seen`;

/** Collects and sends. Safe to call often and from both the app and the worker. */
export async function runLeadAlerts(now = new Date()): Promise<{ sent: number }> {
  const res = await withAdvisoryLock('lead-alerts', async () => {
    const s = await pushSettings();
    let sent = 0;
    await collect(now);
    // With no device (or alerts off) nothing can go out: let old ones lapse so turning alerts on never floods you.
    await q(`update lead_alerts set closed = 'expired' where closed is null and sent_at is null and (created_at < $1::timestamptz - interval '${STALE_HOURS} hours' or kind = 'starting' and created_at < $1::timestamptz - interval '${CALL_SOON_MINUTES} minutes')`, [now]);
    if (!s.now || (await deviceCount()) === 0) return sent;
    const quiet = isQuiet(s, now);

    const pending = await q<Open>(`select ${OPEN_COLS} from lead_alerts a join leads l on l.id = a.lead_id where a.closed is null and a.sent_at is null order by a.created_at`);
    const ready: Open[] = [];
    for (const a of pending) {
      if (a.kind === 'lead' && (!a.live || a.seen)) await q(`update lead_alerts set closed = 'handled' where id = $1`, [a.id]);
      else if (!quiet || a.kind === 'starting') ready.push(a);
    }
    const badge = await badgeCount();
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

    if (s.repeat && !quiet) {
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
    }
    return sent;
  });
  return { sent: res === 'locked' ? 0 : res };
}
