// Now / Today / When free, the 8:30 message, hot leads on your own WhatsApp, WhatsApp replies at once and
// changing a live campaign, against a real Postgres (set TEST_DATABASE_URL; skipped otherwise).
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
  let chats: Record<string, unknown[]> = {};
  let messages: Record<string, unknown[]> = {};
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
    chats = {};
    messages = {};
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
      // The real server answers 400 to any other sort field.
      if (u.pathname.endsWith('/chats') && !['conversationTimestamp', 'id', 'name'].includes(u.searchParams.get('sortBy') ?? 'id')) return json({ error: 'Bad Request' }, 400);
      if (u.pathname.endsWith('/chats')) return json(chats[u.pathname.split('/')[2]] ?? []);
      if (u.pathname.endsWith('/messages')) return json(messages[decodeURIComponent(u.pathname.split('/')[4])] ?? []);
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
    (await import('@/lib/sync/waha-quick')).forgetWhatsAppChecks();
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
  const said = async (l: { id: number; num: string }, body: string, minutesAgo: number, fromMe = false) =>
    (await import('@/lib/sync/wa-store')).recordWaMessage({ session: 'default', messageId: `x_${l.num}_M${++n}ABCDEFGH`, chatId: `${l.num}@c.us`, fromMe, body, hasMedia: false, ack: null, sentAt: new Date(Date.now() - minutesAgo * MIN), source: 'waha_api' });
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

  it('a WhatsApp reply arrives with the next quick look, and personal chats are never opened', async () => {
    const { quickWhatsAppCheck } = await import('@/lib/sync/waha-quick');
    const l = await lead('wa-hi-first', 'Sparkle', { contacted: 60 });
    await said(l, 'Hi, are you from Sparkle?', 60, true);
    await said(l, 'Here is my offer', 40, true);
    await db.q(`insert into send_attempts (idempotency_key, campaign_id, lead_id, channel, recipient, recipient_norm, step, result, source, occurred_at) select 'd1', campaign_id, id, 'whatsapp', phone, phone_norm, 0, 'accepted', 'sheet_status', now() - interval '1 hour' from leads where id = $1`, [l.id]);
    const ts = Math.floor(Date.now() / 1000) - 20;
    chats.default = [{ id: 'status@broadcast', conversationTimestamp: ts }, { id: '918888888888@s.whatsapp.net', conversationTimestamp: { low: ts, high: 0, unsigned: true } }, { id: `${l.num}@s.whatsapp.net`, conversationTimestamp: ts }];
    messages[`${l.num}@s.whatsapp.net`] = [{ id: `false_${l.num}@c.us_REPLY12345`, timestamp: ts, fromMe: false, body: 'Yes, please call me' }];
    expect(await quickWhatsAppCheck()).toMatchObject({ accounts: 1, chats: 1, saved: 1, failed: [] });
    expect(phone.map((m) => m.title)).toEqual(['Asked for a call: Sparkle']);
    expect(calls.filter((c) => c.includes('/messages'))).toHaveLength(1);
    expect(calls.some((c) => c.includes('918888888888'))).toBe(false);
    // Nothing new: only the chat list is read.
    calls = [];
    expect(await quickWhatsAppCheck()).toMatchObject({ chats: 0, saved: 0 });
    expect(calls).toEqual(['waha.test/api/default/chats']);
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
