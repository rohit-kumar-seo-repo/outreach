// The built-in writer: one line on what a lead wants and a first reply, from what the app already knows about
// the message. Used until the AI has written its own, and whenever it is off or not reachable.
// Never names a price or makes a promise. Pure: safe on client and server.

export type BriefMode = 'reply' | 'checkin';

export interface BriefFacts {
  mode: BriefMode;
  channel: string | null;
  /** See src/lib/crm/intent.ts. */
  intent: string | null;
  /** Their own words, without quoted history. */
  text: string;
  category: string | null;
  city: string | null;
  /** Whole days since their message. */
  waitedDays: number;
  /** Your name, used to sign emails. */
  me: string;
  /** A suspended Google Ads account: what is known about it, in one line. Those leads are offered a Google Meet. */
  suspension?: string | null;
}

const PRICE = /\b(price|pricing|prices|costs?|charges?|charging|fees?|rates?|quote|quotation|budget|packages?|how much|kitna|kitne)\b/i;
const DETAILS = /\b(details?|more info|information|info|brochure|portfolio|samples?|examples?|case stud(y|ies)|website|proposal|explain|tell me more)\b/i;
const HINGLISH = /\b(haan|nahi|nahin|nhi|kitna|kitne|kya|kaise|kaun|hai|hain|chahiye|chaiye|bhejo|bhej|batao|bataiye|karo|kariye|kijiye|baat|mujhe|aap|aapka|hum|kal|abhi)\b/i;

/** A voice note, picture or file without words: nothing to read, so it says so. */
export const MEDIA_ONLY = '(media)';

type Case = 'media' | 'callback' | 'price' | 'details' | 'question' | 'interested' | 'later' | 'form' | 'other' | 'checkin';

export function caseOf(f: Pick<BriefFacts, 'mode' | 'channel' | 'intent' | 'text'>): Case {
  if (f.mode === 'checkin') return 'checkin';
  if (f.text.trim() === MEDIA_ONLY) return 'media';
  if (f.intent === 'callback') return 'callback';
  if (f.intent === 'later') return 'later';
  if (PRICE.test(f.text) && (f.intent === 'question' || f.channel === 'website')) return 'price';
  if (f.channel === 'website') return 'form';
  if (f.intent === 'question') return DETAILS.test(f.text) ? 'details' : 'question';
  if (f.intent === 'interested') return DETAILS.test(f.text) ? 'details' : 'interested';
  return 'other';
}

const WANT: Record<Case, string> = {
  media: 'Sent a voice note, picture or file. Open the chat to see it.',
  callback: 'Wants a phone call.',
  price: 'Wants to know the price.',
  details: 'Wants more details before deciding.',
  question: 'Has a question for you.',
  interested: 'Interested. Waiting for the next step.',
  later: 'Not now. Wants to talk later.',
  form: 'Sent an enquiry through your website.',
  other: 'Wrote back.',
  checkin: 'Answered before, then went quiet.',
};

