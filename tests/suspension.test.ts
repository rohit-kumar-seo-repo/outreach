import { describe, expect, it } from 'vitest';
import { classifyReply, classifySuspensionReply } from '../src/lib/crm/intent';
import { registry } from '../src/lib/registry';
import { suspensionUrl } from '../src/lib/suspension/changes';
import { afterCall, approval, dayText, hold, planOf, plannedMessages, refuse, type Row } from '../src/lib/suspension/plan';
import { asProblem, problemLine, problemOf } from '../src/lib/suspension/problem';
import { extractFromExecution, type N8nExecution } from '../src/lib/sync/n8n-extract';
import { nextStep } from '../src/lib/crm/nextstep';
import { ruleReplies, ruleWant, type BriefFacts } from '../src/lib/brief/rules';
import { summaryLine } from '../src/lib/suspension/list';
import { mapRows } from '../src/lib/sync/sheet-mapping';

// Invented businesses; the sentences have the shape the list is written in.
const lead = (over: Row = {}): Row => ({
  row_number: 3,
  'Lead ID': 'S101',
  'Business Name': 'Sample Print Shop',
  'WhatsApp Number': '919000000101',
  Status: 'Approved',
  'Send From': '2026-12-28',
  'Message 1': 'Hi, is your account still suspended?',
  'Meet Message': 'Can we do a short Google Meet?',
  'Follow-up Message': 'Hi, just checking if you still need help.',
  'Post Link': 'https://support.google.com/google-ads/thread/100000001',
  Notes: 'Pune, reservations line, post written by an agency',
  Email: 'owner@print.example',
  'Email Subject': 'Your suspended account',
  'Email Body':
    'Hello Sample Print Shop team,\n\nI messaged you on WhatsApp about your Google Ads Community post. You mentioned an Unacceptable Business Practices suspension, printer ads added by an outside agency, and three rejected appeals.\n\nWe have fixed many suspension cases, including one under this same policy after nine rejected appeals.\n\nIf it is still suspended, can we talk?',
  'Email Body (WhatsApp failed)': 'Hello Sample Print Shop team,\n\nI saw your Google Ads Community post.',
  'Email Send From': '2026-12-29',
  'Email Status': 'Approved',
  Claim: 'wa 1',
  ...over,
});
const now = new Date('2026-12-26T04:00:00Z'); // Saturday 9:30 in India

describe('what is wrong with their account', () => {
  it('reads policy, appeals and what they said from the email, never from the part about you', () => {
    expect(problemOf(lead())).toEqual({ policy: 'Unacceptable Business Practices', appeals: 3, more: 'Printer ads added by an outside agency', contact: 'Reservations line, post written by an agency', research: null, post: 'https://support.google.com/google-ads/thread/100000001' });
    const one = problemOf(lead({ 'Email Body': "Hello,\n\nI messaged on WhatsApp about a Google Ads Community post on the resort's Unacceptable Business Practices suspension and rejected appeal.\n\nWe have fixed many.", Notes: 'Goa' }));
    expect(one).toMatchObject({ policy: 'Unacceptable Business Practices', appeals: 1, more: null, contact: null });
    const unknown = problemOf(lead({ 'Email Body': 'Hello,\n\nI messaged you about your Google Ads Community post on the ABC account suspension.\n\nWe have fixed many, including one where four appeals had already been rejected.', 'Post Link': 'javascript:alert(1)' }));
    expect(unknown).toMatchObject({ policy: null, appeals: null, more: null, post: null });
    expect(problemOf({})).toEqual({ policy: null, appeals: null, more: null, contact: null, research: null, post: null });
  });
  it('reads the remarks under the first line of Notes', () => {
    const row = lead({ 'Email Body': '', Notes: 'Pune, number from their site\nMisrepresentation, 5 rejected appeals\nAsk for the owner, not the desk' });
    expect(problemOf(row)).toMatchObject({ policy: 'Misrepresentation', appeals: 5, contact: 'Number from their site', research: 'Misrepresentation, 5 rejected appeals\nAsk for the owner, not the desk' });
    const src = registry().sources.find((s) => s.key === 'suspension_leads_sheet')!;
    expect(mapRows(src, [lead({ Notes: 'Agra\nMisrepresentation' })])[0].city).toBe('Agra');
  });
  it('says it in one line', () => {
    expect(problemLine({ policy: 'Unacceptable Business Practices', appeals: 4 })).toBe('Unacceptable Business Practices, 4 appeals rejected');
    expect(problemLine({ policy: null, appeals: 1 })).toBe('1 appeal rejected');
    expect(problemLine({ policy: null, appeals: null })).toBe('Suspended, they did not say why');
    expect(asProblem({ policy: 'X', appeals: 2 })).toMatchObject({ policy: 'X', appeals: 2, more: null });
    expect(asProblem('x')).toBeNull();
  });
});

