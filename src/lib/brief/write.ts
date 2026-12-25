// The AI writer: for every lead that needs you, one line on what they want and a reply to check. The text is written
// by the "Reply Writer" workflow in your own n8n with your own OpenAI account; that workflow cannot send anything.
// Runs in the background worker on its own clock, a few leads at a time, most urgent first.
import { one, q } from '../db';
import { env } from '../env';
import { recordIntegrationError, redact, resolveIntegrationErrors } from '../errors';
import { attentionSql, laneOrderSql, MAY_NEED_YOU_SQL } from '../crm/attention';
import { FROM, REPLY_JOIN } from '../crm/queries';
import { fetchJson } from '../sync/http';
import { bridgeConfigured } from '../sync/sheets-sync';
import { asProblem, problemLine } from '../suspension/problem';
import { localDate } from '../time';
import { MEDIA_ONLY, type BriefMode } from './rules';
import { BRIEF_MODE_SQL, BRIEF_REPLY_VALID_SQL, JUST_ANSWERED_SQL, MESSAGE_KEY_SQL } from './sql';
import { briefSettings, type BriefSettings } from './settings';
import { checkBrief, ownWords, quotedPart, scrub, type Checked, type Names } from './text';

const MAX_TRIES = 3; // per message; after that the built-in text stays
const PER_DAY = 100; // background texts a day: a cost and runaway limit, far above a normal day
const PER_DAY_ASKED = 200; // the same limit including "Write another"
const PAUSE_MS = 10 * 60_000; // after n8n or OpenAI did not answer
const SETTLE_SECONDS = 25; // people often send two or three messages in a row

export interface Line {
  from: 'you' | 'them';
  at: string;
  text: string;
}

interface Job {
  id: number;
  key: string;
  mode: BriefMode;
  ch: 'whatsapp' | 'email' | 'instagram' | 'website';
  thread: string | null;
  session: string | null;
  chat: string | null;
  name: string | null;
  category: string | null;
  city: string | null;
  country: string | null;
  waitingSince: Date | null;
  /** The lead's name is a person (they came to you), not a business from a list. */
  isPerson: boolean;
  instagram: { answers?: Record<string, string | undefined> | null } | null;
  suspension: unknown;
}

const JOB_COLS = `l.id, ${MESSAGE_KEY_SQL} as key, ${BRIEF_MODE_SQL} as mode, r.ch, r.thread, r.session, r.chat, l.name, l.category, l.city, l.country,
  coalesce(l.needs_reply_at, r.at) as "waitingSince", (c.channel in ('instagram', 'website', 'booking') or c.config->>'wroteFirst' = 'true') as "isPerson", l.raw->'instagram' as instagram, l.raw->'suspension' as suspension`;

const WRITABLE_SQL = `r.ch in ('whatsapp', 'email', 'instagram', 'website') and not l.suppressed and ${JUST_ANSWERED_SQL} is not true and r.body is distinct from '${MEDIA_ONLY}'
  and (r.ch <> 'email' or exists (select 1 from mail_messages m where m.lead_id = l.id and m.is_outreach_reply and m.sent_at = r.at and nullif(btrim(m.body_text), '') is not null))
  and not exists (select 1 from inbound_messages i where i.lead_id = l.id and i.kind = 'booking' and i.status = 'accepted' and i.starts_at > now() - interval '2 hours')`;

async function dueJobs(limit: number): Promise<Job[]> {
  return q<Job>(
    `select ${JOB_COLS} ${FROM} ${REPLY_JOIN}
      where ${MAY_NEED_YOU_SQL} and ${attentionSql()} is not null and ${WRITABLE_SQL}
        and r.at < now() - interval '${SETTLE_SECONDS} seconds'
        and ${BRIEF_REPLY_VALID_SQL} is not true
        and coalesce(case when b.mode = ${BRIEF_MODE_SQL} then b.tries end, 0) < ${MAX_TRIES}
      order by ${laneOrderSql()} limit $1`,
    [limit],
  );
}

