// What leaves the app and what comes back. Before a chat goes to the AI, phone numbers, email addresses, links and
// the names the app knows are taken out. What the AI writes is only used when it passes the checks below: no price,
// link or number that is not already in the chat or in what you wrote about yourself. Pure: safe on client and server.
import { stripQuoted } from '../crm/intent';

export interface Names {
  /** The business, as in the lead list ("Smile Dental Clinic | Pune"). */
  business: string | null;
  /** The person, when the app knows it (form name, WhatsApp name, sender name). */
  people: (string | null)[];
}

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const LINK = /\b(?:https?:\/\/|www\.)\S+|\b(?:[a-z0-9-]+\.)+(?:com|in|co|net|org|io|uk|biz|info|agency|clinic|shop|site|online|store|app|me)\b(?:\/\S*)?/gi;
const PHONE = /\+?\(?\d[\d\s().+-]{6,}\d/g;

/** "10000-15000" and "15 000 to 20 000" are money, not phone numbers. */
function isPhone(s: string): boolean {
  const digits = s.replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 15) return false;
  const parts = s.split(/\s*-\s*/);
  return !(parts.length === 2 && parts.every((p) => /00$/.test(p.replace(/\D/g, ''))));
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The name people use: "Smile Dental Clinic | Best Dentist in Pune" → "Smile Dental Clinic". */
export function shortName(name: string | null): string | null {
  const s = name?.split(/\s*[|•·:(,]\s*|\s+[-–—]\s+/)[0]?.trim() ?? '';
  return s.length >= 3 ? s : null;
}

/** A given name to greet somebody with, or null when it does not look like one. */
export function firstName(name: string | null): string | null {
  const s = name?.trim().split(/\s+/)[0] ?? '';
  return /^\p{Lu}[\p{L}'-]{2,14}$/u.test(s) && !/^(the|dr|mr|mrs|ms|info|admin|sales|team|hello|contact)$/i.test(s) ? s : null;
}

export function scrub(text: string, names: Names): string {
  let s = text.replace(EMAIL, '[email]').replace(LINK, '[link]').replace(PHONE, (m) => (isPhone(m) ? '[number]' : m));
  const swap = (name: string | null, by: string) => {
    if (name && name.trim().length >= 3) s = s.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(name.trim()).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'giu'), by);
  };
  swap(names.business, '[business]');
  swap(shortName(names.business), '[business]');
  for (const p of names.people) {
    swap(p, '[name]');
    swap(firstName(p), '[name]');
  }
  return s;
}

const SIGN_OFF = /^\s*(--|(many )?thanks( ?(and|&|,) ?)(kind |warm |best )?regards|(kind|warm|best|warmest|with) regards|regards|best wishes|yours (sincerely|faithfully|truly)|sincerely|cheers|sent from my .+|get outlook for .+)[\s,.!-]*$/i;

/** An email as the person typed it: no quoted history, no signature block. */
export function ownWords(body: string): string {
  const lines = stripQuoted(body).split('\n');
  const at = lines.findIndex((l, i) => i > 0 && SIGN_OFF.test(l));
  return (at > 0 ? lines.slice(0, at) : lines).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** What they answered to, from the quoted part of their email (used when our own copy is not in the app). */
export function quotedPart(body: string): string {
  const all = body.replace(/\r\n/g, '\n');
  const own = stripQuoted(all);
  const lines = all.slice(all.indexOf(own) + own.length).split('\n').map((l) => l.trim().replace(/^(>\s?)+/, ''));
  const start = lines.findIndex((l) => /wrote:$/i.test(l) || /^-{2,}\s*(original message|forwarded)/i.test(l));
  return ownWords(
    lines
      .slice(start + 1)
      .filter((l) => !/^(from|sent|date|to|cc|subject):\s/i.test(l))
      .join('\n')
      .trim(),
  );
}

// ---------------------------------------------------------------------------------------------- the AI's text

const tidy = (s: string) =>
  s
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/\s*[—–]\s+/g, ', ')
    .replace(/\*\*|__|```/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** Puts the names back that were taken out before sending. */
function fill(s: string, names: Names, whose: 'their' | 'your'): string {
  const person = names.people.map(firstName).find(Boolean) ?? null;
  const business = shortName(names.business);
  return s
    .replace(/(^|\s)\[name\]/gi, person ? `$1${person}` : '')
    .replace(/\[business\]/gi, business ?? `${whose} business`)
    .replace(/\[email\]/gi, `${whose} email`)
    .replace(/\[number\]/gi, `${whose} number`)
    .replace(new RegExp(`\\b(my|your|their|the|this) (${whose}) (business|email|number)`, 'gi'), '$1 $3')
    .replace(/^,\s*/, '');
}

/** Every number in a text as a plain value: "₹15,000" and "15k" → 15000, "1.5 lakh" → 150000. */
export function numbersIn(s: string): number[] {
  return [...s.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|lakhs?|lacs?|crores?|cr|hazaar|hazar)?\b/gi)].map(([, n, unit]) => {
    const v = Number(n.replace(/,/g, ''));
    const u = unit?.toLowerCase() ?? '';
    return v * (/^(k|thousand|haza)/.test(u) ? 1_000 : /^la/.test(u) ? 100_000 : /^cr/.test(u) ? 10_000_000 : 1);
  });
}

const MONEY_NEAR = /([₹$£€]|\brs\.?|\binr|\busd|\bgbp|\baed)\s*\d|\d[\d,.]*\s*(k\b|%|percent|rupees?|rs\b|lakhs?|lacs?|dollars?|pounds?|aed\b|per month|\/ ?month|\/-)/i;
const RESULT_NEAR = /\d\+?\s*(more |new |extra )?(calls?|leads?|enquir|inquir|patients|customers|clients|bookings|businesses|years|projects)/i;
const PROMISE = /\b(?<!(can'?t|cannot|not|no|don'?t|never) (\w+ )?)guarantee[ds]?\b/i;
const NOT_A_PERSON = /\b(as an ai|language model|ai assistant|chat ?gpt|openai)\b/i;

export interface CheckContext {
  names: Names;
  channel: string;
  /** What you wrote about yourself: the only source for links and facts about you. */
  about: string;
  /** Everything that was in the chat (scrubbed), for the numbers they gave. */
  chat: string;
}

export interface Checked {
  want: string | null;
  reply: string | null;
  /** Why the reply was not used, for the log. Never contains the text itself. */
  problem: string | null;
}

export function checkBrief(raw: { want: string; reply: string }, c: CheckContext): Checked {
  const want = fill(tidy(raw.want).replace(/\s*\n\s*/g, ' '), c.names, 'their');
  const reply = fill(tidy(raw.reply), c.names, 'your');
  return {
    want: want.length >= 3 && want.length <= 180 && !/[[\]]/.test(want) ? want : null,
    ...(({ problem }) => ({ reply: problem ? null : reply, problem }))({ problem: problemWith(reply, c) }),
  };
}

function problemWith(reply: string, c: CheckContext): string | null {
  if (reply.length < 5) return 'too short';
  if (reply.length > (c.channel === 'email' ? 1400 : 700)) return 'too long';
  if (/[[\]{}<>]/.test(reply)) return 'left a blank to fill in';
  if (NOT_A_PERSON.test(reply)) return 'does not sound like a person';
  if (PROMISE.test(reply)) return 'promises something';
  const about = c.about.toLowerCase();
  for (const e of reply.match(EMAIL) ?? []) if (!about.includes(e.toLowerCase())) return 'an email address you did not give';
  for (const l of reply.replace(EMAIL, '').match(LINK) ?? []) {
    const link = l.toLowerCase().replace(/[).,!?]+$/, '').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
    if (!about.includes(link)) return 'a link you did not give';
  }
  if ((reply.match(PHONE) ?? []).some((p) => isPhone(p) && !about.replace(/\D/g, '').includes(p.replace(/\D/g, '')))) return 'a phone number you did not give';
  // A price, percentage or result may only repeat what they wrote or what you wrote about yourself.
  const source = `${c.about}\n${c.chat}`;
  const known = new Set(numbersIn(source));
  const percents = (t: string) => [...t.matchAll(/(\d+(?:\.\d+)?)\s*(?:%|percent)/gi)].map((m) => Number(m[1]));
  if (percents(reply).some((p) => !percents(source).includes(p))) return 'a number that is not in the chat';
  for (const sentence of reply.replace(LINK, '').split(/(?<=[.?!])\s|\n/)) {
    const claim = MONEY_NEAR.test(sentence) || RESULT_NEAR.test(sentence);
    if (numbersIn(sentence).some((n) => !known.has(n) && (claim || (n > 60 && !(n >= 2025 && n <= 2035))))) return 'a number that is not in the chat';
  }
  return null;
}
