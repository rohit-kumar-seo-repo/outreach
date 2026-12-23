// Ready replies: the built-in texts, what is taken out before a chat goes to the AI, and which AI texts are refused.
import { describe, expect, it } from 'vitest';
import { anotherRuleReply, caseOf, ruleReplies, ruleWant, type BriefFacts } from '@/lib/brief/rules';
import { checkBrief, firstName, numbersIn, ownWords, quotedPart, scrub, shortName, type CheckContext } from '@/lib/brief/text';
import { readyReply, wantLine } from '@/lib/brief/ready';
import { writerUrl } from '@/lib/brief/write';

const facts = (p: Partial<BriefFacts>): BriefFacts => ({ mode: 'reply', channel: 'whatsapp', intent: 'question', text: 'What is the price?', category: 'Dental clinic', city: 'Pune', waitedDays: 0, me: 'Sam Test', ...p });

describe('built-in replies', () => {
  it('says what they want in one line', () => {
    expect(ruleWant(facts({}))).toBe('Dental clinic in Pune. Wants to know the price.');
    expect(ruleWant(facts({ intent: 'callback', text: 'call me', category: null }))).toBe('Wants a phone call.');
    expect(ruleWant(facts({ intent: 'other', text: '(media)', category: null }))).toContain('voice note');
  });

  it('picks the right kind of reply', () => {
    expect(caseOf(facts({ text: 'Kitna charge hoga?' }))).toBe('price');
    expect(caseOf(facts({ intent: 'interested', text: 'Yes send details' }))).toBe('details');
    expect(caseOf(facts({ intent: 'interested', text: 'Yes' }))).toBe('interested');
    expect(caseOf(facts({ channel: 'website', intent: 'interested', text: 'Need more patients' }))).toBe('form');
    expect(caseOf(facts({ mode: 'checkin' }))).toBe('checkin');
  });

  it('fits the channel: a plain WhatsApp message, a full email, one text for a website enquiry', () => {
    expect(ruleReplies(facts({}))[0]).not.toMatch(/^Hi|Best,/);
    expect(ruleReplies(facts({ channel: 'email' }))[0]).toMatch(/^Hi,\n\n[\s\S]+\n\nBest,\nSam Test$/);
    expect(ruleReplies(facts({ channel: 'website', intent: 'interested', text: 'Need more patients' }))[0]).toMatch(/^Hi, this is Sam Test\. Thanks for your enquiry\. /);
    expect(ruleReplies(facts({ channel: 'email', mode: 'checkin' }))[0]).toMatch(/^Hi,\n\n[A-Z]/);
    expect(ruleReplies(facts({ channel: 'email', mode: 'checkin' }))[0].match(/Hi/g)).toHaveLength(1);
  });

  it('answers Hinglish in Hinglish, but not by email', () => {
    expect(ruleReplies(facts({ text: 'kitna charge hai' }))[0]).toContain('budget');
    expect(ruleReplies(facts({ text: 'kitna charge hai' }))[0]).toMatch(/karta hai/);
    expect(ruleReplies(facts({ text: 'kitna charge hai', channel: 'email' }))[0]).not.toMatch(/karta hai/);
  });

  it('says sorry only when they waited, and never in a check-in', () => {
    expect(ruleReplies(facts({ waitedDays: 1 }))[0]).not.toMatch(/sorry/i);
    expect(ruleReplies(facts({ waitedDays: 3 }))[0]).toMatch(/^Sorry for the late reply\. /);
    expect(ruleReplies(facts({ waitedDays: 9, mode: 'checkin' }))[0]).not.toMatch(/sorry/i);
  });

  it('never names a price, and always has another one', () => {
    for (const intent of ['callback', 'question', 'interested', 'later', 'other']) {
      for (const text of ['What is the price?', 'send details', 'haan bhejo', 'ok']) {
        const all = ruleReplies(facts({ intent, text }));
        expect(all.join(' ')).not.toMatch(/[₹$£%]|\d{3,}/);
        const seen = [all[0]];
        for (let i = 0; i < 4; i++) seen.push(anotherRuleReply(facts({ intent, text }), seen));
        expect(seen.every((s, i) => i === 0 || s !== seen[i - 1])).toBe(true);
      }
    }
  });
});

