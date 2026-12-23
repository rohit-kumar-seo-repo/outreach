// Website forms, bookings and radar into the pipeline, and the phone alerts they cause (needs TEST_DATABASE_URL).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PushMessage } from '@/lib/push/send';

vi.mock('@/lib/auth/session', () => ({
  assertSameOrigin: async () => undefined,
  requireSession: async () => ({ email: 'owner@example.com' }),
}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));

const TEST_DB = process.env.TEST_DATABASE_URL;
const d = TEST_DB ? describe : describe.skip;
const MIN = 60_000;

d('inbound leads and phone alerts', () => {
  let db: typeof import('@/lib/db');
  let sent: PushMessage[] = [];
  let gone = false;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.APP_TIMEZONE = 'Asia/Kolkata';
    process.env.N8N_BRIDGE_KEY = 'bridge-test-key';
    db = await import('@/lib/db');
    await db.q('drop schema public cascade');
    await db.q('create schema public');
    await (await import('@/lib/migrate')).migrate(() => undefined);
    await (await import('@/lib/registry/sync')).syncRegistry();
    (await import('@/lib/push/send')).setTransport(async (_s, payload) => {
      if (gone) throw Object.assign(new Error('gone'), { statusCode: 410 });
      sent.push(JSON.parse(payload));
    });
  });
  beforeEach(async () => {
    sent = [];
    gone = false;
    await db.q('truncate leads, inbound_messages, lead_alerts, push_subscriptions, app_state restart identity cascade');
    await db.q(`insert into push_subscriptions (endpoint, p256dh, auth) values ('https://web.push.apple.com/x', 'k', 'a')`);
    // time of day must not matter unless a test sets it
    await (await import('@/lib/push/settings')).savePushSettings({ quiet: false, morning: false });
  });
  afterAll(async () => {
    await db?.pool().end();
  });

  const form = (id: string, over: Record<string, unknown> = {}, ago = 1) => ({
    lead_id: id, received_at: new Date(Date.now() - ago * MIN).toISOString(), site: 'rohitkumarseo.com', name: `Person ${id}`, email: `${id}@client.example`, phone: '+44 7700 900123', service: 'SEO', message: 'I need more enquiries', page: 'https://rohitkumarseo.com/contact', ...over,
  });
  const push = async (source: string, rows: unknown[], key = 'bridge-test-key') => {
    const { POST } = await import('@/app/api/ingest/lead/route');
    return POST(new Request('http://x/api/ingest/lead', { method: 'POST', headers: { 'x-outreach-bridge-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ source, rows }) }) as never);
  };
  const run = async (at = new Date()) => (await import('@/lib/push/alerts')).runLeadAlerts(at);

  it('ignores form checks from our own sites, and the clean-up removes only those', async () => {
    const r = await (await push('website_form_leads', [form('real'), form('qa', { email: 'test@rkdigitalmedia.in' }), form('qa2', { email: 'qa@example.invalid' })])).json();
    expect(r).toMatchObject({ saved: 1, skipped: 2 });
    // rows that came in before the rule existed
    const { ingestInbound } = await import('@/lib/inbound/ingest');
    const { mapInbound } = await import('@/lib/inbound/map');
    const old = async (id: string, email: string) => (await ingestInbound(mapInbound('website_form_leads', form(id, { email, phone: '' }))!)).leadId;
    await old('o1', 'test@rkdigitalmedia.in');
    const worked = await old('o2', 'team@rohitkumarseo.com');
    await db.q(`insert into lead_activities (lead_id, kind, body) values ($1, 'note', 'kept')`, [worked]);
    const { readFileSync } = await import('node:fs');
    await db.q(readFileSync('db/migrations/013_remove_form_tests.sql', 'utf8'));
    const left = await db.q<{ email: string }>('select email from leads order by id');
    expect(left.map((l) => l.email)).toEqual(['real@client.example', 'team@rohitkumarseo.com']);
    expect((await db.one<{ n: number }>('select count(*)::int as n from inbound_messages'))!.n).toBe(2);
  });

  it('moves to the permanent n8n and WhatsApp addresses, but only to ones that answer', async () => {
    const { env, setServiceAddresses } = await import('@/lib/env');
    const { loadServiceAddresses } = await import('@/lib/service-addresses');
    const { POST } = await import('@/app/api/ingest/addresses/route');
    const post = (body: unknown, key = 'bridge-test-key') =>
      POST(new Request('http://x/api/ingest/addresses', { method: 'POST', headers: { 'x-outreach-bridge-key': key }, body: JSON.stringify(body) }) as never);
    const good = { n8n: 'https://n8n-x.srv1.hstgr.cloud', waha: 'https://waha-x.srv1.hstgr.cloud' };
    vi.stubEnv('N8N_BASE_URL', 'http://host.docker.internal:32001');
    vi.stubEnv('N8N_BRIDGE_URL', 'http://host.docker.internal:32001/webhook/outreach-dashboard-bridge');
    vi.stubEnv('WAHA_BASE_URL', 'http://host.docker.internal:32002');
    const up = new Set(['https://n8n-x.srv1.hstgr.cloud/healthz']);
    vi.stubGlobal('fetch', async (url: string) => {
      if (up.has(url)) return new Response('ok');
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    });
    try {
      expect((await post(good, 'nope')).status).toBe(401);
      for (const n8n of ['http://n8n-x.srv1.hstgr.cloud', 'https://evil.example', 'https://n8n-x.srv1.hstgr.cloud.evil.example', 'https://n8n-x.srv1.hstgr.cloud:8443', 'https://a:b@n8n-x.srv1.hstgr.cloud', '']) {
        expect((await post({ ...good, n8n })).status).toBe(400);
      }
      expect(env.n8nBaseUrl).toBe('http://host.docker.internal:32001');
      expect(await (await post(good)).json()).toEqual({ n8n: { before: 'ECONNREFUSED', now: 'ok', saved: true }, waha: { before: 'ECONNREFUSED', now: 'ECONNREFUSED', saved: false } });
      expect(env.n8nBaseUrl).toBe('https://n8n-x.srv1.hstgr.cloud');
      expect(env.bridgeUrl).toBe('https://n8n-x.srv1.hstgr.cloud/webhook/outreach-dashboard-bridge');
      expect(env.wahaBaseUrl).toBe('http://host.docker.internal:32002'); // did not answer: unchanged
      up.add('https://waha-x.srv1.hstgr.cloud/ping');
      await post(good);
      setServiceAddresses({}); // a restart reads them back
      await loadServiceAddresses();
      expect([env.n8nBaseUrl, env.wahaBaseUrl]).toEqual([good.n8n, good.waha]);
      vi.stubEnv('WAHA_BASE_URL', ''); // not set up stays not set up
      expect(env.wahaBaseUrl).toBe('');
    } finally {
      setServiceAddresses({});
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('refuses a wrong or missing key', async () => {
    expect((await push('website_form_leads', [form('a')], 'nope')).status).toBe(401);
    expect((await push('website_form_leads', [form('a')], '')).status).toBe(401);
    expect((await push('unknown', [form('a')])).status).toBe(400);
    expect((await db.one<{ n: number }>('select count(*)::int as n from leads'))!.n).toBe(0);
  });

  it('a website form buzzes once, needs you first, and the re-check does not double it', async () => {
    expect(await (await push('website_form_leads', [form('a')])).json()).toEqual({ ok: true, saved: 1, skipped: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ title: 'New website lead: Person a', url: '/leads/1', badge: 1 });
    expect(await (await push('website_form_leads', [form('a')])).json()).toMatchObject({ saved: 0 });
    await run();
    expect(sent).toHaveLength(1);
    const { leadWorkspace, listPipeline } = await import('@/lib/crm/queries');
    const { present } = await import('@/lib/crm/present');
    const { rows } = await listPipeline({ view: 'focus' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ attention: 'reply', urgency: 'now', replyChannel: 'website', channel: 'website' });
    expect(present(rows[0]).next?.label).toBe('Website enquiry: call them');
    expect((await leadWorkspace(rows[0].id))!.timeline[0].title).toBe('Filled in the form on rohitkumarseo.com');
  });

  it('buzzes one more time after 15 minutes, then never again', async () => {
    await push('website_form_leads', [form('a')]);
    await run(new Date(Date.now() + 10 * MIN));
    expect(sent).toHaveLength(1);
    await run(new Date(Date.now() + 16 * MIN));
    expect(sent.map((m) => m.title)).toEqual(['New website lead: Person a', 'Still waiting: Person a']);
    await run(new Date(Date.now() + 40 * MIN));
    expect(sent).toHaveLength(2);
  });

  it('opening the lead stops the second buzz; so does dealing with it', async () => {
    const { markSeen } = await import('@/app/actions/push');
    await push('website_form_leads', [form('a')]);
    await markSeen(1);
    await run(new Date(Date.now() + 16 * MIN));
    expect(sent).toHaveLength(1);
    await push('website_form_leads', [form('b', { phone: '+44 7700 900999' })]);
    expect(sent).toHaveLength(2);
    const { markDone } = await import('@/app/actions/crm');
    await markDone(2);
    await run(new Date(Date.now() + 16 * MIN));
    expect(sent).toHaveLength(2);
  });

  it('night leads wait and arrive as one message; a call about to start still buzzes', async () => {
    const { savePushSettings } = await import('@/lib/push/settings');
    const { setTransport } = await import('@/lib/push/send');
    void setTransport;
    // quiet for the hour we are in now, over two hours from now
    const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
    await savePushSettings({ quiet: true, quietStart: h, quietEnd: (h + 1) % 24 });
    await push('website_form_leads', [form('a')]);
    await push('website_form_leads', [form('b', { phone: '+44 7700 900999' })]);
    expect(sent).toHaveLength(0);
    await push('cal_bookings', [{ uid: 'c1', title: 'Intro call between X and Y', start_time: new Date(Date.now() + 10 * MIN).toISOString(), attendee_name: 'Booker', attendee_email: 'booker@client.example', status: 'accepted', cal_created_at: new Date().toISOString(), meeting_url: 'https://meet.example/1' }]);
    expect(sent).toHaveLength(1);
    expect(sent[0].title).toMatch(/^Call at .*: Booker$/);
    await run(new Date(Date.now() + 61 * MIN));
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ title: '2 new: Person a, Person b', url: '/' });
  });

  it('a booked call moves the lead to Meeting with a reminder; cancelling removes the reminder', async () => {
    const start = new Date(Date.now() + 26 * 60 * MIN);
    const b = { uid: 'c1', title: 'Intro call between X and Y', start_time: start.toISOString(), attendee_name: 'Person a', attendee_email: 'a@client.example', status: 'accepted', cal_created_at: new Date().toISOString(), meeting_url: 'https://meet.example/1' };
    await push('website_form_leads', [form('a')]);
    await push('cal_bookings', [b]);
    expect(sent.map((m) => m.title)).toEqual(['New website lead: Person a', 'Call booked: Person a']);
    const lead = () => db.one<{ id: number; stage: string; r: Date | null }>('select id, stage, manual_followup_at as r from leads');
    expect(await lead()).toMatchObject({ id: 1, stage: 'meeting', r: start }); // same person, one lead
    await run(new Date(start.getTime() - 14 * MIN));
    expect(sent[2].title).toMatch(/^Call at /);
    await push('cal_bookings', [{ ...b, status: 'cancelled' }]);
    expect((await lead())!.r).toBeNull();
  });

  it('booking a call answers nothing else: an old website form still waits, spam and radar never buzz', async () => {
    await push('website_form_leads', [form('s', { message: 'https://a.example https://b.example https://c.example' })]);
    await push('intent_radar', [{ ID: 'r1', 'Found At (IST)': new Date(Date.now() - 60 * MIN).toISOString(), Priority: 'HOT', Link: 'https://forum.example/1', Title: 'My account got suspended', Source: 'Forum', 'Reply To Paste': 'Hi' }]);
    expect(sent).toHaveLength(0);
    const { listPipeline } = await import('@/lib/crm/queries');
    const { rows } = await listPipeline({ view: 'focus' });
    expect(rows.map((r) => [r.channel, r.urgency])).toEqual([['radar', 'radar']]);
    const { markDone } = await import('@/app/actions/crm');
    await markDone(rows[0].id);
    expect((await listPipeline({ view: 'focus' })).rows).toHaveLength(0);
  });

  it('old enquiries come in quietly, and turning alerts on later does not flood', async () => {
    await push('website_form_leads', [form('old', {}, 60 * 24 * 3)]);
    expect(sent).toHaveLength(0);
    await db.q('delete from push_subscriptions');
    await push('website_form_leads', [form('a', { phone: '+44 7700 900999' })]);
    await db.q(`insert into push_subscriptions (endpoint, p256dh, auth) values ('https://web.push.apple.com/y', 'k', 'a')`);
    await run(new Date(Date.now() + 17 * 60 * MIN));
    expect(sent).toHaveLength(0);
  });

  it('forgets a phone that is gone, and only accepts real push services', async () => {
    gone = true;
    await push('website_form_leads', [form('a')]);
    expect((await db.one<{ n: number }>('select count(*)::int as n from push_subscriptions'))!.n).toBe(0);
    const { saveDevice } = await import('@/app/actions/push');
    const keys = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22), device: 'iPhone' };
    expect((await saveDevice({ endpoint: 'https://evil.example/apple.com', ...keys })).ok).toBe(false);
    expect((await saveDevice({ endpoint: 'https://push.apple.com.evil.example/x', ...keys })).ok).toBe(false);
    gone = false;
    expect((await saveDevice({ endpoint: 'https://web.push.apple.com/abc', ...keys })).ok).toBe(true);
    expect(sent.at(-1)?.title).toBe('Alerts are on');
  });
});