describe('the list in the app', () => {
  const src = registry().sources.find((s) => s.key === 'suspension_leads_sheet')!;
  it('takes the leads, not the switch row, with whole texts and without the locks', () => {
    const long = 'x'.repeat(900);
    const got = mapRows(src, [{ 'Lead ID': 'SWITCH', Status: 'ON' }, { 'Lead ID': '', Status: '' }, lead({ 'Message 1': long })]);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ rowKey: 'S101', name: 'Sample Print Shop', waChatId: '919000000101@c.us', city: 'Pune', category: 'Google Ads suspended', sheetState: 'queued', scheduledDate: '2026-12-28', history: [] });
    expect(got[0].raw['Message 1']).toBe(long);
    expect(got[0].raw).not.toHaveProperty('Claim');
    expect(got[0].raw.suspension).toMatchObject({ appeals: 3 });
  });
  it('records each message with its own time, and the backup email as an email', () => {
    const [l] = mapRows(src, [lead({ Status: 'Meet Asked', 'Asked At': '2026-12-28T08:40:00.000Z', 'Follow-up At': '2026-12-31T08:40:00.000Z', 'Meet Asked At': '2027-01-01T06:00:00.000Z', 'Email Sent At': '2026-12-29T05:45:00.000Z', 'Email Status': 'Sent' })]);
    expect(l.history.map((h) => [h.step, h.channel, h.result, h.recipient])).toEqual([
      [0, 'whatsapp', 'accepted', '919000000101@c.us'],
      [1, 'whatsapp', 'accepted', '919000000101@c.us'],
      [2, 'whatsapp', 'accepted', '919000000101@c.us'],
      [3, 'email', 'accepted', 'owner@print.example'],
    ]);
    expect(l.history[3].sender).toContain('@');
    expect(l.sheetState).toBe('sent');
    const [failed] = mapRows(src, [lead({ Status: 'Failed', 'Asked At': '2026-12-28T08:40:00.000Z' })]);
    expect(failed.history.map((h) => h.result)).toEqual(['failed']);
  });
  it('reads the sending workflows: first question or reminder, and the email by its own channel', () => {
    // One node after the other, each fed by the one before it.
    const run = (workflowId: string, nodes: [string, Record<string, unknown>][]): N8nExecution => ({
      id: '9',
      workflowId,
      status: 'success',
      data: {
        resultData: {
          runData: Object.fromEntries(
            nodes.map(([name, json], i) => [name, [{ startTime: 1798447200000 + i, source: i ? [{ previousNode: nodes[i - 1][0] }] : [], data: { main: [[{ json, pairedItem: { item: 0 } }]] } }]]),
          ),
        },
      },
    });
    const wf = (id: string) => registry().workflows.find((w) => w.id === id)!;
    const all = (id: string, nodes: [string, Record<string, unknown>][]) => extractFromExecution(run(id, nodes), wf(id)).attempts;
    const wa = all('lTlsLZSFlDukxdgP', [['Decide Send', { kind: 'followup' }], ['Claim Held?', { id: 'S101', chatId: '919000000101@c.us', text: 'Hi' }], ['Send WhatsApp', { key: { id: 'AB' } }]]);
    expect(wa).toHaveLength(1);
    expect(wa[0]).toMatchObject({ channel: 'whatsapp', step: 1, leadRowKey: 'S101', recipient: '919000000101@c.us' });
    const mail = all('Y5t0X3P0Q5RwqBzN', [['Send Only', { id: 'S101', payload: { to: ['owner@print.example'], subject: 'Your suspended account' } }], ['Send Email', { statusCode: 200, body: {} }]]);
    expect(mail[0]).toMatchObject({ channel: 'email', step: 3, recipient: 'owner@print.example', subject: 'Your suspended account', result: 'accepted' });
    const refused = all('Y5t0X3P0Q5RwqBzN', [['Send Only', { id: 'S101', payload: { to: ['owner@print.example'] } }], ['Send Email', { statusCode: 422, body: { message: 'no' } }]]);
    expect(refused[0].result).toBe('failed');
  });
});