describe('what leaves the app', () => {
  const names = { business: 'Smile Dental Clinic | Best Dentist in Pune', people: ['Asha Verma'] };

  it('takes out phone numbers, emails, links and known names', () => {
    expect(scrub('Hi, Asha Verma from smile dental clinic. Call +91 98000 00001 or 98000-00002, mail asha.v@example.com, see www.example.com/x', names)).toBe('Hi, [name] from [business]. Call [number] or [number], mail [email], see [link]');
    expect(scrub('Asha here (0201) 555 0123', names)).toBe('[name] here [number]');
  });

  it('keeps budgets, dates and times: the reply needs them', () => {
    for (const s of ['Budget is 15000-20000 a month', '15,000 to 20,000', 'call on 23-12-2026 at 11:30', '10 lakh', '2 clinics, 45 patients']) expect(scrub(s, names)).toBe(s);
  });

  it('does not touch words that only look like a name', () => {
    expect(scrub('We are a dental clinic, not a smile shop', names)).toBe('We are a dental clinic, not a smile shop');
    expect(scrub('Ash tray', { business: null, people: ['Ash'] })).toBe('[name] tray');
    expect(scrub('Bashar', { business: null, people: ['Ash'] })).toBe('Bashar');
  });

  it('reads an email without its history and signature, and finds what it answers to', () => {
    const mail = 'Yes please, how much is it?\n\nKind regards,\nAsha Verma\nSmile Dental\n020 5550 0123\n\nOn Mon, 21 Dec 2026 at 10:00, Sam <sam@example.com> wrote:\n> Hi,\n> I can bring you more patients from Google.\n> Best,\n> Sam';
    expect(ownWords(mail)).toBe('Yes please, how much is it?');
    expect(quotedPart(mail)).toBe('Hi,\nI can bring you more patients from Google.\nBest,\nSam');
    expect(ownWords('Thanks\nCan you call me?')).toBe('Thanks\nCan you call me?');
    expect(quotedPart('Just this')).toBe('');
  });

  it('shortens names', () => {
    expect(shortName('Smile Dental Clinic | Best Dentist')).toBe('Smile Dental Clinic');
    expect(shortName('A-One Motors - Pune')).toBe('A-One Motors');
    expect(firstName('Asha Verma')).toBe('Asha');
    expect(firstName('smile_dental')).toBeNull();
    expect(firstName('Dr Verma')).toBeNull();
  });
});

