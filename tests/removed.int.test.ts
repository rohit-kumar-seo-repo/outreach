// "Remove": gone from every list, count and alert, and not back after the next read of a sheet, a new message or a new
// form, against a real Postgres (set TEST_DATABASE_URL; skipped otherwise).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PushMessage } from '@/lib/push/send';

vi.mock('@/lib/auth/session', () => ({
  assertSameOrigin: async () => undefined,
  requireSession: async () => ({ email: 'owner@example.com' }),
}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));

const TEST_DB = process.env.TEST_DATABASE_URL;
const d = TEST_DB ? describe : describe.skip;
const SHEET = 'wa_indian_business_sheet';

d('removing people who are not leads', () => {
  let db: typeof import('@/lib/db');
  let phone: PushMessage[] = [];
  let sheet: Record<string, unknown>[] = [];
  let n = 0;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.APP_TIMEZONE = 'Asia/Kolkata';
    process.env.N8N_BRIDGE_URL = 'https://bridge.test/webhook/x';
    process.env.N8N_BRIDGE_KEY = 'test-key';
    db = await import('@/lib/db');
    await db.q('drop schema public cascade');
    await db.q('create schema public');
    await (await import('@/lib/migrate')).migrate(() => undefined);
    await (await import('@/lib/registry/sync')).syncRegistry();
    (await import('@/lib/push/send')).setTransport(async (_s, payload) => void phone.push(JSON.parse(payload)));
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      const { source } = JSON.parse(String(init?.body ?? '{}'));
      return new Response(JSON.stringify({ ok: true, source, rows: source === SHEET ? sheet : [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
  });
  beforeEach(async () => {
    phone = [];
    sheet = [];
    await db.q('truncate leads, inbound_messages, lead_alerts, push_subscriptions, app_state, wa_messages, wa_contacts, wa_threads, wa_sessions, wa_not_leads, removed_people, mail_messages, mailboxes, inbox_threads, audit_log restart identity cascade');
    await db.q(`insert into push_subscriptions (endpoint, p256dh, auth) values ('https://web.push.apple.com/x', 'k', 'a')`);
    await db.q(`insert into wa_sessions (name, status, phone) values ('default', 'WORKING', '919000000001:12')`);
    await db.q(`insert into mailboxes (address, domain, provider) values ('me@example.org', 'example.org', 'test')`);
    await (await import('@/lib/push/settings')).savePushSettings({ quiet: false, morning: false });
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await db?.pool().end();
  });

  const act = () => import('@/app/actions/remove');
  const remove = async (...leadIds: number[]) => (await act()).removeWho({ leadIds });
  const row = (i: number, name: string, mobile: string) => ({ row_number: i, Name: name, 'Mobile Number': mobile, City: 'Delhi', Category: 'Dental', 'Draft Message': 'Hi', 'WhatsApp Outreach Status': 'Sent' });
  const readSheet = async () => {
    const { registry } = await import('@/lib/registry');
    await (await import('@/lib/sync/sheets-sync')).syncOneSource(registry().sources.find((s) => s.key === SHEET)!);
    await derive();
  };
  const derive = async () => (await import('@/lib/sync/derive')).deriveLeads();
  const leadId = async (name: string) => (await db.one<{ id: number }>('select id from leads where name = $1 order by id', [name]))!.id;
  const wrote = async (id: number, body: string, minutesAgo = 5) => {
    await db.q(
      `insert into wa_messages (session, message_id, chat_id, from_me, body, sent_at, source, lead_id, campaign_id)
       select 'default', $2, l.wa_chat_id, false, $3, now() - make_interval(mins => $4), 'live', l.id, l.campaign_id from leads l where l.id = $1`,
      [id, `false_x_${++n}`, body, minutesAgo],
    );
    await (await import('@/lib/sync/intent-sync')).classifyReplies();
    await derive();
  };
  const mail = async (from: string, body: string, lead: number | null, minutesAgo = 5) => {
    await db.q(
      `insert into mail_messages (mailbox_id, folder, uid, message_id, direction, from_addr, from_name, to_addrs, counterpart, subject, sent_at, kind, thread_key, lead_id, campaign_id, is_outreach_reply, body_text)
       values ((select id from mailboxes limit 1), 'INBOX', $1, $2, 'inbound', $3, $3, '{me@example.org}', $3, 'Hello', now() - make_interval(mins => $6), 'message', 't-' || $3, $4, (select campaign_id from leads where id = $4), $4::bigint is not null, $5)`,
      [++n, `<m${n}@x>`, from, lead, body, minutesAgo],
    );
    await (await import('@/lib/sync/intent-sync')).classifyReplies();
    await derive();
  };
  const form = async (o: { name: string; email?: string; phone?: string }) =>
    (await import('@/lib/inbound/ingest')).ingestInbound({
      kind: 'form', source: 'website_form_leads', campaign: (await db.one<{ slug: string }>(`select slug from campaigns where channel = 'website' order by id limit 1`))!.slug, extId: `f${++n}`,
      name: o.name, email: o.email ?? null, phone: o.phone ?? null, company: null, website: null, city: null, title: 'Contact form', body: 'I need a website, please call me',
      intent: 'interested', needsYou: true, link: null, startsAt: null, status: null, details: {}, receivedAt: new Date(),
    });
  /** Where a lead can turn up. */
  const seen = async () => {
    const { listPipeline, stageCounts } = await import('@/lib/crm/queries');
    const { listWaThreads, needsReplyCount } = await import('@/lib/whatsapp/inbox');
    const { listThreads, inboxCounts } = await import('@/lib/metrics/inbox');
    const { badgeCount } = await import('@/lib/push/alerts');
    const list = async (view: string) => (await listPipeline({ view, limit: 50 } as never)).rows.map((r) => r.name);
    const counts = await stageCounts({} as never);
    return {
      leads: await list('all'),
      everyone: await list('contacts'),
      todo: await list('focus'),
      open: counts.new + counts.interested,
      whatsapp: (await listWaThreads({ view: 'all' } as never)).length,
      waBadge: await needsReplyCount(),
      email: (await listThreads({ view: 'all' })).total,
      emailBadge: (await inboxCounts({})).needsYou,
      badge: await badgeCount(),
    };
  };
  const NOBODY = { leads: [], everyone: [], todo: [], open: 0, whatsapp: 0, waBadge: 0, email: 0, emailBadge: 0, badge: 0 };

  it('out of every list and count at once, and still out after the sheet is read again and they write again', async () => {
    sheet = [row(2, 'Clinic A', '9800000001')];
    await readSheet();
    const id = await leadId('Clinic A');
    await wrote(id, 'Yes, I am interested. What is the price?');
    expect(await seen()).toMatchObject({ leads: ['Clinic A'], everyone: ['Clinic A'], todo: ['Clinic A'], open: 1, whatsapp: 1, waBadge: 1, badge: 1 });

    expect(await remove(id)).toEqual({ ok: true, undo: { leadIds: [id] } });
    expect(await seen()).toEqual(NOBODY);

    await readSheet(); // the same row, read again
    sheet = [row(2, 'Clinic A (Delhi)', '+91 98000 00001'), row(9, 'Clinic A', '09800000001')]; // renamed, and added a second time
    await readSheet();
    await wrote(id, 'Hello? Please call me', 0);
    expect(await seen()).toEqual(NOBODY);
    await (await import('@/lib/push/alerts')).runLeadAlerts(new Date());
    expect(phone).toHaveLength(0);
    // One line on the Removed list, which says that they wrote again.
    const { rows, total } = await (await import('@/lib/crm/removed')).removedList();
    expect(total).toBe(1);
    expect(rows[0]).toMatchObject({ leadId: id, againAt: expect.any(Date) });
  });

  it('the same person on another list, in a form or by email is not a new lead', async () => {
    const add = (name: string, channel: string, o: { email?: string; phone?: string }) =>
      db.one<{ id: number }>(
        `insert into leads (campaign_id, source_row_key, name, email, email_norm, phone, phone_norm, last_reply_at) select id, $1, $1, $3, $3, $4, $4, now() from campaigns where channel = $2 order by id limit 1 returning id`,
        [name, channel, o.email ?? null, o.phone ?? null],
      );
    const a = (await add('Bo at the shop', 'email', { email: 'bo@shop.example', phone: '9800000002' }))!.id;
    await add('Bo again', 'whatsapp', { phone: '919800000002' });
    await add('Somebody else', 'email', { email: 'cy@other.example', phone: '9800000003' });
    await derive();
    await remove(a);
    expect((await seen()).everyone).toEqual(['Somebody else']);
    await add('Bo, third list', 'email', { email: 'Bo@Shop.example' });
    await form({ name: 'Bo', phone: '919800000002' });
    await form({ name: 'Bo B', email: 'bo@shop.example' });
    await mail('bo@shop.example', 'Can you send me the price?', null);
    await derive();
    expect(await seen()).toMatchObject({ everyone: ['Somebody else'], email: 0, emailBadge: 0, badge: 0 });
    await (await import('@/lib/push/alerts')).runLeadAlerts(new Date());
    expect(phone).toHaveLength(0);
    // A new person still comes in and buzzes.
    await form({ name: 'Real lead', email: 'real@new.example' });
    await derive();
    await (await import('@/lib/push/alerts')).runLeadAlerts(new Date());
    expect(phone).toHaveLength(1);
    expect((await seen()).todo).toEqual(['Real lead']);
  });

  it('Undo brings everything back as it was', async () => {
    sheet = [row(2, 'Clinic A', '9800000001'), row(3, 'Clinic B', '9800000004')];
    await readSheet();
    const id = await leadId('Clinic A');
    await wrote(id, 'Yes, I am interested. What is the price?');
    await db.q(`insert into lead_activities (lead_id, kind, body, created_by) values ($1, 'note', 'Wants it in January', 'you')`, [id]);
    const before = await seen();
    const r = await remove(id);
    expect(await (await act()).bringBack((r as { undo: { leadIds: number[] } }).undo)).toEqual({ ok: true });
    expect(await seen()).toEqual(before);
    expect(await db.q('select 1 from removed_people')).toHaveLength(0);
    await readSheet();
    expect(await seen()).toEqual(before);
    expect(await (await import('@/lib/crm/removed')).removedList()).toEqual({ rows: [], total: 0 });
  });

  it('several at once, and a number that many leads share does not take the others along', async () => {
    sheet = Array.from({ length: 14 }, (_, i) => row(i + 2, `Shop ${String(i).padStart(2, '0')}`, `98000001${String(i).padStart(2, '0')}`));
    await readSheet();
    await db.q(`update leads set email = 'info@example.com', email_norm = 'info@example.com'`); // a placeholder in the sheet
    const ids = [await leadId('Shop 00'), await leadId('Shop 01'), await leadId('Shop 02')];
    expect(await remove(...ids)).toMatchObject({ ok: true });
    expect((await seen()).everyone).toHaveLength(11);
    expect((await db.q<{ kind: string }>('select distinct kind from removed_people')).map((x) => x.kind)).toEqual(['phone']);
    await (await act()).bringBack({ leadIds: ids });
    expect((await seen()).everyone).toHaveLength(14);
  });

  it('an email conversation: linked to a lead or from somebody who is not one', async () => {
    const id = (await db.one<{ id: number }>(`insert into leads (campaign_id, source_row_key, name, email, email_norm) select id, 'e1', 'Edie', 'edie@x.example', 'edie@x.example' from campaigns where channel = 'email' order by id limit 1 returning id`))!.id;
    await mail('edie@x.example', 'Yes please, what does it cost?', id);
    await mail('promo@seller.example', 'Are you interested in our leads?', null);
    expect((await seen()).email).toBe(2);
    const { removeWho, bringBack } = await act();
    expect(await removeWho({ thread: 't-promo@seller.example' })).toEqual({ ok: true, undo: { email: 'promo@seller.example' } });
    expect((await seen()).email).toBe(1);
    expect(await removeWho({ thread: 't-edie@x.example' })).toEqual({ ok: true, undo: { leadIds: [id] } });
    expect(await seen()).toMatchObject({ email: 0, emailBadge: 0, leads: [] });
    await mail('promo@seller.example', 'Just checking in', null, 0);
    expect((await seen()).email).toBe(0);
    const { rows } = await (await import('@/lib/crm/removed')).removedList('PROMO');
    expect(rows).toMatchObject([{ email: 'promo@seller.example', againAt: expect.any(Date) }]);
    await bringBack({ email: 'promo@seller.example' });
    await bringBack({ leadIds: [id] });
    expect((await seen()).email).toBe(2);
    expect(await removeWho({ thread: 'nothing' })).toMatchObject({ ok: false });
    expect(await removeWho({ leadIds: [999999, -1, 1.5] })).toMatchObject({ ok: false });
  });
});
