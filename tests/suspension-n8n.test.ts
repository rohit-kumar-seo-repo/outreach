// The n8n workflow that writes the sheet has its own copy of the rules (docs/n8n/suspension-save.js). It must say yes
// and no to exactly the same changes as the app.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { suspensionSample } from '../src/cli/seed-suspension';
import { refuse, STATUSES, type Change, type Row } from '../src/lib/suspension/plan';

const code = readFileSync(new URL('../docs/n8n/suspension-save.js', import.meta.url), 'utf8');
type Answer = { ok: boolean; error?: string; update?: Row; row?: Row };
const run = (rows: Row[], body: unknown): Answer => {
  const node = new Function('$input', '$', code) as (input: unknown, $: unknown) => { json: Answer }[];
  return node({ all: () => rows.map((json) => ({ json })) }, () => ({ first: () => ({ json: { body } }) }))[0].json;
};
const now = new Date('2026-12-26T04:00:00Z');
const lead = (over: Row = {}) => suspensionSample('S301', 'Sample Print Shop', over, now);

describe('the n8n copy of the rules', () => {
  beforeAll(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });
  afterAll(() => void vi.useRealTimers());

  it('agrees with the app on every change', () => {
    const moments: Row[] = [{}, { 'Asked At': '2026-12-25T08:40:00Z' }, { 'Asked At': '2026-12-22T08:40:00Z', 'Follow-up At': '2026-12-25T08:40:00Z', 'Email Status': 'Sent', 'Email Sent At': '2026-12-25T06:00:00Z' }, { 'Asked At': '2026-12-25T08:40:00Z', 'Last Reply': 'Yes', 'Meet Asked At': '2026-12-25T08:50:00Z' }, { 'Send From': '', 'Message 1': '' }];
    const days = ['2026-12-25', '2026-12-26', '2027-02-30', 'soon', ''];
    const texts = ['A new message', 'Hi', 'x'.repeat(701)];
    const changes: Change[] = [
      ...STATUSES.map((s) => ({ Status: s })),
      { Status: 'something else' },
      { Status: 'Approved', 'Send From': '2026-12-26', 'Message 1': 'A new message' },
      ...['Draft', 'Approved', 'Sent'].map((s) => ({ 'Email Status': s })),
      ...days.flatMap((d) => [{ 'Send From': d }, { 'Email Send From': d }]),
      ...texts.flatMap((t) => [{ 'Message 1': t }, { 'Follow-up Message': t }, { 'Meet Message': t }]),
      { 'WhatsApp Number': '919000000999' } as Change,
      {},
    ];
    let yes = 0;
    let no = 0;
    for (const status of [...STATUSES, 'approved', 'odd'])
      for (const m of moments)
        for (const set of changes) {
          const row = lead({ ...m, Status: status });
          const app = refuse(row, set, now);
          const there = run([lead({ 'Lead ID': 'S999' }), row], { id: 'S301', set });
          expect({ status, m, set, error: there.ok ? null : there.error }).toEqual({ status, m, set, error: app });
          if (there.ok) {
            yes++;
            // Only the changed cells are written, and the answer is the whole row.
            expect(there.update).toEqual({ 'Lead ID': 'S301', ...set });
            expect(there.row).toEqual({ ...row, ...set });
          } else no++;
        }
    expect(yes).toBeGreaterThan(100);
    expect(no).toBeGreaterThan(100);
  });

  it('switches only the switch, and nothing it does not know', () => {
    const sw = { 'Lead ID': 'SWITCH', Status: 'ON' };
    expect(run([sw, lead()], { id: 'SWITCH', set: { Status: 'PAUSE' } })).toMatchObject({ ok: true, update: { 'Lead ID': 'SWITCH', Status: 'PAUSE' } });
    for (const body of [{ id: 'SWITCH', set: { Status: 'Draft' } }, { id: 'SWITCH', set: { Status: 'ON', 'Message 1': 'Hello there' } }, { id: 'S404', set: { Status: 'Closed' } }, { id: '', set: { Status: 'Closed' } }, { id: 'S301', set: { Status: 1 } }, { id: 'S301', set: ['Closed'] }, {}, undefined])
      expect(run([sw, lead()], body).ok).toBe(false);
    // Two rows with the same id: touch neither.
    expect(run([lead(), lead()], { id: 'S301', set: { Status: 'Closed' } }).ok).toBe(false);
  });
});
