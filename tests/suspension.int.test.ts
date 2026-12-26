// The suspension list against a real Postgres (set TEST_DATABASE_URL; skipped otherwise). n8n is replaced by a small
// stand-in that keeps the sheet rows, so what the app writes can be checked.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { suspensionSample, suspensionSamples } from '@/cli/seed-suspension';
import type { Row } from '@/lib/suspension/plan';

const TEST_DB = process.env.TEST_DATABASE_URL;
const d = TEST_DB ? describe : describe.skip;

d('suspension leads', () => {
  let db: typeof import('@/lib/db');
  let changes: typeof import('@/lib/suspension/changes');
  let sheet: Row[] = [];
  let calls: { id: string; set: Record<string, string> }[] = [];
  let answer: 'ok' | 'down' | 'refuse' = 'ok';

  const read = async () => {
    const { registry } = await import('@/lib/registry');
    const { syncOneSource } = await import('@/lib/sync/sheets-sync');
    const { deriveLeads } = await import('@/lib/sync/derive');
    await syncOneSource(registry().sources.find((s) => s.key === 'suspension_leads_sheet')!, { rows: sheet.map((r) => ({ ...r })) });
    await deriveLeads();
  };
  const id = async (key: string) => (await db.one<{ id: number }>(`select id from leads where raw->>'Lead ID' = $1`, [key]))!.id;
  const inSheet = (key: string) => sheet.find((r) => r['Lead ID'] === key)!;
  const lead = async (key: string) => (await db.one<Record<string, unknown>>(`select * from leads where raw->>'Lead ID' = $1`, [key]))!;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.APP_TIMEZONE = 'Asia/Kolkata';
    process.env.N8N_BRIDGE_URL = 'https://n8n.example/webhook/outreach-dashboard-bridge';
    process.env.N8N_BRIDGE_KEY = 'test-key';
    db = await import('@/lib/db');
    await db.q('drop schema public cascade');
    await db.q('create schema public');
    await (await import('@/lib/migrate')).migrate(() => undefined);
    await (await import('@/lib/registry/sync')).syncRegistry();
    changes = await import('@/lib/suspension/changes');
    vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
      expect(String(url)).toBe('https://n8n.example/webhook/outreach-dashboard-suspension');
      const body = JSON.parse(String(init?.body)) as (typeof calls)[number];
      calls.push(body);
      if (answer === 'down') return new Response('bad gateway', { status: 502 });
      if (answer === 'refuse') return new Response(JSON.stringify({ ok: false, error: 'no' }), { status: 400, headers: { 'content-type': 'application/json' } });
      const row = inSheet(body.id);
      Object.assign(row, body.set);
      return new Response(JSON.stringify({ ok: true, row }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
  });
  beforeEach(async () => {
    await db.q('truncate leads, sheet_updates, wa_messages, removed_people, integration_errors restart identity cascade');
    sheet = suspensionSamples();
    calls = [];
    answer = 'ok';
    await read();
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await db?.pool().end();
  });

  it('reads the list: leads without the on/off row, stages from the status, and the on/off state', async () => {
    const { switchState } = await import('@/lib/suspension/switch');
    expect((await db.q('select 1 from leads')).length).toBe(8);
    expect((await switchState())?.on).toBe(true);
    expect((await lead('S307')).stage).toBe('contacted');
    expect((await lead('S308')).stage).toBe('lost');
    expect((await lead('S302')).stage).toBeNull();
    expect(await lead('S301')).toMatchObject({ category: 'Google Ads suspended', city: 'Sample City A' });
    // Asked again: the stage that came from the sheet goes away, one you picked stays.
    await db.q(`update leads set stage = 'meeting', stage_source = 'manual' where raw->>'Lead ID' = 'S308'`);
    inSheet('S307').Status = 'Asked';
    inSheet('S308').Status = 'Asked';
    await read();
    expect((await lead('S307')).stage).toBeNull();
    expect((await lead('S308')).stage).toBe('meeting');
  });

  it('groups the list, and the page of one lead says the same', async () => {
    const { suspensionList, leadPlan, suspensionSummary } = await import('@/lib/suspension/list');
    const { leads, state } = await suspensionList();
    expect(state?.on).toBe(true);
    expect(leads.map((x) => `${x.lead.name}: ${x.plan.group}`)).toEqual([
      'Sample Print Shop: you',
      'Sample Travel Desk: you',
      'Sample Hill Resort: next',
      'Sample Coaching Classes and Training Institute: next',
      'Sample Movers: waiting',
      'Sample Diagnostics: you',
      'Sample Furniture: yours',
      'Sample Jewellers: done',
    ].sort((a, b) => leads.findIndex((x) => a.startsWith(x.lead.name!)) - leads.findIndex((x) => b.startsWith(x.lead.name!))));
    expect(leads[0].plan.group).toBe('you');
    expect(leads.at(-1)!.plan.group).toBe('done');
    expect(await leadPlan(await id('S302'))).toMatchObject({ on: true, plan: { status: 'Approved', canHold: true }, problem: { policy: 'Unacceptable Business Practices', appeals: 3 } });
    expect((await suspensionSummary())?.line).toBe('2 need you. 1 waits for your OK.');
    // A lead of another list has no plan.
    expect(await leadPlan(999_999)).toBeNull();
  });

  it('approve, hold back and a new text reach the sheet, and what is not allowed does not', async () => {
    const { approval, hold } = await import('@/lib/suspension/plan');
    const s1 = await id('S301');
    expect(await changes.saveChange(s1, approval(inSheet('S301')))).toEqual({ ok: true });
    expect(inSheet('S301')).toMatchObject({ Status: 'Approved', 'Email Status': 'Approved' });
    expect(await lead('S301')).toMatchObject({ sheet_status: 'Approved', sheet_state: 'queued' });
    expect(await changes.saveChange(s1, hold(inSheet('S301')))).toEqual({ ok: true });
    expect(inSheet('S301')).toMatchObject({ Status: 'Draft', 'Email Status': 'Draft' });
    expect(await changes.saveChange(s1, { 'Message 1': 'Hi, a better text' })).toEqual({ ok: true });
    expect((await lead('S301')).raw).toMatchObject({ 'Message 1': 'Hi, a better text' });
    const before = calls.length;
    expect(await changes.saveChange(await id('S304'), { 'Message 1': 'Too late now' })).toMatchObject({ ok: false, error: 'This message has already gone out.' });
    expect(await changes.saveChange(await id('S304'), { Status: 'Approved' })).toMatchObject({ ok: false });
    expect(calls.length).toBe(before);
    // The sheet moved on in the meantime, or n8n is away: nothing changes here either, and you are told.
    answer = 'refuse';
    expect(await changes.saveChange(await id('S302'), { Status: 'Draft' })).toMatchObject({ ok: false, error: expect.stringContaining('not allow') });
    answer = 'down';
    expect(await changes.saveChange(await id('S302'), { Status: 'Draft' })).toMatchObject({ ok: false, error: expect.stringContaining('try again') });
    expect((await lead('S302')).sheet_status).toBe('Approved');
  });

  it('taking a lead over stops the automation, also when n8n is away for a moment', async () => {
    const asked = await id('S304');
    answer = 'down';
    expect(await changes.tellSheet([asked, 999_999], 'talking', 'me')).toBe(1);
    // The app already treats it as yours.
    const { leadPlan } = await import('@/lib/suspension/list');
    expect((await leadPlan(asked))?.plan).toMatchObject({ status: 'Rohit Talking', automatic: false });
    expect(await changes.deliverUpdates()).toEqual({ saved: 0, open: 1 });
    // Not twice in the same minute.
    expect(await changes.deliverUpdates()).toEqual({ saved: 0, open: 1 });
    expect(calls.length).toBe(1);
    answer = 'ok';
    await db.q(`update sheet_updates set next_try_at = now()`);
    expect(await changes.deliverUpdates()).toEqual({ saved: 1, open: 0 });
    expect(inSheet('S304').Status).toBe('Rohit Talking');
    // Again: nothing to do.
    expect(await changes.tellSheet([asked], 'talking', 'me')).toBe(0);
    // "Done" only counts for somebody who wrote back.
    expect(await changes.tellSheet([await id('S302'), await id('S305')], 'done', 'me')).toBe(1);
  });

  it('warns you when the sheet cannot be told for a while', async () => {
    answer = 'down';
    await changes.tellSheet([await id('S304')], 'talking', 'me');
    for (let i = 0; i < 5; i++) {
      await db.q(`update sheet_updates set next_try_at = now()`);
      await changes.deliverUpdates();
    }
    const open = () => db.q<{ message: string }>(`select message from integration_errors where resolved_at is null`);
    expect((await open())[0]?.message).toContain('may still go out');
    answer = 'ok';
    await db.q(`update sheet_updates set next_try_at = now()`);
    await changes.deliverUpdates();
    expect(await open()).toEqual([]);
  });

  it('Remove closes the lead in the sheet, Bring back returns it to where it was', async () => {
    const { removeLeads, bringBackLeads } = await import('@/lib/crm/removed');
    const s2 = await id('S302');
    await removeLeads([s2], 'me');
    await changes.keepInStep();
    expect(inSheet('S302').Status).toBe('Closed');
    expect(await changes.followRemoved()).toBe(0);
    await bringBackLeads([s2]);
    await changes.keepInStep();
    expect(inSheet('S302').Status).toBe('Approved');
    expect(await changes.followRemoved()).toBe(0);
  });

  it('a number that is not on WhatsApp shows up on Today to call, once', async () => {
    const { listPipeline } = await import('@/lib/crm/queries');
    const { present } = await import('@/lib/crm/present');
    expect(await changes.remindToCall()).toBe(1);
    const card = (await listPipeline({ view: 'focus' })).rows.find((r) => r.name === 'Sample Diagnostics')!;
    expect(present(card).next).toMatchObject({ kind: 'call', label: 'Not on WhatsApp: call them' });
    await db.q('update leads set manual_followup_at = null');
    expect(await changes.remindToCall()).toBe(0);
  });

  it('a yes needs you right away, a no does not, and the hello of a lead is not lost', async () => {
    const { listPipeline } = await import('@/lib/crm/queries');
    const { classifyReplies } = await import('@/lib/sync/intent-sync');
    sheet.push(suspensionSample('S309', 'Sample Hello', { Status: 'Asked', 'Asked At': new Date(Date.now() - 3600_000).toISOString() }));
    await read();
    const say = async (key: string, body: string) =>
      db.q(
        `insert into wa_messages (session, message_id, chat_id, from_me, body, sent_at, source, lead_id, campaign_id)
         select 'default', 'false_' || l.wa_chat_id || '_' || $1, l.wa_chat_id, false, $2, now() - interval '5 minutes', 'waha_api', l.id, l.campaign_id from leads l where l.raw->>'Lead ID' = $1`,
        [key, body],
      );
    await say('S304', 'Yes still suspended');
    await say('S305', 'No, it is solved now');
    await say('S309', 'Hello');
    await classifyReplies();
    await (await import('@/lib/sync/derive')).deriveLeads();
    const names = async (lane: 'now' | 'today') => (await listPipeline({ view: 'focus', lane })).rows.map((r) => `${r.name}: ${r.replyIntent}`).sort();
    expect(await names('now')).toEqual(['Sample Movers: interested']);
    expect(await names('today')).toEqual(['Sample Hello: other']); // visible, but no buzz
  });

  it('an answer to the backup email buzzes too, also from another address of the business', async () => {
    const { runMatching } = await import('@/lib/sync/matching');
    const { classifyReplies } = await import('@/lib/sync/intent-sync');
    const { runLeadAlerts } = await import('@/lib/push/alerts');
    const mailed = (n: number, name: string, over: Row = {}) =>
      suspensionSample(`S32${n}`, name, { Status: 'Followed Up', 'Asked At': new Date(Date.now() - 80 * 3600_000).toISOString(), Email: `owner@business${n}.invalid`, 'Email Subject': `Sample subject ${n}`, 'Email Status': 'Sent', 'Email Sent At': new Date(Date.now() - 3600_000).toISOString(), ...over });
    sheet.push(mailed(1, 'Same Address'), mailed(2, 'Colleague'), mailed(3, 'Other Mailbox', { Email: 'sample.three@gmail.com' }), mailed(4, 'Says No'), mailed(5, 'Silent', { Email: 'sample.five@gmail.com' }), mailed(6, 'Away'));
    await read();
    const box = (await db.one<{ mailbox_id: number }>(`select mailbox_id from send_attempts where channel = 'email' and mailbox_id is not null limit 1`))!.mailbox_id;
    let uid = 0;
    const mail = (from: string, subject: string, body: string, kind = 'message') =>
      db.q(
        `insert into mail_messages (mailbox_id, folder, uid, direction, kind, sent_at, from_addr, counterpart, subject, body_text, thread_key, body_fetched_at) values ($1, 'INBOX', $2::int, 'inbound', $6, now() - interval '5 minutes', $3, $3, $4, $5, 't' || $2::int, now())`,
        [box, ++uid, from, subject, body, kind],
      );
    await mail('owner@business1.invalid', 'A new subject', 'Yes, please help us');
    await mail('accounts@business2.invalid', 'Hello', 'Can you tell me how long it takes?');
    await mail('sample.owner@gmail.com', 'Re: RE: Sample subject 3', 'We changed the website last month');
    await mail('owner@business4.invalid', 'Re: Sample subject 4', 'Not interested');
    await mail('stranger@gmail.com', 'Buy our leads', 'Best price for you');
    await mail('owner@business6.invalid', 'Automatic reply: Sample subject 6', 'I am away', 'auto_reply');
    await runMatching();
    await classifyReplies();
    await (await import('@/lib/sync/derive')).deriveLeads();
    await runLeadAlerts();
    const titles = async () => (await db.q<{ title: string }>(`select title from lead_alerts order by title`)).map((r) => r.title);
    expect(await titles()).toEqual(['Asked a question: Colleague', 'Said yes: Same Address', 'Wrote back: Other Mailbox']);
    await runMatching();
    await runLeadAlerts();
    expect(await titles()).toHaveLength(3); // once each
  });
});
