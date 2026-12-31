// What is known about a business with a suspended Google Ads account, read from its row in the "Suspension Leads" tab.
// The tab has no columns for the problem itself: it is in the sentence of the email that repeats what the business
// posted ("You mentioned an … suspension, … and three rejected appeals"). Pure: safe on client and server.

export interface Problem {
  /** The Google Ads policy named as the reason, null when the post did not say. */
  policy: string | null;
  /** Appeals Google already rejected. */
  appeals: number | null;
  /** Anything else they said about it, e.g. "Printer ads added by an outside agency". */
  more: string | null;
  /** Remarks about the contact, e.g. "Reservations line, post written by an agency". */
  contact: string | null;
  /** What is known about the case: the lines under the first one in Notes. */
  research: string | null;
  /** Their post in the Google Ads Community. */
  post: string | null;
}

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const POLICY =
  /\b(unacceptable business practices|circumventing systems|suspicious payment(?: activity| method)?|unpaid balance|misrepresentation|counterfeit(?: goods)?|malicious (?:or unwanted )?software|compromised (?:site|account)|coordinated deceptive practices|trade sanctions(?: violation)?|promotional code abuse|unauthori[sz]ed account activity|multiple accounts?|billing and payment(?:s)?|account integrity|business operations verification|advertiser verification|healthcare and medicines|gambling and games|financial (?:products and )?services)\b/i;

/** The part of the email about their post: everything before "We have fixed many …" is about them, the rest is about you. */
function aboutThem(row: Row): string {
  const body = str(row['Email Body']) || str(row['Email Body (WhatsApp failed)']);
  return body.split(/\n\s*\n/).filter((p) => !/^(hello|hi|dear)\b[^.]*$/i.test(p.trim())).join('\n').split(/\b(?:we have|we've|we are|we're|if it is still|if you don't)\b/i)[0].replace(/\s+/g, ' ');
}

export function problemOf(row: Row): Problem {
  const [place, ...lines] = str(row.Notes).split(/\r?\n/);
  const research = lines.join('\n').trim();
  const mail = aboutThem(row);
  const about = `${mail} ${research}`;
  const policy = about.match(POLICY)?.[1] ?? null;
  const count = about.match(/\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:rejected|failed|denied|unsuccessful)\s+appeals?\b/i)?.[1];
  const appeals = count ? (NUMBERS.includes(count.toLowerCase()) ? NUMBERS.indexOf(count.toLowerCase()) : Number(count)) : /\b(?:rejected|failed|denied|unsuccessful) appeal\b/i.test(about) ? 1 : null;
  const said = mail.match(/\byou mentioned (?:an? )?(.+?)[.!?](?:\s|$)/i)?.[1] ?? '';
  const more = said
    .split(/,\s*(?:and\s+)?|\s+and\s+(?=(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b)/i)
    .map((x) => x.trim())
    .filter((x) => x && !/\bsuspen|\bappeals?\b/i.test(x))
    .join(', ');
  const [, ...remarks] = place.split(',');
  const contact = remarks.join(',').trim();
  const link = str(row['Post Link']);
  return { policy: policy ? policy.replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/ (And|Or) /g, (w) => w.toLowerCase()) : null, appeals, more: more ? upper(more) : null, contact: contact ? upper(contact) : null, research: research || null, post: /^https:\/\/\S+$/.test(link) ? link : null };
}

/** "Unacceptable Business Practices, 4 appeals rejected" */
export function problemLine(p: Pick<Problem, 'policy' | 'appeals'>): string {
  const appeals = p.appeals ? `${p.appeals} ${p.appeals === 1 ? 'appeal' : 'appeals'} rejected` : null;
  return [p.policy ?? (appeals ? null : 'Suspended, they did not say why'), appeals].filter(Boolean).join(', ');
}

export function asProblem(v: unknown): Problem | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const s = (k: string) => (typeof o[k] === 'string' && o[k] ? (o[k] as string) : null);
  return { policy: s('policy'), appeals: typeof o.appeals === 'number' ? o.appeals : null, more: s('more'), contact: s('contact'), research: s('research'), post: s('post') };
}