const stamp = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: env.timezone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);

function timeNow(now: Date): string {
  const s = new Intl.DateTimeFormat('en-GB', { timeZone: env.timezone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  return `${s} (${env.timezone === 'Asia/Kolkata' ? 'India' : env.timezone})`;
}

/** The end of the conversation, oldest first, with everything private taken out. */
export async function conversation(job: Job): Promise<{ chat: Line[]; facts: string; names: Names }> {
  const names: Names = { business: job.isPerson ? null : job.name, people: job.isPerson ? [job.name?.replace(/^@/, '') ?? null] : [] };
  let lines: { mine: boolean; at: Date | null; text: string }[] = [];
  let facts = '';
  if (job.ch === 'whatsapp') {
    const rows = await q<{ from_me: boolean; body: string | null; has_media: boolean; sent_at: Date }>(
      `select from_me, body, has_media, sent_at from wa_messages where session = $1 and chat_id = $2 and not is_auto order by sent_at desc limit 12`,
      [job.session, job.chat],
    );
    lines = rows.map((r) => ({ mine: r.from_me, at: r.sent_at, text: r.body?.trim() || (r.has_media ? '(voice note, picture or file)' : '') }));
    const contact = await one<{ name: string | null }>('select name from wa_contacts where chat_id = $1', [job.chat]);
    names.people.push(contact?.name ?? null);
  } else if (job.ch === 'instagram') {
    const rows = await q<{ from_me: boolean; body: string | null; sent_at: Date; username: string }>(
      `select from_me, body, sent_at, username from ig_messages where lead_id = $1 and body is not null order by sent_at desc limit 14`,
      [job.id],
    );
    lines = rows.map((r) => ({ mine: r.from_me, at: r.sent_at, text: r.body ?? '' }));
    names.people.push(rows[0]?.username ?? null);
    const a = job.instagram?.answers ?? {};
    facts = [['Business and city', a.business], ['Biggest problem', a.problem], ['Enquiries a month', a.volume]].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n');
  } else if (job.ch === 'email') {
    // The same email can be in more than one of your mailboxes: once is enough.
    const rows = await q<{ direction: string; body_text: string | null; subject: string | null; sent_at: Date | null; from_name: string | null }>(
      `select * from (select distinct on (coalesce(message_id, 'row:' || id)) direction, body_text, subject, sent_at, from_name
         from mail_messages where thread_key = $1 and kind = 'message' order by coalesce(message_id, 'row:' || id), (body_text is null), id) x
        order by sent_at desc nulls last limit 6`,
      [job.thread],
    );
    lines = rows.map((r) => ({ mine: r.direction === 'outbound', at: r.sent_at, text: ownWords(r.body_text ?? '') || (r.direction === 'inbound' ? (r.subject ?? '') : '') }));
    if (!lines.some((l) => l.mine && l.text)) {
      const quoted = quotedPart([...rows].reverse().find((r) => r.direction === 'inbound' && r.body_text)?.body_text ?? '');
      if (quoted) lines.push({ mine: true, at: null, text: quoted });
    }
    names.people.push(...rows.filter((r) => r.direction === 'inbound').map((r) => r.from_name));
  } else {
    const form = await one<{ title: string | null; body: string | null; details: Record<string, string>; received_at: Date }>(
      `select title, body, details, received_at from inbound_messages where lead_id = $1 and kind = 'form' order by received_at desc limit 1`,
      [job.id],
    );
    if (form) {
      lines = [{ mine: false, at: form.received_at, text: form.body?.trim() || `Filled in the form${form.title ? `: ${form.title}` : ''}` }];
      names.business = form.details.Company ?? null;
      facts = Object.entries(form.details)
        .filter(([k, v]) => v && !/company|page|name|mail|phone|whatsapp|website|reply|dm|city/i.test(k))
        .map(([k, v]) => `${k}: ${v}`)
        .join('\n');
    }
  }
  const problem = asProblem(job.suspension);
  if (problem) {
    facts = [
      `Their Google Ads account is suspended: ${problemLine(problem)}.`,
      problem.more ? `They also said: ${problem.more}.` : '',
      'They posted about it in the Google Ads Community; you asked whether it is still suspended and offered help to recover it.',
      'The next step to offer is a short Google Meet to understand the situation. If they gave a day or time, confirm it and say the Meet link follows.',
      'Never promise that the account comes back, and never talk about other services.',
    ].filter(Boolean).join('\n');
  }
  return {
    names,
    facts: scrub(facts, names).slice(0, 800),
    chat: lines
      .reverse()
      .map((l) => ({ from: l.mine ? ('you' as const) : ('them' as const), at: l.at ? stamp(l.at) : '', text: scrub(l.text, names).slice(0, 1500).trim() }))
      .filter((l) => l.text),
  };
}

/** The writer's webhook lives next to the Data Bridge: same server, same key, its own path. */
export function writerUrl(bridgeUrl: string): string {
  return bridgeUrl.replace(/[^/]+\/?$/, 'outreach-dashboard-reply-writer');
}

interface Answer {
  ok?: boolean;
  error?: string;
  want?: string;
  reply?: string;
  about?: string;
}

async function ask(body: Record<string, unknown>): Promise<Answer> {
  const res = await fetchJson<Answer>(writerUrl(env.bridgeUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Outreach-Bridge-Key': env.bridgeKey },
    body: JSON.stringify(body),
    timeoutMs: 40_000,
    retries: 0,
  });
  if (res.ok !== true) throw new Error(res.error ? `The AI did not answer: ${res.error}` : 'The reply writer gave no answer');
  return res;
}

/** The first "what it knows about you" text. It is kept in n8n, not in this code; a copy is refreshed once a day. */
export async function firstAbout(): Promise<string | null> {
  const row = await one<{ text: string; fresh: boolean }>(`select value->>'text' as text, updated_at > now() - interval '1 day' as fresh from app_state where key = 'brief_about_first'`);
  if (row?.fresh || env.previewMode || !bridgeConfigured()) return row?.text ?? null;
  try {
    const { about } = await ask({ op: 'about' });
    if (!about?.trim()) return row?.text ?? null;
    await q(`insert into app_state (key, value) values ('brief_about_first', $1) on conflict (key) do update set value = excluded.value, updated_at = now()`, [JSON.stringify({ text: about.trim() })]);
    return about.trim();
  } catch (err) {
    if (row) return row.text;
    throw err;
  }
}

/** Counts one text for today; false when the day's limit is reached. */
async function mayWrite(limit: number): Promise<boolean> {
  const row = await one<{ n: number }>(
    `insert into app_state (key, value) values ('brief_usage', jsonb_build_object('day', $1::text, 'n', 1))
     on conflict (key) do update set updated_at = now(), value = case when app_state.value->>'day' = $1::text
       then jsonb_build_object('day', $1::text, 'n', least((app_state.value->>'n')::int + 1, 100000)) else excluded.value end
     returning (value->>'n')::int as n`,
    [localDate()],
  );
  return (row?.n ?? 0) <= limit;
}

async function write(job: Job, s: BriefSettings, about: string, avoid = ''): Promise<Checked> {
  const { chat, facts, names } = await conversation(job);
  if (!chat.some((l) => l.from === 'them')) return { want: null, reply: null, problem: 'nothing to read' };
  const now = new Date();
  const a = await ask({
    op: 'write',
    channel: job.ch,
    mode: job.mode,
    now: timeNow(now),
    category: job.category ?? '',
    place: [job.city, job.country].filter(Boolean).join(', '),
    facts,
    waitedDays: job.mode === 'reply' && job.waitingSince ? Math.floor((now.getTime() - job.waitingSince.getTime()) / 86_400_000) : 0,
    about,
    me: s.me,
    avoid: scrub(avoid, names).slice(0, 1500),
    chat,
  });
  return checkBrief({ want: String(a.want ?? ''), reply: String(a.reply ?? '') }, { names, channel: job.ch, about: `${about}\n${s.me}`, chat: [...chat.map((l) => l.text), facts].join('\n') });
}

/** No reply: one more try is used up for this message. */
async function save(job: Pick<Job, 'id' | 'key' | 'mode'>, r: { want: string | null; reply: string | null }): Promise<void> {
  await q(
    `insert into lead_briefs (lead_id, message_key, mode, want, reply, tries, written_at)
     select $1::bigint, $2, $3, $4, $5::text, case when $5::text is null then 1 else 0 end, case when $5::text is null then null else now() end
      where exists (select 1 from leads where id = $1::bigint)
     on conflict (lead_id) do update set
       message_key = excluded.message_key, mode = excluded.mode, reply = excluded.reply, written_at = excluded.written_at, updated_at = now(),
       want = coalesce(excluded.want, case when lead_briefs.message_key = excluded.message_key then lead_briefs.want end),
       tries = case when excluded.reply is null and lead_briefs.message_key = excluded.message_key and lead_briefs.mode = excluded.mode then lead_briefs.tries + 1 else excluded.tries end`,
    [job.id, job.key, job.mode, r.want, r.reply],
  );
}

let pausedUntil = 0;
let broken = true; // also closes a problem left open by an earlier start

/** For tests. */
export function resetWriter(): void {
  pausedUntil = 0;
  broken = true;
}

/** One round: writes for at most `limit` leads. Never throws for one lead; stops for a while when n8n or OpenAI is down. */
export async function runBriefs(limit = 5): Promise<{ written: number; notes: string[] }> {
  const out = { written: 0, notes: [] as string[] };
  if (env.previewMode || !bridgeConfigured() || Date.now() < pausedUntil) return out;
  const s = await briefSettings();
  if (!s.on) return out;
  const jobs = await dueJobs(limit);
  if (jobs.length === 0) return out;
  let job: Job | null = null;
  try {
    const about = s.about ?? (await firstAbout()) ?? '';
    for (job of jobs) {
      if (!(await mayWrite(PER_DAY))) {
        out.notes.push('daily limit reached');
        break;
      }
      const r = await write(job, s, about);
      await save(job, r);
      if (r.reply) out.written++;
      else out.notes.push(`lead ${job.id}: ${r.problem}`);
    }
    if (broken) await resolveIntegrationErrors('reply-writer');
    broken = false;
  } catch (err) {
    pausedUntil = Date.now() + PAUSE_MS;
    broken = true;
    // Counts as a try, so one message the AI refuses cannot hold up the others for ever.
    if (job) await save(job, { want: null, reply: null }).catch(() => undefined);
    out.notes.push('paused for 10 minutes');
    await recordIntegrationError('reply-writer', `Ready replies: ${redact((err as Error).message).slice(0, 200)}. The built-in replies are used until it works again.`, {}, 'warning');
  }
  return out;
}

/** "Write another" for one lead. Null: the AI is off or did not manage, so the built-in texts are used. */
export async function writeAnother(leadId: number, avoid: string): Promise<string | null> {
  if (env.previewMode || !bridgeConfigured()) return null;
  const s = await briefSettings();
  if (!s.on) return null;
  const job = await one<Job>(`select ${JOB_COLS} ${FROM} ${REPLY_JOIN} where l.id = $1 and ${attentionSql()} is not null and ${WRITABLE_SQL}`, [leadId]);
  if (!job || !(await mayWrite(PER_DAY_ASKED))) return null;
  try {
    const r = await write(job, s, s.about ?? (await firstAbout()) ?? '', avoid);
    if (r.reply) await save(job, r);
    return r.reply;
  } catch {
    return null;
  }
}
