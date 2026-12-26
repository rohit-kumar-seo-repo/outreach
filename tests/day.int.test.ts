// Now / Today / When free, the 8:30 message, hot leads on your own WhatsApp, WhatsApp replies at once and
// changing a live campaign, against a real Postgres (set TEST_DATABASE_URL; skipped otherwise).
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PushMessage } from '@/lib/push/send';

vi.mock('@/lib/auth/session', () => ({
  assertSameOrigin: async () => undefined,
  requireSession: async () => ({ email: 'owner@example.com' }),
}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));

const TEST_DB = process.env.TEST_DATABASE_URL;
const d = TEST_DB ? describe : describe.skip;
const MIN = 60_000;
const ME = '919000000099@c.us';

d('a working day', () => {
  let db: typeof import('@/lib/db');
  let phone: PushMessage[] = [];
  /** Texts sent to your own WhatsApp. */
  let toMe: { session: string; chatId: string; text: string }[] = [];
  let sheet: { Key: string; Value: string }[] = [];
  let calls: string[] = [];
  let sendStatus = 200;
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
    (await import('@/lib/push/send')).setTransport(async (_s, payload) => void phone.push(JSON.parse(payload)));
  });
  beforeEach(async () => {
    phone = [];
    toMe = [];
    calls = [];
    sendStatus = 200;
    sheet = [
      { Key: 'HI_PAUSE', Value: 'NO' },
      { Key: 'HI_DAILY_LIMIT', Value: '10' },
      { Key: 'HI_MSG1_TEXT', Value: 'Hi, are you from {business}?' },
      { Key: 'PAUSE', Value: 'YES' },
    ];
    vi.stubEnv('WAHA_BASE_URL', 'http://waha.test');
    vi.stubEnv('WAHA_API_KEY', 'waha-test');
    vi.stubEnv('N8N_BRIDGE_URL', 'http://n8n.test/webhook/outreach-dashboard-bridge');
    vi.stubEnv('N8N_BRIDGE_KEY', 'bridge-test-key');
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      calls.push(`${u.host}${u.pathname}`);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (u.pathname === '/api/sessions') return json([{ name: 'default', status: 'WORKING', me: { id: '919000000001@c.us' } }, { name: 'outreach2', status: 'WORKING', me: { id: '919000000002@c.us' } }]);
      if (u.pathname === '/api/sendText') {
        if (sendStatus !== 200) return json({ error: 'no' }, sendStatus);
        toMe.push(body);
        return json({ id: `true_${toMe.length}` });
      }
      if (u.pathname.endsWith('/outreach-dashboard-bridge')) return json({ ok: true, source: 'wa_settings', rows: sheet });
      if (u.pathname.endsWith('/outreach-dashboard-settings')) {
        for (const [k, v] of Object.entries(body.changes as Record<string, string | number>)) sheet = sheet.map((r) => (r.Key === k ? { Key: k, Value: String(v) } : r));
        return json({ ok: true });
      }
      return json({ error: 'not mocked' }, 404);
    });
    await db.q('truncate leads, inbound_messages, lead_alerts, push_subscriptions, app_state, wa_messages, wa_contacts, wa_sessions, send_attempts, audit_log restart identity cascade');
    await db.q(`insert into push_subscriptions (endpoint, p256dh, auth) values ('https://web.push.apple.com/x', 'k', 'a')`);
    await db.q(`insert into wa_sessions (name, status) values ('default', 'WORKING')`);
    await (await import('@/lib/push/settings')).savePushSettings({ quiet: false, morning: false });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  afterAll(async () => {
    await db?.pool().end();
  });

  const lead = async (campaign: string, name: string, extra: { contacted?: number; state?: string } = {}) => {
    const num = `9190000001${String(++n).padStart(2, '0')}`;
    const { id } = (await db.one<{ id: number }>(
      `insert into leads (campaign_id, source_row_key, name, phone, phone_norm, wa_chat_id, sheet_state, first_contacted_at)
       select id, $2, $2, $3, $3, $3 || '@c.us', $4, now() - ($5::int || ' minutes')::interval from campaigns where slug = $1 returning id`,
      [campaign, name, num, extra.state ?? 'sent', extra.contacted ?? null],
    ))!;
    return { id, num };
  };
  const said = async (l: { id: number; num: string }, body: string, minutesAgo: number, fromMe = false, typed: boolean | null = null, hasMedia = false) =>
    (await import('@/lib/sync/wa-store')).recordWaMessage({ session: 'default', messageId: `x_${l.num}_M${++n}ABCDEFGH`, chatId: `${l.num}@c.us`, fromMe, body, hasMedia, ack: null, sentAt: new Date(Date.now() - minutesAgo * MIN), source: 'waha_api', typed });
  const derive = async () => (await import('@/lib/sync/derive')).deriveLeads();
  const lanes = async () => Object.fromEntries((await (await import('@/lib/crm/queries')).listPipeline({ view: 'focus', limit: 50 })).rows.map((r) => [r.name, r.lane]));
  const alerts = async (at = new Date()) => (await import('@/lib/push/alerts')).runLeadAlerts(at);
  const myNumber = async () => (await import('@/lib/push/own-whatsapp')).saveOwnWhatsApp({ chatId: ME, session: null, by: 'you' });

  it('sorts people by how soon they need you, and lets old ones slide down', async () => {
    const ask = async (name: string, text: string, minutesAgo: number) => said(await lead('wa-dental-india', name, { contacted: minutesAgo + 60 }), text, minutesAgo);
    await ask('Call', 'Please call me', 5);
    await ask('Price', 'How much does it cost?', 5);
    await ask('Later', 'Message me next month please', 5);
    await ask('Call4d', 'Please call me', 4 * 24 * 60);
    await ask('Price20d', 'How much does it cost?', 20 * 24 * 60);
    await ask('Thanks', 'Thanks', 5);
    await ask('No', 'Not interested', 5);
    await derive();
    expect(await lanes()).toEqual({ Call: 'now', Price: 'today', Later: 'free', Call4d: 'today', Price20d: 'free' });
    const { focusCounts } = await import('@/lib/crm/queries');
    expect(await focusCounts()).toMatchObject({ now: 1, today: 2, free: 2, total: 5 });
    expect(await (await import('@/lib/push/alerts')).badgeCount()).toBe(3); // Now + Today, not When free
  });

  it('Hi first: a yes waits for its automatic offer; no offer, or a yes to the offer, needs you now', async () => {
    const soon = await lead('wa-hi-first', 'JustSaidYes', { contacted: 10 });
    await said(soon, 'Hi, are you from JustSaidYes?', 10, true);
    await said(soon, 'Yes, tell me', 1);
    const offered = await lead('wa-hi-first', 'GotOffer', { contacted: 60 });
    await said(offered, 'Hi, are you from GotOffer?', 60, true);
    await said(offered, 'Yes, tell me', 50);
    await said(offered, 'Here is what I do…', 48, true);
    const forgotten = await lead('wa-hi-first', 'NoOffer', { contacted: 60 });
    await said(forgotten, 'Hi, are you from NoOffer?', 60, true);
    await said(forgotten, 'Yes, tell me', 50);
    const hot = await lead('wa-hi-first', 'WantsIt', { contacted: 60 });
    await said(hot, 'Hi, are you from WantsIt?', 60, true);
    await said(hot, 'Yes', 50);
    await said(hot, 'Here is what I do…', 48, true);
    await said(hot, 'Yes I am interested', 40);
    await derive();
    expect(await lanes()).toEqual({ NoOffer: 'now', WantsIt: 'now' });
    await alerts();
    expect(phone[0].title).toMatch(/^2 new: /);
  });

  it('sends the morning message once, between 8:30 and 11, with who is first and the calls', async () => {
    const { savePushSettings } = await import('@/lib/push/settings');
    await savePushSettings({ morning: true, now: false });
    await said(await lead('wa-dental-india', 'Harbour Lettings', { contacted: 60 }), 'How much does it cost?', 5);
    await derive();
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const at = (hm: string) => new Date(`${day}T${hm}:00+05:30`);
    await db.q(
      `insert into inbound_messages (kind, source, ext_id, lead_id, title, starts_at, status, needs_you, received_at) values ('booking', 'cal', 'b1', 1, 'Call', $1, 'accepted', false, $2)`,
      [at('16:00'), at('00:01')],
    );
    await alerts(at('08:29'));
    expect(phone).toHaveLength(0);
    await alerts(at('08:30'));
    await alerts(at('08:35'));
    expect(phone).toHaveLength(1);
    expect(phone[0].body).toBe('1 lead needs you today. First: Harbour Lettings asked about your price. 1 call at 4:00 pm.');
    await db.q('delete from lead_alerts');
    await alerts(at('11:00')); // the day has started
    expect(phone).toHaveLength(1);
  });

  it('a hot lead also reaches your own WhatsApp once, but not where n8n already sends it', async () => {
    await myNumber();
    await said(await lead('wa-dental-india', 'Smile Dental', { contacted: 60 }), 'Please call me today', 2);
    await said(await lead('wa-india-gads', 'Already Covered', { contacted: 60 }), 'Please call me today', 2);
    await derive();
    await alerts();
    await alerts(new Date(Date.now() + 16 * MIN)); // the second buzz stays on the phone
    expect(toMe).toHaveLength(1);
    expect(toMe[0]).toMatchObject({ session: 'default', chatId: ME });
    expect(toMe[0].text).toMatch(/^\*Asked for a call: Smile Dental\*\n“Please call me today”/);
    expect(toMe[0].text).toContain('/leads/1');
    expect(phone.some((m) => m.title.includes('Already Covered'))).toBe(true);
  });

  it('never sends old ones when switched on later, and keeps your number out of the error text', async () => {
    await said(await lead('wa-dental-india', 'Before', { contacted: 60 }), 'Please call me today', 2);
    await derive();
    await alerts(); // no number yet
    await myNumber();
    await alerts();
    expect(toMe).toHaveLength(0);
    sendStatus = 500;
    const r = await (await import('@/lib/push/own-whatsapp')).sendToMe('test');
    expect(r.result).toBe('failed');
    const err = await db.one<{ message: string }>(`select message from integration_errors where source_key = 'own-whatsapp'`);
    expect(err!.message).not.toContain('919000000099');
  });

  it('a WhatsApp reply arrives live, somebody new waits for your answer, and a lost connection comes back', async () => {
    // A small stand-in for the WhatsApp server's /ws stream.
    const clients: Duplex[] = [];
    const signIns: URLSearchParams[] = [];
    const server = createServer();
    server.on('upgrade', (req, sock) => {
      signIns.push(new URL(req.url!, 'http://x').searchParams);
      const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
      sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
      sock.on('error', () => undefined);
      clients.push(sock);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    vi.stubEnv('WAHA_BASE_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    const push = (payload: Record<string, unknown>, event = 'message.any') => {
      const data = Buffer.from(JSON.stringify({ event, session: 'default', payload }));
      const head = data.length < 126 ? Buffer.from([0x81, data.length]) : Buffer.from([0x81, 126, data.length >> 8, data.length & 255]);
      clients.at(-1)!.write(Buffer.concat([head, data]));
    };
    const until = (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true), { timeout: 9_000, interval: 25 });

    const l = await lead('wa-hi-first', 'Sparkle', { contacted: 60 });
    await said(l, 'Hi, are you from Sparkle?', 60, true);
    await said(l, 'Here is my offer', 40, true);
    await db.q(`insert into send_attempts (idempotency_key, campaign_id, lead_id, channel, recipient, recipient_norm, step, result, source, occurred_at) select 'd1', campaign_id, id, 'whatsapp', phone, phone_norm, 0, 'accepted', 'sheet_status', now() - interval '1 hour' from leads where id = $1`, [l.id]);
    const ts = Math.floor(Date.now() / 1000) - 20;
    const log: string[] = [];
    const live = (await import('@/lib/sync/waha-live')).startWhatsAppLive((line) => log.push(line), 50);
    try {
      await until(() => log.includes('whatsapp live: connected'));
      expect(Object.fromEntries(signIns[0])).toEqual({ session: '*', events: 'message.any', 'x-api-key': 'waha-test' });
      push({ id: 'false_918888888888@c.us_PERSONAL1', timestamp: ts, from: '918888888888@c.us', fromMe: false, body: 'Dinner tonight?', _data: { pushName: 'Asha' } });
      push({ id: 'false_120363000000@g.us_GROUP12345_918888888888@c.us', timestamp: ts, fromMe: false, body: 'Group chat' });
      // The lead answers under a hidden number; the real one comes along in the raw part.
      push({ id: 'false_555000111222@lid_REPLY12345', timestamp: ts, from: '555000111222@lid', fromMe: false, body: 'Yes, please call me', _data: { key: { remoteJid: '555000111222@lid', remoteJidAlt: `${l.num}@s.whatsapp.net` } } });
      await until(() => phone.length > 0);
      expect(phone.map((m) => m.title)).toEqual(['Asked for a call: Sparkle']);
      const kept = await db.q<{ chat_id: string; body: string }>(`select chat_id, body from wa_messages where message_id like 'false%'`);
      // The group is dropped; somebody new is kept for "It's a lead" / "Not a lead", and does not buzz.
      expect(kept.sort((a, b) => a.body.localeCompare(b.body))).toEqual([
        { chat_id: '918888888888@c.us', body: 'Dinner tonight?' },
        { chat_id: `${l.num}@c.us`, body: 'Yes, please call me' },
      ]);
      expect((await (await import('@/lib/whatsapp/new-people')).newPeople(5)).rows).toMatchObject([{ name: 'Asha', body: 'Dinner tonight?' }]);
      clients[0].destroy();
      await until(() => signIns.length === 2);
      expect(log).toContain('whatsapp live: receiving messages');
      expect(log.join(' ')).not.toMatch(/waha-test|Dinner|Asha|call me|91\d{8}/);
    } finally {
      await live.stop();
      clients.forEach((c) => c.destroy());
      server.close();
    }
  }, 20_000);

  describe('calm alerts', () => {
    const QUESTION = 'SAMPLE: Hi, I saw your post in the Google Ads Community. Is the account still suspended?';
    const suspended = (name: string, row: Record<string, string> = {}) =>
      lead('wa-suspension-leads', name, { contacted: 600, state: 'sent' }).then(async (l) => {
        await db.q('update leads set raw = $2 where id = $1', [l.id, JSON.stringify({ 'Message 1': QUESTION, 'Meet Message': 'SAMPLE: Can we do a short Google Meet?', Status: 'Asked', ...row })]);
        return l;
      });
    /** The app as it was `ago` minutes ago: sorts the messages so far and sends what is due. */
    const at = async (ago: number) => {
      await derive();
      await alerts(new Date(Date.now() - ago * MIN));
    };
    const titles = () => phone.map((m) => m.title);

    it('one long chat does not buzz again and again', async () => {
      const l = await suspended('Sample Computers');
      await said(l, QUESTION, 500, true, false);
      await said(l, 'yess', 300);
      await at(300);
      expect(titles()).toEqual(['Said yes: Sample Computers']);
      await at(284); // 15 minutes later, neither opened nor answered
      expect(titles()).toEqual(['Said yes: Sample Computers', 'Still waiting: Sample Computers']);
      await said(l, 'we changed the website last month', 280);
      await said(l, 'and the billing address is new', 279);
      for (const ago of [279, 260, 248, 235]) await at(ago);
      expect(titles()).toHaveLength(2); // they still wait for the same answer
      await said(l, 'I understand. I will look at it and write to you.', 230, true, true);
      await at(229);
      await said(l, 'Ok', 190);
      for (const ago of [190, 170, 150, 5]) await at(ago);
      expect(titles()).toHaveLength(2);
      expect(await lanes()).toEqual({ 'Sample Computers': 'today' }); // visible, but nothing to rush for
    });

    it('while you are chatting, only a message left open for 15 minutes buzzes, once', async () => {
      const l = await suspended('Sample Travels');
      await said(l, QUESTION, 500, true, false);
      await said(l, 'Can you share the policy name?', 120, true, true);
      await said(l, 'Unacceptable business practices', 110);
      await at(110);
      await at(100);
      expect(titles()).toEqual([]);
      await at(94);
      await at(70);
      expect(titles()).toEqual(['Waiting for your answer: Sample Travels']);
      await said(l, 'Did you change the website?', 60, true, true);
      await said(l, 'Yes we did', 55);
      await said(l, 'Good. What day suits you?', 50, true, true); // answered in time
      await at(30);
      expect(titles()).toHaveLength(1);
    });

    it('a hello waits on Today without a buzz, details buzz with their own words, a call request always gets through', async () => {
      const [hello, voice, asks] = [await suspended('Hello'), await suspended('Voice'), await suspended('Asks')];
      for (const l of [hello, voice, asks]) await said(l, QUESTION, 500, true, false);
      await said(hello, 'sir Namskar', 40);
      await at(40);
      await at(20);
      expect(titles()).toEqual([]);
      expect(await lanes()).toEqual({ Hello: 'today' });
      await said(voice, '', 19, false, null, true);
      await at(19);
      await said(asks, 'What are your charges?', 18);
      await at(18);
      await said(asks, 'Please call me', 16);
      await at(16);
      expect(titles()).toEqual(['Sent a voice note or a file: Voice', 'Asked your price: Asks', 'Asked for a call: Asks']);
    });

    it('two questions: "yes, right number" stays silent, the answer about help buzzes', async () => {
      const two = { 'Message 1': 'SAMPLE: Hi, is this the right number?', 'Meet Message': 'SAMPLE: Thank you. I saw a post about a suspended account. Are you looking for help?' };
      const [l, stuck, old] = [await suspended('Right Number', two), await suspended('Nothing Followed', two), await suspended('Asks First', two)];
      for (const x of [l, stuck, old]) await said(x, two['Message 1'], 60, true, false);
      await said(l, 'Yes', 3);
      await at(3);
      expect(titles()).toEqual([]);
      expect(await lanes()).toEqual({});
      await said(l, two['Meet Message'], 2, true, false);
      await said(l, 'yes please', 1);
      await at(1);
      expect(titles()).toEqual(['Said yes: Right Number']);
      // The second question never went out (switched off, or n8n was not sure): then it is yours.
      await said(stuck, 'Yes it is', 10);
      await at(0);
      expect(titles().at(-1)).toBe('Said yes: Nothing Followed');
      await said(old, 'call me now', 1); // never held back
      await at(0);
      expect(titles().at(-1)).toBe('Asked for a call: Asks First');
    });

    it('several messages in the night are one line per lead in the morning', async () => {
      const { savePushSettings } = await import('@/lib/push/settings');
      const l = await suspended('Night Lead');
      await said(l, QUESTION, 590, true, false);
      // A night that ends with the hour it is now.
      const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
      await savePushSettings({ quiet: true, quietStart: (hour + 15) % 24, quietEnd: hour });
      await said(l, 'Yes', 400);
      await at(400);
      await said(l, 'Still suspended, please help', 100);
      await at(100);
      expect(titles()).toEqual([]);
      await at(0);
      expect(titles()).toEqual(['Is interested: Night Lead']);
    });
  });

  it('a problem not seen for two days stops asking for attention; one that keeps coming back stays', async () => {
    const { closeOldIntegrationErrors, recordIntegrationError } = await import('@/lib/errors');
    await recordIntegrationError('test:old', 'Stopped long ago');
    await recordIntegrationError('test:again', 'Still broken');
    await db.q(`update integration_errors set last_seen_at = now() - interval '3 days' where source_key like 'test:%'`);
    await recordIntegrationError('test:again', 'Still broken');
    await closeOldIntegrationErrors();
    expect(await db.q(`select source_key from integration_errors where source_key like 'test:%' and resolved_at is null`)).toEqual([{ source_key: 'test:again' }]);
  });

  it('changes a live campaign only after the sheet confirms it, and only its own settings', async () => {
    const { changeCampaign } = await import('@/app/actions/campaign');
    expect(await changeCampaign('wa-hi-first', { HI_DAILY_LIMIT: 12 })).toMatchObject({ ok: true, values: { HI_DAILY_LIMIT: '12' } });
    expect(sheet.find((r) => r.Key === 'HI_DAILY_LIMIT')!.Value).toBe('12');
    calls = [];
    for (const [slug, change] of [['wa-hi-first', { PAUSE: 'NO' }], ['wa-hi-first', { ADMIN_CHATID: '1' }], ['wa-hi-first', { HI_DAILY_LIMIT: 99 }], ['wa-dental-india', { PAUSE: 'NO' }], ['wa-hi-first', {}]] as const) {
      expect((await changeCampaign(slug, change as never)).ok).toBe(false);
    }
    expect(calls).toEqual([]); // refused before anything left the app
    // n8n says yes but the sheet did not change: that is not "saved".
    vi.stubGlobal('fetch', async (url: string) => json(String(url).endsWith('settings') ? { ok: true } : { ok: true, source: 'wa_settings', rows: sheet }));
    expect(await changeCampaign('wa-hi-first', { HI_PAUSE: 'YES' })).toMatchObject({ ok: false });
    expect((await db.q<{ action: string }>('select action from audit_log order by id')).map((r) => r.action)).toContain('change_live_campaign');
  });
});