describe('what happens next, in plain words', () => {
  const line = (over: Row, on = true, at = now) => planOf(lead(over), on, at).line;
  it('approved: the day and hour of the first message', () => {
    expect(line({})).toBe('First WhatsApp message goes out Mon 28 Dec, 9 AM to 6 PM.');
    expect(line({ 'Send From': '2026-12-20' })).toBe('First WhatsApp message goes out today, 9 AM to 6 PM.');
    expect(line({ 'Send From': '2026-12-20' }, true, new Date('2026-12-26T12:30:00Z'))).toBe('First WhatsApp message goes out tomorrow, 9 AM to 6 PM.');
    expect(line({}, false)).toBe('Paused. Was planned for Mon 28 Dec, 9 AM to 6 PM.');
    expect(planOf(lead({ 'Send From': '' }), true, now)).toMatchObject({ group: 'you', line: expect.stringContaining('no start date') });
  });
  it('asked: when the reminder and the email follow', () => {
    const asked = { Status: 'Asked', 'Asked At': '2026-12-26T08:40:00.000Z' };
    expect(line(asked, true, new Date('2026-12-26T12:00:00Z'))).toBe('Asked today. Reminder Tue 29 Dec, 9 AM to 6 PM, if there is no answer. An email goes out Tue 29 Dec, 11 AM to 12.');
    expect(line({ ...asked, 'Email Status': 'Draft' }, true, new Date('2026-12-26T12:00:00Z'))).not.toContain('email');
  });
  it('the other states, and who is in which group', () => {
    const g = (over: Row) => planOf(lead(over), true, now).group;
    expect(['Draft', 'Needs Rohit', 'Approved', 'Asked', 'Meet Asked', 'No WhatsApp', 'Rohit Talking', 'Closed'].map((s) => g({ Status: s }))).toEqual(['you', 'you', 'next', 'waiting', 'waiting', 'you', 'yours', 'done']);
    expect(planOf(lead({ Status: 'something new' }), true, now)).toMatchObject({ status: 'Draft', automatic: false });
    expect(line({ Status: 'No WhatsApp' })).toBe('This number is not on WhatsApp, so call them. An email goes out Tue 29 Dec, 11 AM to 12.');
    expect(afterCall(planOf(lead({ Status: 'No WhatsApp' }), true, now))).toMatchObject({ group: 'waiting', line: 'This number is not on WhatsApp. You called them. An email goes out Tue 29 Dec, 11 AM to 12.' });
    expect(line({ Status: 'Closed', 'Reply Type': 'NO' })).toBe('Said no. Closed.');
  });
  it('lists the messages with what is still open', () => {
    const states = (over: Row) => plannedMessages(lead(over), now).map((m) => `${m.id}:${m.state}${m.column ? '*' : ''}`);
    expect(states({})).toEqual(['first:next*', 'reminder:maybe*', 'meet:maybe*', 'email:next']);
    expect(states({ Status: 'Draft' })).toEqual(['first:maybe*', 'reminder:maybe*', 'meet:maybe*', 'email:maybe']);
    expect(states({ Status: 'Rohit Talking', 'Asked At': '2026-12-25T08:40:00Z' })).toEqual(['first:sent', 'reminder:off', 'meet:off', 'email:off']);
    expect(states({ Status: 'Meet Asked', 'Asked At': '2026-12-25T08:40:00Z', 'Meet Asked At': '2026-12-25T09:00:00Z', 'Last Reply': 'yes' })).toEqual(['first:sent', 'reminder:off', 'meet:sent', 'email:off']);
    expect(plannedMessages(lead({ Status: 'No WhatsApp' }), now)[3].text).toContain('I saw your');
    expect(plannedMessages(lead({ Email: '' }), now)).toHaveLength(3);
    expect(plannedMessages(lead({ 'Email Send From': '2027-01-02' }), now)[3].when).toContain('Mon 4 Jan'); // no emails on a weekend
  });
  it('knows the leads with two questions, and the hours of numbers abroad', () => {
    const two = { 'Meet Message': 'Thank you. I saw a post about a suspended account. Are you looking for help with it?' };
    expect(plannedMessages(lead(two), now).find((m) => m.id === 'meet')!.title).toBe('Second question');
    expect(line({ ...two, Status: 'Meet Due' })).toBe('It is the right number. The question about help goes out in a few minutes.');
    expect(line({ ...two, Status: 'Meet Asked' })).toBe('It is the right number. Asked if they want help, waiting for the answer.');
    expect(line({ Status: 'Meet Due' })).toBe('Said yes. The Google Meet request goes out in a few minutes.');
    const today = (number: string, at: string) => line({ 'WhatsApp Number': number, 'Send From': '2026-12-20' }, true, new Date(at)).replace('First WhatsApp message goes out ', '');
    expect(today('15550100001', '2026-12-26T18:00:00Z')).toBe('today, 9 AM to 6 PM their time.'); // 11:30 PM in India
    expect(today('34600000001', '2026-12-26T16:50:00Z')).toBe('today, 9 AM to 6 PM their time.');
    expect(today('34600000001', '2026-12-26T17:00:00Z')).toBe('tomorrow, 9 AM to 6 PM their time.'); // 6 PM in Spain
    expect(today('919000000101', '2026-12-26T12:20:00Z')).toBe('today, 9 AM to 6 PM.');
  });

  it('names days', () => {
    expect([dayText('2026-12-26', now), dayText('2026-12-27', now), dayText('2027-01-04', now)]).toEqual(['today', 'tomorrow', 'Mon 4 Jan']);
  });
});

