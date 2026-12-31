// Finding a lead in the suspension list: by country (from the number), by call, and by name. Pure.
import type { SuspensionLead } from './list';

const COUNTRIES: Record<string, string> = {
  '1': 'US / Canada', '27': 'South Africa', '31': 'Netherlands', '33': 'France', '34': 'Spain', '39': 'Italy', '40': 'Romania', '41': 'Switzerland',
  '44': 'United Kingdom', '48': 'Poland', '49': 'Germany', '51': 'Peru', '52': 'Mexico', '54': 'Argentina', '55': 'Brazil', '56': 'Chile', '57': 'Colombia',
  '60': 'Malaysia', '61': 'Australia', '62': 'Indonesia', '63': 'Philippines', '64': 'New Zealand', '65': 'Singapore', '66': 'Thailand', '81': 'Japan',
  '84': 'Vietnam', '86': 'China', '90': 'Turkey', '91': 'India', '92': 'Pakistan', '94': 'Sri Lanka', '212': 'Morocco', '234': 'Nigeria', '254': 'Kenya',
  '351': 'Portugal', '353': 'Ireland', '856': 'Laos', '880': 'Bangladesh', '965': 'Kuwait', '966': 'Saudi Arabia', '968': 'Oman', '971': 'UAE',
  '972': 'Israel', '973': 'Bahrain', '974': 'Qatar', '977': 'Nepal',
};

/** The country of an international number (digits only). No dialing code starts with another one, so the order does not matter. */
export function countryOf(digits: string | null | undefined): string {
  const d = digits ?? '';
  return COUNTRIES[d.slice(0, 3)] ?? COUNTRIES[d.slice(0, 2)] ?? COUNTRIES[d.slice(0, 1)] ?? 'Other';
}

export const CALL_FILTERS = { todo: 'Not called yet', again: 'Call again', spoke: 'Spoke' } as const;
export type CallFilter = keyof typeof CALL_FILTERS;
export const isCallFilter = (v: unknown): v is CallFilter => typeof v === 'string' && Object.hasOwn(CALL_FILTERS, v);

type Callable = { lead: Pick<SuspensionLead['lead'], 'lastCallAt' | 'lastCallOutcome'>; plan: Pick<SuspensionLead['plan'], 'group'> };

/** Where a lead is with your calls. Null: closed or a wrong number, so nobody to call. */
export function callState(x: Callable): CallFilter | null {
  if (x.lead.lastCallOutcome === 'connected') return 'spoke';
  if (x.plan.group === 'done' || x.lead.lastCallOutcome === 'wrong_number') return null;
  return x.lead.lastCallAt ? 'again' : 'todo';
}

export interface Filter {
  country: string | null;
  call: CallFilter | null;
  term: string;
}

export function matches(x: SuspensionLead, f: Filter): boolean {
  if (f.country && x.country !== f.country) return false;
  if (f.call && callState(x) !== f.call) return false;
  const term = f.term.trim().toLowerCase();
  if (!term) return true;
  const number = term.replace(/[\s+()-]/g, '');
  if (/^\d{3,}$/.test(number) && (x.lead.links.intlDigits ?? '').includes(number)) return true;
  return [x.lead.name, x.lead.city, x.country, x.lead.email, x.problem.policy, x.problem.research, x.note?.body].some((v) => v?.toLowerCase().includes(term));
}
