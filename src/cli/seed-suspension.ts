// Invented rows for the "Suspension Leads" tab, one per state. Used by the preview and by the database tests.
import { today, type Row } from '../lib/suspension/plan';

const DAY = 86400_000;

export function suspensionSample(id: string, name: string, over: Row = {}, now = new Date()): Row {
  const day = (n: number) => today(new Date(now.getTime() + n * DAY));
  return {
    'Lead ID': id,
    'Business Name': name,
    'WhatsApp Number': `9190000003${id.replace(/\D/g, '').slice(-2).padStart(2, '0')}`,
    Status: 'Approved',
    'Send From': day(1),
    'Message 1': `SAMPLE: Hi, is this ${name}? I saw your post in the Google Ads Community. Is the account still suspended?`,
    'Meet Message': 'SAMPLE: Thanks for confirming. Can we do a short Google Meet to understand the situation? What day and time suits you?',
    'Follow-up Message': 'SAMPLE: Hi, just checking if you still need help with the suspended account.',
    'Asked At': '',
    'Follow-up At': '',
    'Meet Asked At': '',
    'Last Reply': '',
    'Reply Type': '',
    Claim: '',
    'Post Link': 'https://support.google.com/google-ads/thread/100000001',
    Notes: 'Sample City A',
    Email: `owner-${id.toLowerCase()}@client-sample.invalid`,
    'Email Subject': 'Your suspended Google Ads account',
    'Email Body':
      'Hello,\n\nI messaged you on WhatsApp about your Google Ads Community post. You mentioned an Unacceptable Business Practices suspension and three rejected appeals.\n\nWe have fixed many suspension cases. Can we talk?',
    'Email Body (WhatsApp failed)': 'Hello,\n\nI saw your Google Ads Community post. You mentioned an Unacceptable Business Practices suspension and three rejected appeals.\n\nWe have fixed many suspension cases. Can we talk?',
    'Email Send From': day(3),
    'Email Status': 'Approved',
    'Email Sent At': '',
    'Email Claim': '',
    'Email Reply': '',
    ...over,
  };
}

export function suspensionSamples(now = new Date()): Row[] {
  const ago = (hours: number) => new Date(now.getTime() - hours * 3600_000).toISOString();
  const mentioned = (what: string) => ({ 'Email Body': `Hello,\n\nI messaged you on WhatsApp about your Google Ads Community post. You mentioned ${what}.\n\nWe have fixed many suspension cases. Can we talk?` });
  const s = (id: string, name: string, over: Row = {}) => suspensionSample(id, name, over, now);
  return [
    { ...Object.fromEntries(Object.keys(s('S', 'x')).map((k) => [k, ''])), 'Lead ID': 'SWITCH', Status: 'ON' },
    s('S301', 'Sample Print Shop', { Status: 'Draft', 'Email Status': 'Draft', Notes: 'Sample City A, reservations line, post written by an agency\nSAMPLE: Appeal link loops back to verification.\nSAMPLE: Ask for the owner.', ...mentioned('a Circumventing Systems suspension, printer ads added by an outside agency, and four rejected appeals') }),
    s('S302', 'Sample Hill Resort'),
    s('S303', 'Sample Coaching Classes and Training Institute', { Notes: 'Sample City B', 'Post Link': '', ...mentioned('a suspicious payment suspension and one rejected appeal') }),
    s('S304', 'Sample Movers', { Status: 'Asked', 'Asked At': ago(26), 'Send From': '' }),
    s('S305', 'Sample Travel Desk', { Status: 'Needs Rohit', 'Asked At': ago(50), 'Meet Asked At': ago(20), 'Last Reply': 'SAMPLE: Yes it is still suspended.', 'Reply Type': 'YES', 'Email Status': 'Not needed' }),
    s('S306', 'Sample Diagnostics', { 'WhatsApp Number': '971500000306', Status: 'No WhatsApp', Notes: 'Sample City C' }),
    s('S307', 'Sample Furniture', { Status: 'Rohit Talking', 'Asked At': ago(90), 'Last Reply': 'SAMPLE: ok', 'Reply Type': 'YES' }),
    s('S308', 'Sample Jewellers', { Status: 'Closed', 'Asked At': ago(120), 'Last Reply': 'SAMPLE: no', 'Reply Type': 'NO' }),
  ];
}