describe('what may be changed', () => {
  const asked = { Status: 'Asked', 'Asked At': '2026-12-25T08:40:00Z' };
  it('approve and hold only before the first message', () => {
    expect(refuse(lead({ Status: 'Draft' }), { Status: 'Approved' }, now)).toBeNull();
    expect(refuse(lead(), { Status: 'Draft' }, now)).toBeNull();
    expect(refuse(lead(asked), { Status: 'Approved' }, now)).toContain('already gone out');
    expect(refuse(lead(asked), { Status: 'Draft' }, now)).toContain('already gone out');
    expect(refuse(lead({ Status: 'Draft', 'Send From': '' }), { Status: 'Approved' }, now)).toContain('Pick the day');
    expect(refuse(lead({ Status: 'Draft', 'Send From': '' }), { Status: 'Approved', 'Send From': '2026-12-26' }, now)).toBeNull();
    expect(refuse(lead({ Status: 'Draft', 'Message 1': '' }), { Status: 'Approved' }, now)).toContain('not written');
  });
  it('taking over always works, going back only to where it was', () => {
    for (const Status of ['Draft', 'Approved', 'Asked', 'Meet Due', 'Needs Rohit', 'Closed']) expect(refuse(lead({ Status }), { Status: 'Rohit Talking' }, now)).toBeNull();
    expect(refuse(lead({ ...asked, Status: 'Closed' }), { Status: 'Asked' }, now)).toBeNull();
    expect(refuse(lead({ Status: 'Closed' }), { Status: 'Asked' }, now)).toBeTruthy();
    expect(refuse(lead(asked), { Status: 'Meet Due' }, now)).toBeTruthy();
    expect(refuse(lead({ Status: 'Needs Rohit' }), { Status: 'No WhatsApp' }, now)).toBeTruthy();
  });
  it('texts and days while they are still ahead', () => {
    expect(refuse(lead(asked), { 'Message 1': 'Hello again' }, now)).toContain('already gone out');
    expect(refuse(lead(asked), { 'Follow-up Message': 'Hello again' }, now)).toBeNull();
    expect(refuse(lead(), { 'Message 1': '  ' }, now)).toBeTruthy();
    expect(refuse(lead(), { 'Message 1': 'x'.repeat(701) }, now)).toBeTruthy();
    expect(refuse(lead(), { 'Send From': '2026-12-25' }, now)).toBeTruthy();
    expect(refuse(lead(), { 'Send From': '2026-02-31' }, now)).toBeTruthy();
    expect(refuse(lead(), { Claim: 'x' } as never, now)).toBeTruthy();
    expect(refuse(lead(), {}, now)).toBeTruthy();
  });
  it('uses its own webhook next to the bridge', () => {
    expect(suspensionUrl('https://n8n.example/webhook/abc')).toBe('https://n8n.example/webhook/outreach-dashboard-suspension');
  });
});

