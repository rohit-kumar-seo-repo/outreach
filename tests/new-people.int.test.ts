// Somebody new writes on WhatsApp: what is kept, the two buttons, and what is deleted again, against a real
// Postgres (set TEST_DATABASE_URL; skipped otherwise).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PushMessage } from '@/lib/push/send';

vi.mock('@/lib/auth/session', () => ({
  assertSameOrigin: async () => undefined,
  requireSession: async () => ({ email: 'owner@example.com' }),
}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));

const TEST_DB = process.env.TEST_DATABASE_URL;
const d = TEST_DB ? describe : describe.skip;
const ASHA = '919800000001';
const MINE = '919000000001';

d('new people on WhatsApp', () => {
  let db: typeof import('@/lib/db');
  let phone: PushMessage[] = [];
  let toMe: string[] = [];
  /** What WhatsApp holds for one chat. */
  let history: Record<string, unknown>[] = [];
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
    history = [];
    vi.stubEnv('WAHA_BASE_URL', 'http://waha.test');
    vi.stubEnv('WAHA_API_KEY', 'waha-test');
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/messages')) return json(history);
      if (u.pathname.includes('/lids/')) return json({ pn: null });
      if (u.pathname === '/api/sendText') return toMe.push(JSON.parse(String(init!.body)).text), json({ id: 'true_1' });
      if (u.pathname === '/api/sessions') return json([{ name: 'default', status: 'WORKING', me: { id: `${MINE}@c.us` } }]);
      return json({ error: 'not mocked' }, 404);
    });
    await db.q('truncate leads, inbound_messages, lead_alerts, push_subscriptions, app_state, wa_messages, wa_contacts, wa_threads, wa_sessions, wa_not_leads, removed_people, send_attempts, audit_log restart identity cascade');
    await db.q(`insert into push_subscriptions (endpoint, p256dh, auth) values ('https://web.push.apple.com/x', 'k', 'a')`);
    await db.q(`insert into wa_sessions (name, status, phone) values ('default', 'WORKING', '${MINE}:12'), ('outreach2', 'WORKING', '919000000002')`);
    await (await import('@/lib/push/settings')).savePushSettings({ quiet: false, morning: false });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  afterAll(async () => {
    await db?.pool().end();
  });

  const take = async (from: string, body: string | null, o: { minutesAgo?: number; fromMe?: boolean; source?: string; session?: string; name?: string; alt?: string; message?: unknown; hasMedia?: boolean } = {}) => {
    const jid = from.includes('@') ? from : `${from}@c.us`;
    return (await import('@/lib/sync/waha-live')).takeLiveMessage(o.session ?? 'default', {
      id: `${o.fromMe ? 'true' : 'false'}_${jid}_MSG${String(++n).padStart(8, '0')}`,
      timestamp: Math.floor(Date.now() / 1000 - (o.minutesAgo ?? 1) * 60),
      fromMe: !!o.fromMe,
      source: o.source,
      body,
      hasMedia: !!o.hasMedia,
      _data: { key: { remoteJid: jid, remoteJidAlt: o.alt ? `${o.alt}@s.whatsapp.net` : undefined }, pushName: o.name, message: o.message },
    } as never);
  };
  const people = async () => (await import('@/lib/whatsapp/new-people')).newPeople(10);
  const actions = () => import('@/app/actions/whatsapp');
  const removing = () => import('@/app/actions/remove');
  const settle = async () => {
    await (await import('@/lib/sync/derive')).deriveLeads();
    await (await import('@/lib/push/alerts')).runLeadAlerts(new Date());
  };
  const views = async () => {
    const { listWaThreads, needsReplyCount } = await import('@/lib/whatsapp/inbox');
    const count = async (view: string) => (await listWaThreads({ view } as never)).length;
    return { badge: await needsReplyCount(), needs: await count('needs_you'), fresh: await count('new_people'), screened: await count('screened'), unread: await count('unread'), all: await count('all') };
  };

  it('keeps people, and leaves out companies, old messages, your own accounts and what you send to others', async () => {
    expect(await take(ASHA, 'Hi', { name: 'Asha' })).toBe('new');
    expect(await take('919800000002', 'Your parcel is out for delivery', { message: { templateMessage: {} } })).toBeNull();
    expect(await take('919800000002', '123456 is your verification code')).toBeNull();
    expect(await take('919800000003', 'From last week', { minutesAgo: 5 * 24 * 60 })).toBeNull();
    expect(await take(MINE, 'Hi from my other phone', { session: 'outreach2' })).toBeNull();
    expect(await take('919800000004', 'Mum, I am on my way', { fromMe: true, source: 'app' })).toBeNull();
    expect((await people()).rows).toMatchObject([{ name: 'Asha', phone: ASHA, body: 'Hi', toPhone: MINE, messages: 1 }]);
    // Listed under New only: nothing else counts it.
    expect(await views()).toEqual({ badge: 0, needs: 0, fresh: 1, screened: 0, unread: 0, all: 1 });
    await settle();
    expect(phone).toHaveLength(0);
    // After a week without an answer: only under New.
    await db.q(`update wa_messages set sent_at = sent_at - interval '8 days'`);
    expect([(await people()).total, (await views()).fresh]).toEqual([0, 1]);
    await db.q(`update wa_messages set sent_at = sent_at + interval '8 days'`);
    expect((await people()).total).toBe(1);
    // Your answer from the phone: off Today, still under New until you decide.
    expect(await take(ASHA, 'Hello, who is this?', { minutesAgo: 0, fromMe: true, source: 'app' })).toBe('new');
    expect((await people()).total).toBe(0);
    expect((await views()).fresh).toBe(1);
  });

  it('"It\'s a lead": the person is in your leads with the whole chat, needs you now, and does not buzz', async () => {
    const at = Math.floor(Date.now() / 1000);
    history = [
      { id: `false_${ASHA}@c.us_OLD00000001`, timestamp: at - 3600, fromMe: false, body: 'I would like to see your work first' },
      { id: `true_${ASHA}@c.us_OLD00000002`, timestamp: at - 3500, fromMe: true, source: 'api', body: 'Automatic hello' },
    ];
    await take(ASHA, 'Hi', { name: 'Asha' });
    const r = await (await actions()).itsALead('default', `${ASHA}@c.us`);
    expect(r).toMatchObject({ ok: true });
    const id = (r as { leadId: number }).leadId;
    const l = await db.one(`select l.name, l.phone, l.reply_intent, c.slug, l.seen_at is not null as seen, l.sends_accepted from leads l join campaigns c on c.id = l.campaign_id where l.id = $1`, [id]);
    expect(l).toEqual({ name: 'Asha', phone: `+${ASHA}`, reply_intent: 'other', slug: 'wa-wrote-first', seen: true, sends_accepted: 0 });
    expect((await db.q<{ body: string }>('select body from wa_messages where lead_id = $1 order by sent_at', [id])).map((m) => m.body)).toEqual(['I would like to see your work first', 'Hi']);
    const { listPipeline } = await import('@/lib/crm/queries');
    expect((await listPipeline({ view: 'focus', limit: 10 })).rows.map((x) => [x.name, x.lane])).toEqual([['Asha', 'now']]);
    expect((await people()).total).toBe(0);
    expect((await views()).needs).toBe(1);
    await settle();
    expect(phone).toHaveLength(0);
    // Once is enough, and what they write next belongs to the lead (and buzzes).
    expect(await (await actions()).itsALead('default', `${ASHA}@c.us`)).toMatchObject({ ok: true, leadId: id });
    // (WhatsApp times have no parts of a second, so put it clearly after the tap.)
    expect(await take(ASHA, 'Please call me', { minutesAgo: -0.05 })).toBe('lead');
    await settle();
    expect(phone.map((m) => m.title)).toEqual(['Asked for a call: Asha']);
    // Answered from your phone: no longer waiting on you.
    expect(await take(ASHA, 'Calling now', { minutesAgo: -1, fromMe: true, source: 'app' })).toBe('lead');
    await settle();
    expect((await listPipeline({ view: 'focus', limit: 10 })).rows).toHaveLength(0);
  });

  it('a lead who only said thanks still shows under Leads', async () => {
    await take(ASHA, 'Thanks', { name: 'Asha' });
    const r = await (await actions()).itsALead('default', `${ASHA}@c.us`);
    const { listPipeline } = await import('@/lib/crm/queries');
    expect((await listPipeline({ view: 'new', limit: 10 } as never)).rows.map((x) => x.id)).toEqual([(r as { leadId: number }).leadId]);
  });

  it('"Not a lead": gone at once, stays out, deleted a day later, and can be shown again', async () => {
    await take(ASHA, 'Dinner tonight?', { name: 'Asha' });
    await (await removing()).removeWho({ chatId: `${ASHA}@c.us` });
    expect((await people()).total).toBe(0);
    expect(await views()).toMatchObject({ fresh: 0, all: 0 });
    expect(await take(ASHA, 'Hello??', { minutesAgo: 0 })).toBeNull();
    expect(await take('777000111222@lid', 'Hello from a hidden number', { alt: ASHA })).toBeNull();
    const { notLeads, tidyNewPeople } = await import('@/lib/whatsapp/new-people');
    expect(await notLeads()).toMatchObject([{ name: 'Asha', phone: ASHA }]);
    expect(await tidyNewPeople()).toBe(0); // you can still change your mind
    await (await removing()).bringBack({ chatId: `${ASHA}@c.us` });
    expect((await people()).total).toBe(1);

    await (await removing()).removeWho({ chatId: `${ASHA}@c.us` });
    await db.q(`update wa_not_leads set created_at = now() - interval '25 hours'`);
    expect(await tidyNewPeople()).toBe(1);
    expect(await db.q('select 1 from wa_messages')).toHaveLength(0);
    expect(await db.q('select 1 from wa_contacts')).toHaveLength(0);
    expect(await take(ASHA, 'Me again', { minutesAgo: 0 })).toBeNull();
  });

  it('nobody decided: deleted after 30 days, but never a lead or a chat from before', async () => {
    await take(ASHA, 'Hi', { name: 'Asha' });
    await take('919800000005', 'Hello', { name: 'Ben' });
    await (await actions()).itsALead('default', '919800000005@c.us');
    await db.q(`insert into wa_messages (session, message_id, chat_id, from_me, body, sent_at, source) values ('default', 'false_x_OLDER', '919800000006@c.us', false, 'Hi', now(), 'n8n_webhook')`);
    await db.q(`update wa_messages set sent_at = now() - interval '31 days'`);
    const { tidyNewPeople } = await import('@/lib/whatsapp/new-people');
    expect(await tidyNewPeople()).toBe(1);
    expect((await db.q<{ chat_id: string }>('select chat_id from wa_messages order by chat_id')).map((r) => r.chat_id)).toEqual(['919800000005@c.us', '919800000006@c.us']);
  });

  it('somebody clearly asking about your work is a lead right away and buzzes, but not on the phone that has the message', async () => {
    await (await import('@/lib/push/own-whatsapp')).saveOwnWhatsApp({ chatId: '919000000099@c.us', session: null, by: 'you' });
    expect(await take(ASHA, 'Hi, I need a website for my clinic', { name: 'Asha' })).toBe('lead');
    await settle();
    expect(phone.map((m) => [m.title, m.body])).toEqual([['Wrote to you on WhatsApp: Asha', '“Hi, I need a website for my clinic”']]);
    expect(toMe).toHaveLength(1);
    expect((await people()).total).toBe(0);

    await (await import('@/lib/push/own-whatsapp')).saveOwnWhatsApp({ chatId: `${MINE}@c.us`, session: null, by: 'you' });
    expect(await take('919800000007', 'What are your charges for SEO?', { name: 'Cara' })).toBe('lead');
    await settle();
    expect(phone).toHaveLength(2);
    expect(toMe).toHaveLength(1);
    expect(await take('919800000008', 'We offer SEO services at low cost')).toBe('new');
  });

  it('a website lead who writes on WhatsApp is the same lead', async () => {
    const { id } = (await db.one<{ id: number }>(`insert into leads (campaign_id, source_row_key, name, phone, phone_norm) select id, 'f1', 'Form Fay', '9800000009', '9800000009' from campaigns where channel = 'website' limit 1 returning id`))!;
    expect(await take('919800000009', 'Hi, I filled in your form')).toBe('lead');
    expect(await db.q('select lead_id, new_person from wa_messages')).toEqual([{ lead_id: id, new_person: false }]);
    expect((await people()).total).toBe(0);
  });

  it('a hidden number becomes callable once WhatsApp tells it', async () => {
    const lid = '888000111222@lid';
    expect(await take(lid, 'Hello', { name: 'Hidden Hal' })).toBe('new');
    const r = (await (await actions()).itsALead('default', lid)) as { leadId: number };
    expect(await db.one('select phone, wa_chat_id from leads where id = $1', [r.leadId])).toEqual({ phone: null, wa_chat_id: lid });
    expect(await take(lid, 'Are you there?', { alt: '919800000010' })).toBe('lead');
    await (await import('@/lib/sync/derive')).deriveLeads();
    await (await import('@/lib/sync/wa-store')).reconcileWhatsApp();
    expect(await db.one('select phone, wa_chat_id from leads where id = $1', [r.leadId])).toEqual({ phone: '+919800000010', wa_chat_id: '919800000010@c.us' });
    expect(await db.q('select 1 from leads')).toHaveLength(1);
    expect(await db.q('select distinct chat_id, lead_id from wa_messages')).toEqual([{ chat_id: '919800000010@c.us', lead_id: r.leadId }]);
  });

  it('switched off for a number: only leads come in from it', async () => {
    await (await actions()).setNewPeopleOn('default', false);
    expect(await take(ASHA, 'I need a website')).toBeNull();
    expect(await take(ASHA, 'Hi', { session: 'outreach2' })).toBe('new');
    await (await actions()).setNewPeopleOn('default', true);
    expect(await take(ASHA, 'Hi')).toBe('new');
    expect((await people()).rows).toHaveLength(1); // one person, two of your numbers
    expect(await (await actions()).setNewPeopleOn('nope', false)).toEqual({ ok: false });
  });

  it('a lead who wrote first and is removed: the chat is deleted a day later and stays out, unless you worked on them', async () => {
    await take(ASHA, 'Hi', { name: 'Asha' });
    await take('919800000011', 'Hi', { name: 'Dev' });
    const { leadId } = (await (await actions()).itsALead('default', `${ASHA}@c.us`)) as { leadId: number };
    const kept = ((await (await actions()).itsALead('default', '919800000011@c.us')) as { leadId: number }).leadId;
    await db.q(`insert into lead_activities (lead_id, kind, body, created_by) values ($1, 'note', 'Met at the market', 'you')`, [kept]);
    expect(await (await removing()).removeWho({ leadIds: [leadId, kept] })).toMatchObject({ ok: true });
    expect(await views()).toMatchObject({ needs: 0, all: 0 });
    const { tidyRemoved } = await import('@/lib/crm/removed');
    expect(await tidyRemoved()).toBe(0); // you can still change your mind
    await db.q(`update leads set removed_at = now() - interval '25 hours'`);
    expect(await tidyRemoved()).toBe(1);
    expect((await db.q<{ id: number }>('select id from leads')).map((r) => r.id)).toEqual([kept]);
    expect(await take(ASHA, 'Hello?', { minutesAgo: 0 })).toBeNull();
    expect((await people()).total).toBe(0);
  });

  it('a yes on a chat beats an earlier removal of the same number', async () => {
    await take(ASHA, 'Hi', { name: 'Asha' });
    const chat = { chatId: `${ASHA}@c.us` };
    const { leadId } = (await (await actions()).itsALead('default', chat.chatId)) as { leadId: number };
    await (await removing()).removeWho({ leadIds: [leadId] });
    await db.q(`update leads set removed_at = now() - interval '2 days'`);
    await (await import('@/lib/crm/removed')).tidyRemoved();
    await (await removing()).bringBack(chat);
    expect(await take(ASHA, 'I need a website now', { name: 'Asha', minutesAgo: 0 })).toBe('lead');
    expect(await db.one('select removed_at from leads')).toEqual({ removed_at: null });
    expect(await views()).toMatchObject({ needs: 1 });
  });
});
