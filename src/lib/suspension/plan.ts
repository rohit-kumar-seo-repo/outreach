// The "Suspension Leads" tab in plain words: where each lead is, what goes out next and when, and what may be changed
// from the app. The messages themselves are sent by four n8n workflows that read the same columns (docs/SUSPENSION.md);
// the times below are theirs. Pure: safe on client and server.

export const SUSPENSION_CAMPAIGN = 'wa-suspension-leads';
export const SUSPENSION_SOURCE = 'suspension_leads_sheet';
/** The tab's own on/off row, kept as if it were a lead with this id. */
export const SWITCH_ROW = 'SWITCH';

const TZ = 'Asia/Kolkata';
const INDIA = 5.5;
/** Hours from UTC by country code, a copy of the table in "Pick Next" of the n8n sender. Countries not listed use India time. */
const UTC: Record<string, number> = { 1: -7, 20: 2, 27: 2, 30: 2, 31: 1, 32: 1, 33: 1, 34: 1, 351: 0, 353: 0, 358: 2, 359: 2, 36: 1, 370: 2, 371: 2, 372: 2, 380: 2, 381: 1, 385: 1, 386: 1, 39: 1, 40: 2, 41: 1, 420: 1, 421: 1, 43: 1, 44: 0, 45: 1, 46: 1, 47: 1, 48: 1, 49: 1, 51: -5, 52: -6, 54: -3, 55: -3, 56: -3, 57: -5, 58: -4, 593: -5, 595: -3, 598: -3, 60: 8, 61: 10, 62: 7, 63: 8, 64: 12, 65: 8, 66: 7, 81: 9, 82: 9, 84: 7, 852: 8, 86: 8, 880: 6, 886: 8, 90: 3, 92: 5, 94: 5.5, 965: 3, 966: 3, 968: 4, 971: 4, 972: 2, 973: 3, 974: 3, 977: 5.75, 234: 1, 254: 3, 212: 1 };
/** WhatsApp goes out from 9 AM to 6 PM where the lead is. `to` is when that ends in India, at the latest midnight (then the next day counts). */
function whatsappHours(row: Row) {
  const n = cell(row, 'WhatsApp Number').replace(/\D/g, '');
  const offset = UTC[n.slice(0, 3)] ?? UTC[n.slice(0, 2)] ?? UTC[n.slice(0, 1)] ?? INDIA;
  return { to: Math.min(24, 18 - offset + INDIA), label: offset === INDIA ? '9 AM to 6 PM' : '9 AM to 6 PM their time' };
}
const EMAIL_HOURS = { to: 12, label: '11 AM to 12' };
export const REMINDER_DAYS = 3;

export type Row = Record<string, unknown>;
export const cell = (row: Row, column: string) => (row[column] === null || row[column] === undefined ? '' : String(row[column]).trim());

export const STATUSES = ['Draft', 'Approved', 'Asked', 'Followed Up', 'Meet Due', 'Meet Asked', 'Needs Rohit', 'Rohit Talking', 'Closed', 'No WhatsApp', 'Failed'] as const;
export type SheetStatus = (typeof STATUSES)[number];

export function statusOf(row: Row): SheetStatus {
  const s = cell(row, 'Status').toLowerCase();
  return STATUSES.find((x) => x.toLowerCase() === s) ?? 'Draft';
}