describe('answers to "is it still suspended?"', () => {
  it.each([
    ['Yes', 'interested'],
    ['yes still suspended', 'interested'],
    ['Yes, our account is blocked', 'interested'],
    ['No, not sorted yet', 'interested'],
    ['not resolved', 'interested'],
    ['No still suspended', 'interested'],
    ['abhi tak theek nahi hua', 'interested'],
    ['Haan ji', 'interested'],
    ['It is still suspended, can you call me?', 'callback'],
    ['Yes still suspended. How much do you charge?', 'question'],
    ["It's already sorted, thanks", 'not_interested'],
    ['Account is active now', 'not_interested'],
    ['no longer suspended', 'not_interested'],
    ['not suspended', 'not_interested'],
    ['No thanks', 'not_interested'],
    ['Please stop messaging me', 'unsubscribe'],
    ['Tomorrow 4 pm', 'later'],
    ['Thank you for contacting us, our team will reply shortly', 'auto'],
    ['No, it is solved now', 'not_interested'],
    ['no we got it back', 'not_interested'],
    ['Our account was suspended but now its live', 'not_interested'],
    ['theek ho gaya', 'not_interested'],
    ['theek hai', 'interested'],
    ['No, not yet', 'interested'],
    ['abhi nahi hua', 'interested'],
    ['We are working on it', 'other'],
    ['I want it fixed', 'other'],
    ['Get back to me tomorrow', 'later'],
  ])('%s → %s', (text, intent) => expect(classifySuspensionReply(text)).toBe(intent));
  it('leaves every other campaign as it was', () => expect(classifyReply('blocked')).toBe('unsubscribe'));
});