describe('what the AI wrote', () => {
  const ctx: CheckContext = {
    names: { business: 'Smile Dental Clinic', people: ['Asha Verma'] },
    channel: 'whatsapp',
    about: 'I am Sam Test. My website is https://example.org. Book: https://cal.example.org/sam/call for a 30-minute call. Setup costs 9,000.',
    chat: 'Budget 15k hai\nWe get 20 patients a month',
  };
  const reply = (r: string, c: Partial<CheckContext> = {}) => checkBrief({ want: 'Wants the price.', reply: r }, { ...ctx, ...c });

  it('puts names back and straightens quotes', () => {
    expect(reply('Hi [name], I’ll call you on [number] — today at 5.').reply).toBe("Hi Asha, I'll call you on your number, today at 5.");
    expect(checkBrief({ want: 'Wants [business] details sent to [email]', reply: 'Sure, I will send it to your [email].' }, ctx)).toEqual({ want: 'Wants Smile Dental Clinic details sent to their email', reply: 'Sure, I will send it to your email.', problem: null });
    expect(reply('Hi [name],\n\nSure.', { names: { business: null, people: [null] } }).reply).toBe('Hi,\n\nSure.');
  });

  it('accepts what is in the chat or in what you wrote about yourself', () => {
    for (const ok of ['With ₹15,000 a month we can start small. Can I call you at 11:30?', 'Setup is ₹9,000. Shall we talk?', 'You can pick a time here: https://cal.example.org/sam/call', 'A 10 minute call is enough. I will call you on 24 December 2026.', 'You said 20 patients a month. Is that enough for you?']) {
      expect(reply(ok)).toMatchObject({ reply: ok, problem: null });
    }
  });

  it.each([
    ['It costs ₹12,000 per month.', 'number'],
    ['I will get you 40 calls a month.', 'number'],
    ['I will give you 20% off.', 'number'], // they said 20 patients, not 20%
    ['See www.other-site.com for this.', 'link'],
    ['Write to me at sam@other.example', 'email'],
    ['Call me on 98000 00001.', 'phone'],
    ['I guarantee more patients.', 'promises'],
    ['As an AI, I cannot call you.', 'person'],
    ['Hi [your name], sure.', 'blank'],
    ['Ok', 'short'],
    ['x'.repeat(800), 'long'],
  ])('checks %s', (text, problem) => {
    const r = reply(text);
    expect(r.problem).toContain(problem);
    expect(r.reply).toBeNull();
    expect(r.want).toBe('Wants the price.');
  });

  it('allows "no guarantee", refuses a want line that is not one line', () => {
    expect(reply("I can't guarantee a number, but I will tell you what is normal in your area.").problem).toBeNull();
    expect(checkBrief({ want: 'x'.repeat(300), reply: 'Sure, I will.' }, ctx).want).toBeNull();
    expect(checkBrief({ want: 'Wants\n\na call', reply: 'Sure, I will.' }, ctx).want).toBe('Wants a call');
  });

  it('reads numbers the way people write them', () => {
    expect(numbersIn('₹15,000 or 15k or 1.5 lakh, 2 cr')).toEqual([15000, 15000, 150000, 20000000]);
  });
});

describe('what a lead shows', () => {
  const now = new Date('2026-12-23T10:00:00Z');
  const ago = (h: number) => new Date(now.getTime() - h * 3600_000);
  const card = (p: object) => ({ id: 1, attention: 'reply', replyChannel: 'whatsapp', replyIntent: 'question', replyText: 'price?', replyAt: ago(2), needsReplyAt: ago(2), category: null, city: null, want: null, aiReply: null, briefMode: 'reply', bookedAt: null, answeredAt: null, ...p }) as Parameters<typeof readyReply>[0];

  it('uses the AI when it is there and the built-in text until then', () => {
    expect(readyReply(card({}), 'Sam', now)).toMatchObject({ by: 'rules', mode: 'reply' });
    expect(readyReply(card({ aiReply: 'Mine' }), 'Sam', now)).toEqual({ leadId: 1, text: 'Mine', by: 'ai', mode: 'reply' });
    expect(wantLine(card({}), 'Sam')).toBe('Wants to know the price.');
    expect(wantLine(card({ want: 'Wants the monthly price' }), 'Sam')).toBe('Wants the monthly price');
    expect(wantLine(card({ replyIntent: 'other', replyText: 'hmm' }), 'Sam')).toBeNull();
  });

  it('offers nothing when there is nothing to answer', () => {
    expect(readyReply(card({ attention: null }), 'Sam', now)).toBeNull();
    expect(readyReply(card({ replyChannel: 'radar' }), 'Sam', now)).toBeNull();
    expect(readyReply(card({ replyChannel: null }), 'Sam', now)).toBeNull();
    expect(readyReply(card({ bookedAt: now }), 'Sam', now)).toBeNull();
  });

  it('does not offer a check-in right after you answered', () => {
    const p = { attention: 'due', briefMode: 'checkin' };
    expect(readyReply(card({ ...p, answeredAt: ago(1) }), 'Sam', now)).toBeNull();
    expect(readyReply(card({ ...p, answeredAt: ago(30) }), 'Sam', now)).toMatchObject({ mode: 'checkin' });
  });
});

it('the writer has its own path next to the Data Bridge', () => {
  expect(writerUrl('https://n8n.example/webhook/outreach-dashboard-bridge')).toBe('https://n8n.example/webhook/outreach-dashboard-reply-writer');
});