// ---------------------------------------------------------------------------------------------
// Days and hours in India, where the workflows run

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (v: string) => ISO.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
export const today = (now: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
const hour = (now: Date) => (now.getTime() / 3600_000 + INDIA) % 24;
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const weekend = (day: string) => [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());

export function dayText(day: string, now: Date): string {
  if (day === today(now)) return 'today';
  if (day === plus(today(now), 1)) return 'tomorrow';
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${day}T00:00:00Z`)).replace(',', '');
}

function at(row: Row, column: string): Date | null {
  const v = cell(row, column);
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
const dayOf = (d: Date) => today(d);
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The first day from `from` on which a workflow that stops at this hour can still send. */
function nextDay(from: string, h: { to: number }, now: Date, weekdays = false): string {
  let day = from > today(now) ? from : today(now);
  if (day === today(now) && hour(now) >= h.to) day = plus(day, 1);
  while (weekdays && weekend(day)) day = plus(day, 1);
  return day;
}

// ---------------------------------------------------------------------------------------------
// The four messages

export type MessageId = 'first' | 'reminder' | 'meet' | 'email';
export interface PlannedMessage {
  id: MessageId;
  title: string;
  /** sent: it went out. next: it goes out on a set day. maybe: only if something happens. off: it will not go out. */
  state: 'sent' | 'next' | 'maybe' | 'off';
  when: string;
  text: string;
  subject?: string;
  /** The column to change while it has not gone out (null: not from here). */
  column: 'Message 1' | 'Follow-up Message' | 'Meet Message' | null;
}

const STOPPED: SheetStatus[] = ['Needs Rohit', 'Rohit Talking', 'Closed'];
const UNREACHED: SheetStatus[] = ['No WhatsApp', 'Failed'];

/** The day the backup email goes out, null when it will not (as things are now). */
function emailDay(row: Row, now: Date, notBefore?: string): string | null {
  const from = cell(row, 'Email Send From');
  if (!cell(row, 'Email').includes('@') || cell(row, 'Email Status').toLowerCase() !== 'approved' || !isDay(from) || cell(row, 'Last Reply')) return null;
  return nextDay(notBefore && notBefore > from ? notBefore : from, EMAIL_HOURS, now, true);
}

/** Newer leads get two questions: first only whether it is the right number, then whether they want help (n8n tells them apart the same way). */
export const twoQuestions = (row: Row) => /suspen/i.test(cell(row, 'Meet Message'));

export function plannedMessages(row: Row, now = new Date()): PlannedMessage[] {
  const status = statusOf(row);
  const stopped = STOPPED.includes(status);
  const [first, reminder, meet, email] = ['Asked At', 'Follow-up At', 'Meet Asked At', 'Email Sent At'].map((c) => at(row, c));
  const sent = (d: Date) => `Sent ${dayText(dayOf(d), now)}`;
  const from = cell(row, 'Send From');
  const hours = whatsappHours(row);
  const firstDay = isDay(from) ? nextDay(from, hours, now) : null;
  const out: PlannedMessage[] = [
    {
      id: 'first',
      title: 'First question',
      ...(first
        ? { state: 'sent' as const, when: status === 'Failed' && !reminder ? 'Could not be delivered' : sent(first) }
        : status === 'Approved' && firstDay
          ? { state: 'next' as const, when: `${upper(dayText(firstDay, now))}, ${hours.label}` }
          : status === 'Draft'
            ? { state: 'maybe' as const, when: firstDay ? `${upper(dayText(firstDay, now))}, once you approve it` : 'Once you approve it' }
            : { state: 'off' as const, when: status === 'No WhatsApp' ? 'Not on WhatsApp' : 'Will not go out' }),
      text: cell(row, 'Message 1'),
      column: first || !['Draft', 'Approved'].includes(status) ? null : 'Message 1',
    },
    {
      id: 'reminder',
      title: 'Reminder',
      ...(reminder
        ? { state: 'sent' as const, when: sent(reminder) }
        : status === 'Asked' && first
          ? { state: 'next' as const, when: `${upper(dayText(nextDay(plus(dayOf(first), REMINDER_DAYS), hours, now), now))}, ${hours.label}, if there is no answer` }
          : ['Draft', 'Approved'].includes(status)
            ? { state: 'maybe' as const, when: `${REMINDER_DAYS} days later, if there is no answer` }
            : { state: 'off' as const, when: 'Not needed' }),
      text: cell(row, 'Follow-up Message'),
      column: ['Draft', 'Approved', 'Asked'].includes(status) && !reminder ? 'Follow-up Message' : null,
    },
    {
      id: 'meet',
      title: twoQuestions(row) ? 'Second question' : 'Google Meet request',
      ...(meet
        ? { state: 'sent' as const, when: sent(meet) }
        : status === 'Meet Due'
          ? { state: 'next' as const, when: 'In a few minutes' }
          : stopped || UNREACHED.includes(status) || status === 'Meet Asked'
            ? { state: 'off' as const, when: 'Not needed' }
            : { state: 'maybe' as const, when: twoQuestions(row) ? 'A few minutes after they answer' : 'A few minutes after they say yes' }),
      text: cell(row, 'Meet Message'),
      column: !meet && ['Draft', 'Approved', 'Asked', 'Followed Up'].includes(status) ? 'Meet Message' : null,
    },
  ];
  if (cell(row, 'Email').includes('@') && cell(row, 'Email Body')) {
    const reached = !UNREACHED.includes(status);
    const mail = cell(row, 'Email Status').toLowerCase();
    const day = !stopped && !['Meet Due', 'Meet Asked'].includes(status) ? emailDay(row, now, first || UNREACHED.includes(status) ? undefined : (firstDay ?? undefined)) : null;
    out.push({
      id: 'email',
      title: 'Backup email',
      ...(email
        ? { state: 'sent' as const, when: mail === 'bounced' ? 'Came back, the address does not work' : mail === 'failed' ? 'Could not be sent' : sent(email) }
        : day && status !== 'Draft'
          ? { state: 'next' as const, when: `${upper(dayText(day, now))}, ${EMAIL_HOURS.label}, if there is no answer` }
          : status === 'Draft' && !cell(row, 'Last Reply')
            ? { state: 'maybe' as const, when: 'If there is no answer on WhatsApp' }
            : { state: 'off' as const, when: 'Not needed' }),
      text: (reached ? '' : cell(row, 'Email Body (WhatsApp failed)')) || cell(row, 'Email Body'),
      subject: cell(row, 'Email Subject') || undefined,
      column: null,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Where a lead is

export type Group = 'you' | 'next' | 'waiting' | 'yours' | 'done';
export interface Plan {
  status: SheetStatus;
  group: Group;
  /** One plain line: what happens now. */
  line: string;
  /** Nothing goes out until you approve it. */
  canApprove: boolean;
  /** Approved and not sent yet: it can still be held back. */
  canHold: boolean;
  /** The automation could still send something. */
  automatic: boolean;
}

const lower = (s: string) => s.replace(/^(Today|Tomorrow|In )/, (w) => w.toLowerCase());

export function planOf(row: Row, on: boolean, now = new Date()): Plan {
  const status = statusOf(row);
  const messages = plannedMessages(row, now);
  const next = (id: MessageId) => messages.find((m) => m.id === id && m.state === 'next');
  const email = next('email');
  const paused = on ? '' : 'Paused. ';
  const mailLine = email ? ` An email goes out ${lower(email.when).replace(', if there is no answer', '')}.` : '';
  const said = cell(row, 'Reply Type').toUpperCase();
  const base = { status, canApprove: false, canHold: false, automatic: messages.some((m) => m.state === 'next' || m.state === 'maybe') };
  switch (status) {
    case 'Draft':
      return { ...base, group: 'you', automatic: false, canApprove: true, line: 'Nothing goes out until you approve it.' };
    case 'Approved': {
      const first = next('first');
      if (!first) return { ...base, group: 'you', canHold: true, line: 'Approved, but the sheet has no start date, so nothing goes out.' };
      return { ...base, group: 'next', canHold: true, line: `${paused}${on ? 'First WhatsApp message goes out' : 'Was planned for'} ${lower(first.when)}.` };
    }
    case 'Asked': {
      const r = next('reminder');
      return { ...base, group: 'waiting', line: `${paused}Asked ${messages[0].when.replace('Sent ', '')}. ${r ? `Reminder ${lower(r.when)}.` : ''}${mailLine}`.replace(/\s+/g, ' ').trim() };
    }
    case 'Followed Up':
      return { ...base, group: 'waiting', line: `${paused}Reminder sent ${messages[1].when.replace('Sent ', '')}, no answer yet.${mailLine}` };
    case 'Meet Due':
      return { ...base, group: 'waiting', line: `${paused}${twoQuestions(row) ? 'It is the right number. The question about help' : 'Said yes. The Google Meet request'} goes out in a few minutes.` };
    case 'Meet Asked':
      return { ...base, group: 'waiting', line: twoQuestions(row) ? 'It is the right number. Asked if they want help, waiting for the answer.' : 'Said yes and was asked for a day and time. Waiting for the answer.' };
    case 'Needs Rohit':
      return { ...base, group: 'you', automatic: false, line: 'Wrote back. Your turn, nothing goes out by itself.' };
    case 'Rohit Talking':
      return { ...base, group: 'yours', automatic: false, canApprove: !cell(row, 'Asked At') && !cell(row, 'Last Reply'), line: 'You are handling this one. Nothing goes out by itself.' };
    case 'Closed':
      return { ...base, group: 'done', automatic: false, canApprove: !cell(row, 'Asked At') && !cell(row, 'Last Reply'), line: said === 'NO' ? 'Said no. Closed.' : 'Closed. Nothing goes out.' };
    default:
      return { ...base, group: 'you', line: `${status === 'No WhatsApp' ? 'This number is not on WhatsApp, so call them.' : 'The WhatsApp message did not arrive, so call them.'}${mailLine}` };
  }
}

/** You already called somebody WhatsApp could not reach: then it is their turn again. */
export function afterCall(plan: Plan): Plan {
  if (plan.status !== 'No WhatsApp' && plan.status !== 'Failed') return plan;
  return { ...plan, group: 'waiting', line: plan.line.replace(', so call them.', '. You called them.') };
}

// ---------------------------------------------------------------------------------------------
// Changing a row. The n8n workflow that writes the sheet checks the same rules against the sheet as it is at that moment.

/** The gap kept between the first WhatsApp message and the backup email. */
const EMAIL_GAP_DAYS = 2;

/** What approving a lead means: the first message on its day, and the backup email never before it. */
export function approval(row: Row, now = new Date()): Change {
  const from = cell(row, 'Send From');
  const start = isDay(from) && from > today(now) ? from : today(now);
  const out: Change = { Status: 'Approved' };
  if (!isDay(from)) out['Send From'] = start;
  if (cell(row, 'Email').includes('@') && cell(row, 'Email Body') && !cell(row, 'Email Sent At') && ['', 'draft', 'approved'].includes(cell(row, 'Email Status').toLowerCase())) {
    if (cell(row, 'Email Status').toLowerCase() !== 'approved') out['Email Status'] = 'Approved';
    const mail = cell(row, 'Email Send From');
    if (!isDay(mail) || mail <= start) out['Email Send From'] = plus(start, EMAIL_GAP_DAYS);
  }
  return out;
}

/** Back to a draft: neither the first message nor the email goes out until you approve it again. */
export function hold(row: Row): Change {
  return { Status: 'Draft', ...(cell(row, 'Email Status').toLowerCase() === 'approved' ? { 'Email Status': 'Draft' } : {}) };
}

export type Change = Partial<Record<'Status' | 'Email Status' | 'Send From' | 'Email Send From' | 'Message 1' | 'Follow-up Message' | 'Meet Message', string>>;
export const MESSAGE_MAX = 700;

/** Why this change is not allowed, or null when it is. `row` is the lead as the sheet has it. */
export function refuse(row: Row, change: Change, now = new Date()): string | null {
  const status = statusOf(row);
  const asked = !!cell(row, 'Asked At');
  for (const [column, value] of Object.entries(change)) {
    switch (column) {
      case 'Status':
        if (value === 'Rohit Talking' || value === 'Closed') break;
        if (value === 'No WhatsApp') {
          if (!['Draft', 'Approved', 'Asked', 'Followed Up', 'No WhatsApp'].includes(status)) return 'This lead has already answered.';
          break;
        }
        if (value === 'Draft') {
          if (asked || !['Approved', 'Draft'].includes(status)) return 'The first message has already gone out.';
          break;
        }
        if (value === 'Approved') {
          if (asked || cell(row, 'Last Reply')) return 'The first message has already gone out.';
          if (!['Draft', 'Approved', 'Closed', 'Rohit Talking'].includes(status)) return 'This lead cannot be approved any more.';
          if (!(change['Message 1'] ?? cell(row, 'Message 1')) || !(change['Meet Message'] ?? cell(row, 'Meet Message'))) return 'The messages for this lead are not written yet.';
          if (!isDay(change['Send From'] ?? cell(row, 'Send From'))) return 'Pick the day the first message should go out.';
          break;
        }
        // Undo after "Remove" or after taking over: back to where it was.
        if (['Asked', 'Followed Up', 'Meet Asked', 'Needs Rohit'].includes(value) && ['Closed', 'Rohit Talking'].includes(status) && asked) break;
        return 'This status cannot be set from the app.';
      case 'Email Status':
        if (!['Draft', 'Approved'].includes(value) || !['', 'draft', 'approved'].includes(cell(row, 'Email Status').toLowerCase())) return 'The email cannot be changed any more.';
        break;
      case 'Send From':
        if (asked) return 'The first message has already gone out.';
        if (!isDay(value) || value < today(now)) return 'Pick a day from today onwards.';
        break;
      case 'Email Send From':
        if (cell(row, 'Email Sent At')) return 'The email has already gone out.';
        if (!isDay(value) || value < today(now)) return 'Pick a day from today onwards.';
        break;
      case 'Message 1':
      case 'Follow-up Message':
      case 'Meet Message': {
        const went = { 'Message 1': 'Asked At', 'Follow-up Message': 'Follow-up At', 'Meet Message': 'Meet Asked At' }[column];
        if (cell(row, went)) return 'This message has already gone out.';
        if (value.trim().length < 5) return 'Write the message first.';
        if (value.length > MESSAGE_MAX) return `Keep it under ${MESSAGE_MAX} characters.`;
        break;
      }
      default:
        return 'This cannot be changed from the app.';
    }
  }
  return Object.keys(change).length ? null : 'Nothing to change.';
}
