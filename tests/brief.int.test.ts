// Ready replies from the first message to the send button, against a real Postgres (set TEST_DATABASE_URL; skipped
// otherwise). The AI is a stand-in: what it is asked, and what is done with its answer, is what counts here.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth/session', () => ({
  assertSameOrigin: async () => undefined,
  requireSession: async () => ({ email: 'owner@example.com' }),
}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));

const TEST_DB = process.env.TEST_DATABASE_URL;
const d = TEST_DB ? describe : describe.skip;
const CHAT = '919800000001@c.us';

interface Asked {
  op: string;
  channel: string;
  mode: string;
  about: string;
  me: string;
  avoid: string;
  category: string;
  place: string;
  facts: string;
  waitedDays: number;
  chat: { from: string; at: string; text: string }[];
}

d('ready replies', () => {
  let db: typeof import('@/lib/db');
  let asked: Asked[] = [];
  let answer: (a: Asked) => Response | object;
  let sentTo: string[] = [];
  let n = 0;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.APP_TIMEZONE = 'Asia/Kolkata';
    db = await import('@/lib/db');
    await db.q('drop schema public cascade');
    await db.q('create schema public');
    await (await import('@/lib/migrate')).migrate(() => undefined);
    await (await import('@/lib/registry/sync')).syncRegistry();
  });
  beforeEach(async () => {
    asked = [];
    sentTo = [];
    answer = () => ({ ok: true, want: 'Wants the monthly price', reply: 'Sure. What is your monthly ad budget?' });
    vi.stubEnv('N8N_BRIDGE_URL', 'http://n8n.test/webhook/outreach-dashboard-bridge');
    vi.stubEnv('N8N_BRIDGE_KEY', 'bridge-test');
    vi.stubEnv('WAHA_BASE_URL', 'http://waha.test');
    vi.stubEnv('WAHA_API_KEY', 'waha-test');
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/outreach-dashboard-reply-writer')) {
        expect((init!.headers as Record<string, string>)['X-Outreach-Bridge-Key']).toBe('bridge-test');
        const body = JSON.parse(String(init!.body)) as Asked;
        if (body.op === 'about') return json({ ok: true, about: 'I am Sam Test. I help local businesses. My website is https://example.org.' });
        asked.push(body);
        const a = answer(body);
        return a instanceof Response ? a : json(a);
      }
      if (u.pathname === '/api/sendText') return sentTo.push(JSON.parse(String(init!.body)).chatId), json({ id: 'true_x_OUT1' });
      return json({ error: 'not mocked' }, 404);
    });
    await db.q('truncate leads, inbound_messages, mail_messages, mail_replies, wa_replies, app_state, wa_messages, wa_contacts, wa_threads, wa_sessions, send_attempts, integration_errors, audit_log, lead_briefs, suppressions restart identity cascade');
    await db.q(`insert into wa_sessions (name, status, phone) values ('default', 'WORKING', '919000000001')`);
    (await import('@/lib/brief/write')).resetWriter();
    await (await import('@/lib/brief/settings')).saveBriefSettings({ me: 'Sam Test' });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  afterAll(async () => {
    await db?.pool().end();
  });

  const campaign = async (channel: string) => (await db.one<{ id: number }>(`select id from campaigns where channel = $1 and coalesce(config->>'wroteFirst', '') <> 'true' order by id limit 1`, [channel]))!.id;
  const lead = async (o: { channel?: string; name?: string; chat?: string | null; email?: string | null; stage?: string | null } = {}) =>
    Number(
      (await db.one<{ id: number }>(
        `insert into leads (campaign_id, source_row_key, name, wa_chat_id, email, email_norm, email_valid, category, city, stage, stage_changed_at)
         values ($1, $2, $3, $4, $5, $5, true, 'Dental clinic', 'Pune', $6, case when $6::text is null then null else now() - interval '20 days' end) returning id`,
        [await campaign(o.channel ?? 'whatsapp'), `row-${++n}`, o.name ?? 'Smile Dental Clinic', o.chat === undefined ? CHAT : o.chat, o.email ?? null, o.stage ?? null],
      ))!.id,
    );
  const wa = async (leadId: number, body: string | null, minutesAgo: number, fromMe = false, chat = CHAT) =>
    db.q(`insert into wa_messages (session, message_id, chat_id, from_me, body, has_media, sent_at, lead_id, campaign_id, source) values ('default', $1, $2, $3, $4, $5, now() - ($6::int || ' minutes')::interval, $7, (select campaign_id from leads where id = $7), 'waha_api')`, [`m${++n}`, chat, fromMe, body, body === null, minutesAgo, leadId]);
  const settle = async () => (await import('@/lib/sync/derive')).deriveLeads();
  const run = async (limit?: number) => {
    await settle();
    return (await import('@/lib/brief/write')).runBriefs(limit);
  };
  const shown = async (id: number) => {
    const { cardsByIds } = await import('@/lib/crm/queries');
    const { readyReply, wantLine } = await import('@/lib/brief/ready');
    const [c] = await cardsByIds([id]);
    return { want: wantLine(c, 'Sam Test'), ready: readyReply(c, 'Sam Test'), aiWant: c.want };
  };

  it('writes one line and a reply for a waiting lead, once, with private details taken out', async () => {
    const id = await lead();
    await wa(id, 'Hi Smile Dental Clinic, can I share an idea to get more patients?', 60, true);
    await wa(id, 'Yes. What is the price? My number is 98000 00002', 5);
    await settle();
    expect(await shown(id)).toMatchObject({ want: 'Dental clinic in Pune. Wants a phone call.', ready: { by: 'rules' }, aiWant: null });

    expect(await run()).toEqual({ written: 1, notes: [] });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ op: 'write', channel: 'whatsapp', mode: 'reply', category: 'Dental clinic', place: 'Pune', me: 'Sam Test', waitedDays: 0, avoid: '' });
    expect(asked[0].about).toContain('I am Sam Test');
    expect(asked[0].chat.map((c) => [c.from, c.text])).toEqual([
      ['you', 'Hi [business], can I share an idea to get more patients?'],
      ['them', 'Yes. What is the price? My number is [number]'],
    ]);
    expect(JSON.stringify(asked[0])).not.toMatch(/98000|Smile|9198/);
    expect(await shown(id)).toMatchObject({ want: 'Wants the monthly price', ready: { leadId: id, text: 'Sure. What is your monthly ad budget?', by: 'ai', mode: 'reply' } });

    await run();
    expect(asked).toHaveLength(1); // nothing new: the AI is not asked again
  });

  it('waits until they stop typing, and leaves people alone who do not need you', async () => {
    const typing = await lead({ chat: '919800000011@c.us' });
    await wa(typing, 'What is the price?', 0, false, '919800000011@c.us');
    const no = await lead({ chat: '919800000012@c.us' });
    await wa(no, 'Not interested', 30, false, '919800000012@c.us');
    const voice = await lead({ chat: '919800000013@c.us' });
    await wa(voice, null, 30, false, '919800000013@c.us');
    const stop = await lead({ chat: '919800000014@c.us' });
    await wa(stop, 'What is the price?', 30, false, '919800000014@c.us');
    await settle();
    await db.q('update leads set suppressed = true where id = $1', [stop]);
    const { runBriefs } = await import('@/lib/brief/write');
    expect(await runBriefs()).toEqual({ written: 0, notes: [] });
    expect(asked).toHaveLength(0);
    // A voice note still gets a line and a reply of the app's own.
    expect(await shown(voice)).toMatchObject({ want: expect.stringContaining('voice note'), ready: { by: 'rules' } });
    expect((await shown(no)).ready).toBeNull();
  });

  it('a new message makes the old text out of date, and it is written again', async () => {
    const id = await lead();
    await wa(id, 'What is the price?', 30);
    await run();
    await wa(id, 'Please call me at 5', 2);
    await settle();
    expect(await shown(id)).toMatchObject({ aiWant: null, ready: { by: 'rules' } });
    answer = () => ({ ok: true, want: 'Wants a call at 5', reply: 'Sure, I will call you at 5.' });
    await run();
    expect(asked[1].chat.map((c) => c.text)).toEqual(['What is the price?', 'Please call me at 5']);
    expect(await shown(id)).toMatchObject({ want: 'Wants a call at 5', ready: { text: 'Sure, I will call you at 5.' } });
  });

  it('is gone the moment you send, and only then: the send goes out once, by your tap', async () => {
    const id = await lead();
    await wa(id, 'What is the price?', 30);
    await run();
    expect(sentTo).toEqual([]); // writing never sends
    const { sendWaReplyAction } = await import('@/app/actions/whatsapp');
    const form = new FormData();
    for (const [k, v] of Object.entries({ key: '11111111-1111-4111-8111-111111111111', session: 'default', chatId: CHAT, body: 'My own words' })) form.set(k, v);
    expect(await sendWaReplyAction({ nextKey: 'x' }, form)).toMatchObject({ status: 'sent' });
    expect(sentTo).toEqual([CHAT]);
    expect((await shown(id)).ready).toBeNull();
    await run();
    expect(asked).toHaveLength(1);
  });

  it('writes a check-in for a good lead that went quiet, not for one you just answered', async () => {
    const id = await lead({ stage: 'interested' });
    await wa(id, 'Sounds good, send me the details', 12 * 1440);
    await wa(id, 'Here you go', 10 * 1440, true);
    answer = () => ({ ok: true, want: 'Interested, asked for details', reply: 'Hi, did you get time to look at the details?' });
    await run();
    expect(asked[0]).toMatchObject({ mode: 'checkin', waitedDays: 0 });
    expect(await shown(id)).toMatchObject({ ready: { mode: 'checkin', by: 'ai' } });
    // You check in; a reminder for today is still open: no second check-in on top.
    await wa(id, 'Hi, did you get time to look at the details?', 1, true);
    await db.q(`update leads set manual_followup_at = now() - interval '1 minute' where id = $1`, [id]);
    await run();
    expect(asked).toHaveLength(1);
    expect((await shown(id)).ready).toBeNull();
  });

  it('refuses a made-up price, tries a few times, then keeps the simple reply', async () => {
    const id = await lead();
    await wa(id, 'What is the price?', 30);
    answer = () => ({ ok: true, want: 'Wants the price', reply: 'It is only ₹12,000 a month.' });
    for (let i = 0; i < 5; i++) await run();
    expect(asked).toHaveLength(3);
    const s = await shown(id);
    expect(s).toMatchObject({ want: 'Wants the price', ready: { by: 'rules' } });
    expect(s.ready!.text).not.toContain('12,000');
  });

  it('pauses when the AI does not answer, says so, and carries on by itself later', async () => {
    const id = await lead();
    await wa(id, 'What is the price?', 30);
    answer = () => ({ ok: false, error: 'insufficient_quota' });
    expect((await run()).notes).toEqual(['paused for 10 minutes']);
    expect(await db.one('select severity, message from integration_errors where source_key = $1 and resolved_at is null', ['reply-writer'])).toMatchObject({ severity: 'warning', message: expect.stringContaining('insufficient_quota') });
    expect((await shown(id)).ready).toMatchObject({ by: 'rules' });
    await run();
    expect(asked).toHaveLength(1); // paused
    (await import('@/lib/brief/write')).resetWriter();
    answer = () => ({ ok: true, want: 'Wants the price', reply: 'Sure. What is your budget?' });
    expect((await run()).written).toBe(1);
    expect(await db.one('select 1 as x from integration_errors where source_key = $1 and resolved_at is null', ['reply-writer'])).toBeNull();
  });

  it('off means nothing leaves the app', async () => {
    const id = await lead();
    await wa(id, 'What is the price?', 30);
    const { updateBriefSettings, anotherReply } = await import('@/app/actions/brief');
    expect(await updateBriefSettings({ on: false })).toEqual({ ok: true });
    await run();
    const first = (await shown(id)).ready!;
    const r = await anotherReply(id, [first.text]);
    expect(r).toMatchObject({ ok: true, by: 'rules' });
    expect(r.ok && r.text).not.toBe(first.text);
    expect(asked).toHaveLength(0);
  });

  it('"Write another" asks for a different one and keeps it', async () => {
    const id = await lead();
    await wa(id, 'What is the price?', 30);
    await run();
    answer = () => ({ ok: true, want: 'Wants the monthly price', reply: 'Happy to tell you on a short call. When are you free?' });
    const { anotherReply } = await import('@/app/actions/brief');
    expect(await anotherReply(id, ['Sure. What is your monthly ad budget?'])).toEqual({ ok: true, by: 'ai', text: 'Happy to tell you on a short call. When are you free?' });
    expect(asked[1].avoid).toBe('Sure. What is your monthly ad budget?');
    expect((await shown(id)).ready).toMatchObject({ text: 'Happy to tell you on a short call. When are you free?' });
    answer = () => json({ error: 'down' }, 502);
    expect(await anotherReply(id, ['Happy to tell you on a short call. When are you free?'])).toMatchObject({ ok: true, by: 'rules' });
    expect(await anotherReply(999999, [])).toMatchObject({ ok: false });
  });

  it('your own text about yourself is used, and waiting replies are written again', async () => {
    const id = await lead();
    await wa(id, 'What is the price?', 30);
    await run();
    const { updateBriefSettings } = await import('@/app/actions/brief');
    expect(await updateBriefSettings({ about: 'short' })).toMatchObject({ ok: false });
    expect(await updateBriefSettings({ about: 'I run ads for clinics. My price is 9,000 a month.' })).toEqual({ ok: true });
    expect((await shown(id)).ready).toMatchObject({ by: 'rules' });
    answer = () => ({ ok: true, want: 'Wants the price', reply: 'It is ₹9,000 a month. Shall we have a short call?' });
    await run();
    expect(asked[1].about).toBe('I run ads for clinics. My price is 9,000 a month.');
    expect((await shown(id)).ready).toMatchObject({ by: 'ai', text: expect.stringContaining('9,000') });
  });

  it('reads an email without signature and history, and what it answers to', async () => {
    const id = await lead({ channel: 'email', chat: null, email: 'owner@clinic.example' });
    const mailbox = (await db.one<{ id: number }>(`insert into mailboxes (address, domain, provider, last_status) values ('sam@example.org', 'example.org', 'hostinger_api', 'ok') on conflict (address) do update set provider = excluded.provider returning id`))!.id;
    const put = (body: string | null) =>
      db.q(
        `insert into mail_messages (mailbox_id, folder, uid, message_id, direction, from_addr, from_name, to_addrs, counterpart, subject, sent_at, kind, thread_key, lead_id, campaign_id, is_outreach_reply, body_text)
         values ($1, 'INBOX', $2, '<a@x>', 'inbound', 'owner@clinic.example', 'Asha Verma', '{sam@example.org}', 'owner@clinic.example', 'Re: more patients', now() - interval '3 days', 'message', 't1', $3, (select campaign_id from leads where id = $3), true, $4)`,
        [mailbox, ++n, id, body],
      );
    await put(null);
    await run();
    expect(asked).toHaveLength(0); // the text is not loaded yet
    await db.q('delete from mail_messages');
    await put('What do you charge?\n\nKind regards,\nAsha Verma\n020 5550 0123\n\nOn Mon, 21 Dec 2026, Sam <sam@example.org> wrote:\n> Hi Asha,\n> Can I send you an idea?');
    answer = () => ({ ok: true, want: 'Asks what you charge', reply: 'Hi [name],\n\nSorry for the late reply. What is your monthly ad budget?\n\nBest,\nSam Test' });
    await run();
    expect(asked[0]).toMatchObject({ channel: 'email', waitedDays: 3 });
    expect(asked[0].chat.map((c) => [c.from, c.text])).toEqual([
      ['you', 'Hi [name],\nCan I send you an idea?'],
      ['them', 'What do you charge?'],
    ]);
    expect((await shown(id)).ready!.text).toMatch(/^Hi Asha,\n\nSorry/);
  });

  it('a website enquiry: the form without name, phone or page', async () => {
    const id = await lead({ channel: 'website', name: 'Asha Verma', chat: null, email: 'asha@clinic.example' });
    await db.q(
      `insert into inbound_messages (ext_id, kind, source, lead_id, campaign_id, title, body, intent, needs_you, details, received_at)
       values ('f1', 'form', 'example.org', $1, (select campaign_id from leads where id = $1), 'Google Ads', 'Need more patients for my clinic. Asha 98000 00003', 'interested', true, $2, now() - interval '5 minutes')`,
      [id, JSON.stringify({ Company: 'Verma Dental', Service: 'Google Ads', City: 'Pune', Page: 'https://example.org/contact', 'Ad budget': '20000' })],
    );
    answer = () => ({ ok: true, want: 'Wants more patients for a clinic', reply: 'Hi, this is Sam Test. With 20,000 a month we can start. Can I call you today?' });
    await run();
    expect(asked[0]).toMatchObject({ channel: 'website', facts: 'Service: Google Ads\nAd budget: 20000' });
    expect(asked[0].chat).toMatchObject([{ from: 'them', text: 'Need more patients for my clinic. [name] [number]' }]);
    expect((await shown(id)).ready).toMatchObject({ by: 'ai' });
  });

  it('the most urgent first, a few at a time, and never more than the daily limit', async () => {
    const ids: number[] = [];
    for (let i = 0; i < 4; i++) {
      const chat = `9198000001${i}0@c.us`;
      ids.push(await lead({ chat, name: `Clinic number ${i}` }));
      await wa(ids[i], i === 3 ? 'Please call me' : 'What is the price?', 60 - i, false, chat);
    }
    expect((await run(2)).written).toBe(2);
    expect((await shown(ids[3])).ready).toMatchObject({ by: 'ai' }); // asked for a call: the Now list
    await db.q(`update app_state set value = jsonb_set(value, '{n}', '100') where key = 'brief_usage'`);
    expect(await run(5)).toEqual({ written: 0, notes: ['daily limit reached'] });
  });
});
