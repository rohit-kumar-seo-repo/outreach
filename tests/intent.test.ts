import { describe, expect, it } from 'vitest';
import { classifyReply, needsYou, onlyNods, stripQuoted, type Intent } from '@/lib/crm/intent';
import { whatHappened } from '@/lib/push/words';

const cases: [string, Intent][] = [
  // Real replies seen on the WhatsApp India and email campaigns.
  ['No', 'not_interested'],
  ['no', 'not_interested'],
  ['Nahi', 'not_interested'],
  ['Not interested', 'not_interested'],
  ['No thanks', 'not_interested'],
  ['No sir', 'not_interested'],
  ['We already have an in-house team', 'not_interested'],
  ['Nahi chahiye', 'not_interested'],
  ['Wrong number', 'not_interested'],
  ['Stop', 'unsubscribe'],
  ['Please remove me from your list', 'unsubscribe'],
  ['Unsubscribe', 'unsubscribe'],
  ['Hi', 'greeting'],
  ['Hello sir', 'greeting'],
  ['Good morning 🙏', 'greeting'],
  ['hii', 'greeting'],
  ['sir Namskar', 'greeting'],
  ['Namaskaar ji', 'greeting'],
  ['yess', 'interested'],
  ['Thanks', 'ack'],
  ['Thank you sir', 'ack'],
  ['Ok thanks', 'ack'],
  ['👍', 'ack'],
  ['🙏', 'ack'],
  ['Thank you for contacting Smile Dental! Please let us know how we can help you.', 'auto'],
  ["We're currently unavailable, we will respond as soon as possible.", 'auto'],
  ['call me', 'callback'],
  ['U can call now', 'callback'],
  ['Talk to my husband 9876543210', 'callback'],
  ['after Diwali contact me', 'later'],
  ['Yes sir/call later', 'later'],
  ['Busy right now, will get back', 'later'],
  ['What are your charges?', 'question'],
  ['Please share the price list', 'question'],
  ['kitna lagega', 'question'],
  ['Who is this?', 'question'],
  ['Hello?', 'question'],
  ['Dear Rohit, Tell me.', 'interested'],
  ['Yeah sure', 'interested'],
  ['Yes', 'interested'],
  ['Ok', 'interested'],
  ['Interested in the 10 day free trial', 'interested'],
  ['haan ji', 'interested'],
  ['We run three clinics in Pune and have been thinking about Google Ads for a while', 'other'],
];

describe('classifyReply', () => {
  it.each(cases)('%s → %s', (text, intent) => {
    expect(classifyReply(text)).toBe(intent);
  });

  it('treats a voice note or image with no text as needing you', () => {
    expect(classifyReply(null, { hasMedia: true })).toBe('other');
    expect(classifyReply('', { hasMedia: false })).toBe('ack');
  });

  it('reads only their words, not the quoted pitch below', () => {
    const body = 'Not interested.\n\nOn Mon, 3 Nov 2026 at 10:00, Rohit <hello@rkdigitalmedia.in> wrote:\n> Can I share pricing? Interested?';
    expect(classifyReply(body)).toBe('not_interested');
    expect(stripQuoted(body)).toBe('Not interested.');
    expect(classifyReply('Sounds good, send details\n\nOn Tue wrote:\n> hi')).toBe('question');
  });

  it('splits intents into needs-you and screened-out', () => {
    expect(needsYou('interested')).toBe(true);
    expect(needsYou('later')).toBe(true);
    expect(needsYou('other')).toBe(true);
    expect(needsYou(null)).toBe(true);
    expect(needsYou('not_interested')).toBe(false);
    expect(needsYou('greeting')).toBe(false);
    expect(needsYou('auto')).toBe(false);
  });
});

describe('"ok" and what an alert says', () => {
  it('an "ok" is a yes to a question, and only a nod to anything else you typed', () => {
    expect(onlyNods('Ok', 'I will check it and write to you tomorrow.')).toBe(true);
    expect(onlyNods('ok sir 👍', 'We will start on Monday')).toBe(true);
    expect(onlyNods('okay', 'I will send you the details in the evening')).toBe(true);
    for (const asked of ['Shall I send the details?', 'Can we talk at 5', 'Please share the policy name', 'Send me the policy name', 'Kab free ho aap', 'What day suits you']) expect(onlyNods('Ok', asked)).toBe(false);
    expect(onlyNods('Ok, but it is still blocked', 'I will check it.')).toBe(false);
    expect(onlyNods('Ok', null)).toBe(false); // not known what you wrote: it stays a yes
  });

  it('says "yes" only when they said yes', () => {
    const t = (said: string, hasMedia = false) => whatHappened({ intent: classifyReply(said, { hasMedia }), said, hasMedia });
    expect(['yess', 'Yes please send', 'haan ji', 'ok'].map((s) => t(s))).toEqual(Array(4).fill('Said yes'));
    expect(t('I am interested')).toBe('Is interested');
    expect(t('How much do you charge?')).toBe('Asked your price');
    expect(t('Who are you?')).toBe('Asked a question');
    expect(t('Please call me')).toBe('Asked for a call');
    expect(t('', true)).toBe('Sent a voice note or a file');
    expect(t('we changed the website last month')).toBe('Wrote back');
  });
});