const GAVE_TIME = /\b(\d{1,2}([:.]\d{2})? ?(am|pm|baje|o'?clock)|today|tomorrow|aaj|kal|(mon|tues|wednes|thurs|fri|satur|sun)day|morning|afternoon|evening|subah|shaam)\b/i;
/** "Tomorrow 4 pm" answers "what day and time suits you?". */
const gaveTime = (f: Pick<BriefFacts, 'mode' | 'text' | 'intent'>) => f.mode === 'reply' && f.intent !== 'question' && f.intent !== 'interested' && GAVE_TIME.test(f.text);

const SUSPENSION_WANT: Partial<Record<Case, string>> = {
  price: 'Wants to know what your help costs.',
  details: 'Wants to know more about how you can help.',
  interested: 'It is still suspended. Wants help.',
};

/** "Dental clinic in Pune. Wants to know the price." */
export function ruleWant(f: BriefFacts): string {
  if (f.suspension) return `${f.suspension}. ${gaveTime(f) ? 'Gave you a day or time.' : (SUSPENSION_WANT[caseOf(f)] ?? WANT[caseOf(f)])}`;
  const who = [f.category?.trim(), f.city?.trim() ? `in ${f.city.trim()}` : ''].filter(Boolean).join(' ');
  return who && f.category?.trim() ? `${who.charAt(0).toUpperCase()}${who.slice(1)}. ${WANT[caseOf(f)]}` : WANT[caseOf(f)];
}

// A few ways to say each, so "Write another" works without the AI too.
const CHAT: Record<Case, string[]> = {
  media: ['Thanks, I got your message. Can we have a short call about it? What time suits you?', 'Thanks for this. When is a good time for a short call?'],
  callback: ['Sure, I can call you. What time suits you today?', 'Happy to talk on the phone. When is a good time to call you?'],
  price: [
    'It depends on your area and how much you want to run. What is your monthly ad budget? Then I can give you an exact price.',
    'Good question. Tell me your monthly ad budget and your area, and I will give you an exact price.',
  ],
  details: [
    'I help local businesses get more calls and enquiries from Google. Shall we have a short call so I can show you what it would look like for yours? What time suits you?',
    'In short: I bring you more calls and enquiries from Google. I can explain it for your business in a 10 minute call. When are you free?',
  ],
  question: ['Good question. It is easiest to explain on a short call. What time suits you today or tomorrow?', 'Happy to answer that. Can I call you for 5 minutes? What time is good for you?'],
  interested: ['Great. Can we have a short call so I can understand what you need? What time suits you today or tomorrow?', 'Good to hear. When is a good time for a short call? I will tell you what I would do first for your business.'],
  later: ['No problem at all. When should I message you again?', 'Of course, no rush. Which day is better for you?'],
  form: ['Can I call you today to understand what you need? What time suits you?', 'When is a good time for a short call, so I can understand what you need?'],
  other: ['Thanks for your message. Can we have a short call about it? What time suits you?', 'Thanks for getting back to me. When is a good time for a short call?'],
  checkin: ['Hi, just checking in. Are you still looking at this? Happy to answer any questions.', 'Hi, is this still something you want to do? If now is not a good time, just tell me when is.'],
};

const HINGLISH_CHAT: Partial<Record<Case, string[]>> = {
  callback: ['Ji zaroor, main call karta hoon. Aaj kis time theek rahega?'],
  price: ['Ye aapke area aur budget pe depend karta hai. Aap monthly ads pe kitna kharch karna chahte hain? Phir main exact price bata dunga.'],
  details: ['Main local businesses ko Google se zyada calls aur enquiries dilata hoon. 10 minute ki call pe sab samjha dunga. Aap kab free hain?'],
  question: ['Ye call pe samjhana aasan hai. Aaj ya kal kis time free hain?'],
  interested: ['Badhiya. Ek chhoti si call kar lete hain, aapko kya chahiye wo samajh leta hoon. Kis time theek rahega?'],
  later: ['Koi baat nahi. Aapko dobara kab message karun?'],
  other: ['Message ke liye dhanyavaad. Ek chhoti si call kar lein? Kis time theek rahega?'],
  checkin: ['Hi, bas pooch raha tha, kya aap ye abhi bhi karna chahte hain? Koi sawaal ho to bataiye.'],
};

const MEET = 'Can we do a short Google Meet so I can understand the current situation? What day and time suits you?';
/** Never a price and never a promise that the account comes back. */
const SUSPENSION_CHAT: Partial<Record<Case, string[]>> = {
  price: [`It depends on why Google suspended the account, so I want to look at it first. ${MEET}`, 'I can tell you once I have seen the reason for the suspension. When are you free for a short Google Meet?'],
  details: [`I check why Google suspended the account, fix that, and then prepare the appeal with you. ${MEET}`, 'First I look for the real reason behind the suspension, then we fix it, then we appeal. When are you free for a short Google Meet, so I can see your case?'],
  question: [`Good question. It depends on your case, so I would like to look at it with you. ${MEET}`, 'Happy to answer that. When are you free for a short Google Meet, so I can see your case?'],
  interested: [`Thanks for confirming. ${MEET}`, 'Thanks. Please do not send another appeal yet, let us look at it together first. When are you free for a short Google Meet?'],
  other: [`Thanks for your message. ${MEET}`, 'Thanks for getting back to me. When are you free for a short Google Meet about it?'],
  checkin: ['Hi, just checking in. Is the Google Ads account still suspended? If you want, we can look at it together on a short Google Meet.', 'Hi, do you still need help with the suspended Google Ads account? If it is already sorted, no problem.'],
};
const SUSPENSION_TIME = ['Thanks, that works for me. I will send you the Google Meet link here.', 'Good, let us do that. I will send you the Google Meet link before we start.'];

/** From here on a reply starts with a short sorry (the AI is told the same). */
const LATE_DAYS = 2;

/** Every reply the rules can offer for this lead, best first. Emails get a greeting and your name; a website enquiry gets one text that works on WhatsApp and by email. */
export function ruleReplies(f: BriefFacts): string[] {
  const c = caseOf(f);
  if (f.suspension && (gaveTime(f) || SUSPENSION_CHAT[c])) {
    const sorry = f.mode === 'reply' && f.waitedDays >= LATE_DAYS ? 'Sorry for the late reply. ' : '';
    return (gaveTime(f) ? SUSPENSION_TIME : SUSPENSION_CHAT[c]!).map((t) => (f.channel === 'email' ? `Hi,\n\n${sorry}${t.replace(/^Hi, (.)/, (_m, a: string) => a.toUpperCase())}\n\nBest,\n${f.me}` : `${sorry}${t}`));
  }
  const hinglish = (f.channel === 'whatsapp' || f.channel === 'instagram') && HINGLISH.test(f.text) ? (HINGLISH_CHAT[c] ?? []) : [];
  const late = f.mode === 'reply' && f.waitedDays >= LATE_DAYS;
  return [...hinglish, ...CHAT[c]].map((t) => {
    const sorry = late ? (hinglish.includes(t) ? 'Der se reply ke liye sorry. ' : 'Sorry for the late reply. ') : '';
    const plain = t.replace(/^Hi, (.)/, (_m, a: string) => a.toUpperCase()); // these two bring their own "Hi"
    if (f.channel === 'website') return `Hi, this is ${f.me}. ${sorry || 'Thanks for your enquiry. '}${plain}`;
    if (f.channel === 'email') return `Hi,\n\n${sorry}${plain}\n\nBest,\n${f.me}`;
    return `${sorry}${t}`;
  });
}

/** The first rule reply that is not one of the texts already seen. */
export function anotherRuleReply(f: BriefFacts, seen: string[]): string {
  const all = ruleReplies(f);
  const had = new Set(seen.map((s) => s.trim()));
  return all.find((r) => !had.has(r.trim())) ?? all[(all.findIndex((r) => r.trim() === seen.at(-1)?.trim()) + 1) % all.length];
}
