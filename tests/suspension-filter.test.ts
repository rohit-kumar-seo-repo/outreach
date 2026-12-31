import { describe, expect, it } from 'vitest';
import { callState, countryOf, matches } from '../src/lib/suspension/filter';
import type { SuspensionLead } from '../src/lib/suspension/list';

const lead = (over: { digits?: string; outcome?: string | null; group?: string; research?: string } = {}) => {
  const digits = over.digits ?? '919000000101';
  return {
    lead: { name: 'Sample Print Shop', city: 'Pune', email: null, links: { intlDigits: digits }, lastCallAt: over.outcome ? new Date() : null, lastCallOutcome: over.outcome ?? null },
    country: countryOf(digits),
    problem: { policy: 'Misrepresentation', research: over.research ?? null },
    plan: { group: over.group ?? 'waiting' },
  } as unknown as SuspensionLead;
};
const all = { country: null, call: null, term: '' };

describe('finding a suspension lead', () => {
  it('knows the country from the number', () => {
    expect(['919000000101', '971500000000', '27600000000', '96590000000', '6285000000000', '447000000000', '84900000000', '12025550100', '999', null].map(countryOf)).toEqual(['India', 'UAE', 'South Africa', 'Kuwait', 'Indonesia', 'United Kingdom', 'Vietnam', 'US / Canada', 'Other', 'Other']);
  });
  it('sorts by call, and leaves out who cannot be called', () => {
    expect(callState(lead())).toBe('todo');
    expect(callState(lead({ outcome: 'no_answer' }))).toBe('again');
    expect(callState(lead({ outcome: 'busy' }))).toBe('again');
    expect(callState(lead({ outcome: 'connected', group: 'yours' }))).toBe('spoke');
    expect(callState(lead({ outcome: 'wrong_number' }))).toBeNull();
    expect(callState(lead({ group: 'done' }))).toBeNull();
  });
  it('combines country, call and search', () => {
    expect(matches(lead(), { country: 'India', call: 'todo', term: 'print' })).toBe(true);
    expect(matches(lead(), { ...all, country: 'UAE' })).toBe(false);
    expect(matches(lead(), { ...all, call: 'spoke' })).toBe(false);
    expect(matches(lead(), { ...all, term: '+91 90000 00101' })).toBe(true);
    expect(matches(lead({ research: 'Payments profile mismatch' }), { ...all, term: 'mismatch' })).toBe(true);
    expect(matches({ ...lead(), note: { body: 'Owner back Monday', at: new Date() } }, { ...all, term: 'back mon' })).toBe(true);
    expect(matches(lead(), { ...all, term: 'nobody' })).toBe(false);
  });
});