describe('approving and holding back', () => {
  it('keeps your days, and never lets the email go out before the first message', () => {
    expect(approval(lead({ Status: 'Draft', 'Email Status': 'Draft' }), now)).toEqual({ Status: 'Approved', 'Email Status': 'Approved' });
    // Held back for so long that both days are over.
    expect(approval(lead({ Status: 'Draft', 'Send From': '2026-12-01', 'Email Send From': '2026-12-03' }), now)).toEqual({ Status: 'Approved', 'Email Send From': '2026-12-28' });
    expect(approval(lead({ Status: 'Draft', 'Send From': '', 'Email Body': '' }), now)).toEqual({ Status: 'Approved', 'Send From': '2026-12-26' });
    for (const over of [{ Status: 'Draft' }, { Status: 'Draft', 'Send From': '' }, { Status: 'Draft', 'Send From': '2026-12-01', 'Email Send From': '' }]) expect(refuse(lead(over), approval(lead(over), now), now)).toBeNull();
    expect(hold(lead())).toEqual({ Status: 'Draft', 'Email Status': 'Draft' });
    expect(hold(lead({ 'Email Status': 'Sent' }))).toEqual({ Status: 'Draft' });
  });
  it('says on Today what is going on, in one line', () => {
    expect(summaryLine([lead(), lead(), lead({ 'Send From': '2027-01-04' })].map((row) => ({ row })), true, now)).toBe('2 go out Mon 28 Dec, 9 AM to 6 PM.');
    expect(summaryLine([lead({ Status: 'Draft' }), lead()].map((row) => ({ row })), false, now)).toBe('1 waits for your OK. Sending is off.');
    expect(summaryLine([lead({ Status: 'Needs Rohit' }), lead({ Status: 'Asked', 'Asked At': '2026-12-25T08:40:00Z' })].map((row) => ({ row })), true, now)).toBe('1 needs you. 1 waiting for an answer.');
    expect(summaryLine([lead({ Status: 'Closed' })].map((row) => ({ row })), true, now)).toBe('1 lead, nothing planned.');
  });
});

describe('answering a suspension lead', () => {
  const facts = (over: Partial<BriefFacts> = {}): BriefFacts => ({ mode: 'reply', channel: 'whatsapp', intent: 'interested', text: 'Yes still suspended', category: 'Google Ads suspended', city: 'Pune', waitedDays: 0, me: 'Sam', suspension: 'Unacceptable Business Practices, 3 appeals rejected', ...over });
  it('offers a Google Meet, never a price or a promise', () => {
    expect(ruleWant(facts())).toBe('Unacceptable Business Practices, 3 appeals rejected. It is still suspended. Wants help.');
    for (const over of [{}, { intent: 'question', text: 'How much do you charge?' }, { intent: 'question', text: 'How will you do it?' }, { intent: 'other', text: 'Hello' }, { mode: 'checkin' as const }]) {
      const all = ruleReplies(facts(over));
      expect(all.length).toBeGreaterThan(0);
      expect(all[0]).toContain('Google Meet');
      for (const t of all) expect(t).not.toMatch(/₹|\brs\b|guarantee|100%|budget/i);
    }
  });
  it('confirms a time they give', () => {
    const f = facts({ intent: 'later', text: 'Tomorrow 4 pm' });
    expect(ruleWant(f)).toContain('Gave you a day or time.');
    expect(ruleReplies(f)[0]).toContain('that works for me');
    expect(ruleReplies(facts({ channel: 'email', intent: 'other', text: 'Monday morning is fine' }))[0]).toMatch(/^Hi,\n\nThanks, that works[\s\S]+Sam$/);
  });
  it('has its own next step', () => {
    const step = (over: object) => nextStep({ id: 7, attention: 'reply', replyIntent: 'interested', replyHref: '/x', hasPhone: true, replyChannel: 'whatsapp', urgency: 'now', suspension: 'Asked', ...over } as Parameters<typeof nextStep>[0])?.label;
    expect(step({})).toBe('Still suspended: set up a Google Meet');
    expect(step({ replyIntent: 'later' })).toBe('Agree on a time');
    expect(step({ attention: 'due', suspension: 'No WhatsApp' })).toBe('Not on WhatsApp: call them');
    expect(step({ attention: 'due', suspension: 'No WhatsApp', called: true })).not.toContain('Not on WhatsApp');
  });
});
