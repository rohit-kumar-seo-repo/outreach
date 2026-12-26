// What an alert says, in plain words, and the plan behind it. Pure: safe on client and server.
import type { Intent } from '../crm/intent';

export const PRICE = /\b(price|prices|pricing|cost|costs|charges?|rates?|quote|quotation|budget|fees?|how much|kitna)\b/i;
const YES = /^\W*(ye+s+|yeah|yep|yup|ya|sure|ok+|okay|haa*n?|ji|bilkul|theek|thik|of course|definitely|please do)\b/i;

/** What they did, judged from what they really wrote: "Said yes" only for a yes. */
export function whatHappened(m: { intent: Intent | string | null; said: string | null; hasMedia?: boolean }): string {
  if (m.intent === 'callback') return 'Asked for a call';
  if (!m.said?.trim()) return m.hasMedia ? 'Sent a voice note or a file' : 'Wrote back';
  if (m.intent === 'question') return PRICE.test(m.said) ? 'Asked your price' : 'Asked a question';
  if (m.intent === 'interested') return YES.test(m.said) ? 'Said yes' : 'Is interested';
  return 'Wrote back';
}

/** The plan, as shown on the Phone alerts page. The rules are in ./alerts.ts and ../inbound/sql.ts; the table is in docs/ALERTS.md. */
export const ALERT_PLAN: { id: 'buzz' | 'list' | 'never'; title: string; items: string[] }[] = [
  {
    id: 'buzz',
    title: 'Your phone buzzes',
    items: [
      'Somebody fills in a website form',
      'Somebody asks for a call',
      'A lead says yes to your offer',
      'A suspension lead wants help, asks something or sends details',
      'Somebody new asks about your work on WhatsApp',
      'A call is booked, and 15 minutes before it starts',
    ],
  },
  {
    id: 'list',
    title: 'Waits quietly on Today',
    items: ['Price and other questions from big campaigns', 'A “Namaste” or a plain “ok” from a suspension lead', 'Forum posts and your own reminders', 'New people on WhatsApp who are not a lead yet'],
  },
  {
    id: 'never',
    title: 'Kept away from you',
    items: ['Automatic replies', '“No” and “not interested”', 'A yes to “Is this the right number?”. The next question goes out by itself'],
  },
];
