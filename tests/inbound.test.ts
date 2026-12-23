import { describe, expect, it } from 'vitest';
import { formIntent, inboundPhone, looksLikeSpam, mapInbound, parseWhen } from '@/lib/inbound/map';
import { isQuiet, DEFAULT_PUSH_SETTINGS } from '@/lib/push/settings';

const now = new Date('2026-12-22T10:00:00Z');

describe('inbound rows', () => {
  it('reads India-time sheet dates and ISO dates', () => {
    expect(parseWhen('2026-12-19 15:35:28')?.toISOString()).toBe('2026-12-19T10:05:28.000Z');
    expect(parseWhen('2026-12-19 1:45')?.toISOString()).toBe('2026-12-18T20:15:00.000Z');
    expect(parseWhen('2026-12-19T10:00:00Z')?.toISOString()).toBe('2026-12-19T10:00:00.000Z');
    expect(parseWhen('soon')).toBeNull();
  });

  it('keeps foreign numbers as typed and adds 91 only to Indian mobiles', () => {
    expect(inboundPhone('98765 43210')).toBe('919876543210');
    expect(inboundPhone('09876543210')).toBe('919876543210');
    expect(inboundPhone('+44 7700 900123')).toBe('447700900123');
    expect(inboundPhone("'+1 415-555-0100")).toBe('14155550100');
    expect(inboundPhone('12')).toBeNull();
  });

  it('a form is always worth answering, spam is not', () => {
    expect(formIntent('')).toBe('interested');
    expect(formIntent('hi')).toBe('interested');
    expect(formIntent('Please call me today')).toBe('callback');
    expect(looksLikeSpam('buy https://a.example https://b.example https://c.example')).toBe(true);
    expect(looksLikeSpam('मेरी वेबसाइट के लिए SEO चाहिए')).toBe(false);
  });

  it('only takes forms from the three own sites', () => {
    const row = { lead_id: 'x1', received_at: '2026-12-22T09:00:00Z', name: 'A', email: 'a@b.com', phone: '', message: 'Need SEO' };
    expect(mapInbound('website_form_leads', { ...row, site: 'www.rohitkumarseo.com' }, { now })?.campaign).toBe('web-rohitkumarseo');
    expect(mapInbound('website_form_leads', { ...row, site: 'constructionsupportsystem.co.uk' }, { now })).toBeNull();
    expect(mapInbound('website_form_leads', { ...row, email: 'nope', site: 'rohitkumarseo.com' }, { now })).toBeNull(); // no way to answer
  });

  it('skips preview-site tests and own bookings', () => {
    const lead = { LeadID: 'L1', 'Received (IST)': '2026-12-22 10:00:00', Name: 'A', Email: 'a@b.com' };
    expect(mapInbound('website_leads', { ...lead, Page: 'https://x.vercel.app/contact' }, { now })).toBeNull();
    expect(mapInbound('website_leads', { ...lead, Page: 'https://rkdigitalmedia.in/contact' }, { now })?.needsYou).toBe(true);
    const booking = { uid: 'u', start_time: '2026-12-23T10:00:00Z', attendee_email: 'me@own.example', title: '30 min call between A and B', status: 'accepted' };
    expect(mapInbound('cal_bookings', booking, { now, isInternal: (e) => e.endsWith('@own.example') })).toBeNull();
    expect(mapInbound('cal_bookings', booking, { now })?.title).toBe('30 min call');
  });

  it('ignores form checks from our own site addresses, not the owner trying a form', () => {
    const isOwnDomain = (e: string) => e.endsWith('@own.example.org');
    const isInternal = (e: string) => e === 'me@mail.com' || isOwnDomain(e);
    const send = (email: string) => mapInbound('website_leads', { LeadID: 'L1', 'Received (IST)': '2026-12-22 10:00:00', Name: 'A', Email: email }, { now, isInternal, isOwnDomain });
    expect(send('test@own.example.org')).toBeNull();
    expect(send('qa@example.invalid')).toBeNull();
    expect(send('a@example.com')).toBeNull();
    expect(send('me@mail.com')?.needsYou).toBe(true);
    expect(send('sam@contest.com')?.needsYou).toBe(true);
    expect(send('sam@latest.co.uk')?.needsYou).toBe(true);
  });

  it('radar: open posts wait for you (warm ones under When free), answered and old ones do not', () => {
    const p = { ID: 'r1', 'Found At (IST)': '2026-12-22 09:00', Link: 'https://forum.example/1', Title: 'Suspended', Source: 'Forum' };
    expect(mapInbound('intent_radar', { ...p, Priority: 'HOT' }, { now })?.needsYou).toBe(true);
    expect(mapInbound('intent_radar', { ...p, Priority: 'WARM' }, { now })).toMatchObject({ needsYou: true, status: 'warm' });
    expect(mapInbound('intent_radar', { ...p, Priority: 'HOT', Outcome: 'Auto-posted' }, { now })?.needsYou).toBe(false);
    expect(mapInbound('intent_radar', { ...p, Priority: 'HOT', 'Found At (IST)': '2026-12-01 09:00' }, { now })).toBeNull();
    expect(mapInbound('intent_radar', { ...p, Priority: 'HOT', Link: 'javascript:alert(1)' }, { now })).toBeNull();
  });
});

describe('quiet hours', () => {
  it('cross midnight in India time', () => {
    const at = (iso: string) => isQuiet(DEFAULT_PUSH_SETTINGS, new Date(iso));
    expect(at('2026-12-22T16:29:00Z')).toBe(false); // 21:59
    expect(at('2026-12-22T16:30:00Z')).toBe(true); // 22:00
    expect(at('2026-12-22T19:00:00Z')).toBe(true); // 00:30
    expect(at('2026-12-23T02:29:00Z')).toBe(true); // 07:59
    expect(at('2026-12-23T02:30:00Z')).toBe(false); // 08:00
    expect(isQuiet({ ...DEFAULT_PUSH_SETTINGS, quiet: false }, new Date('2026-12-22T19:00:00Z'))).toBe(false);
  });
});
