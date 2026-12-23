// What may be changed about a live WhatsApp campaign, and how its settings are read.
import { describe, expect, it } from 'vitest';
import { campaignState, checkSetting, checkText, controlsFor, CONTROLS, fillSample, parseSenders, placeholdersFor, SETTING_KEYS } from '@/lib/whatsapp/campaign-rules';
import { pickSettings, settingsUrl } from '@/lib/whatsapp/live-settings';
import { registry } from '@/lib/registry';

const ok = (k: string, v: unknown) => checkSetting(k, v);

describe('campaign settings', () => {
  it('only the listed settings can be changed; keys that hold numbers or accounts cannot', () => {
    for (const k of ['ADMIN_CHATID', 'ALERT_SESSION', 'WAHA_URL', '', '__proto__']) expect(ok(k, 'x').ok).toBe(false);
    expect(ok('PAUSE', 'YES')).toEqual({ ok: true, value: 'YES' });
    expect(ok('HI_PAUSE', 'no').ok).toBe(false);
    expect(ok('PAUSE', true).ok).toBe(false);
  });

  it('daily limits stay inside the safe range', () => {
    expect(ok('HI_DAILY_LIMIT', '12')).toEqual({ ok: true, value: 12 });
    expect(ok('HI_DAILY_LIMIT', 0)).toEqual({ ok: true, value: 0 });
    for (const v of [16, -1, 2.5, '1e1', ' 5', 'ten', null]) expect(ok('HI_DAILY_LIMIT', v).ok).toBe(false);
    expect(ok('SENDERS', 'default=7011:20,dubai_car_recovery=8448:0')).toEqual({ ok: true, value: 'default=7011:20,dubai_car_recovery=8448:0' });
    for (const v of ['default=7011:21', 'default=7011:5,default=7011:5', 'other=1:5', 'default=8448:5', '', 'default=7011:-1']) expect(ok('SENDERS', v).ok).toBe(false);
  });

  it('a message keeps its placeholders right, or says what is wrong', () => {
    expect(checkText('HI_MSG1_TEXT', 'Hi, are you from {business}?')).toBeNull();
    expect(checkText('HI_MSG1_TEXT', 'Hi, are you there?')).toMatch(/Keep \{business\}/);
    expect(checkText('MSG1_TEXT', 'Hello {Name}, a line that is long enough {Searches}')).toBeNull();
    expect(checkText('MSG1_TEXT_G', 'Hello {Name}, a line that is long enough {Searches}')).toMatch(/\{Searches\} cannot/);
    expect(checkText('HI_PITCH_TEXT', 'Hello {name}, a line that is long enough')).toMatch(/\{name\} cannot/);
    expect(checkText('HI_PITCH_TEXT', 'A line that is long enough with a stray {')).toMatch(/stray/);
    expect(checkText('HI_PITCH_TEXT', 'x'.repeat(1501))).toMatch(/too long/);
    expect(checkText('HI_PITCH_TEXT', '   short   ')).toMatch(/too short/);
    expect(ok('HI_PITCH_TEXT', '  Line one of the offer\r\nLine two  ')).toEqual({ ok: true, value: 'Line one of the offer\nLine two' });
    expect(placeholdersFor(['MSG1_TEXT', 'MSG1_TEXT_G'])).toEqual(['{Name}', '{Location}', '{City}']);
    expect(fillSample('Hi {business}, {business}?')).toBe('Hi Sparkle Cleaning, Sparkle Cleaning?');
  });

  it('reads on and off exactly as the sending workflows do', () => {
    const hi = controlsFor('wa-hi-first')!;
    const main = controlsFor('wa-india-gads')!;
    expect(campaignState(hi, { HI_PAUSE: 'NO', HI_DAILY_LIMIT: '10' })).toMatchObject({ on: true, perDay: 10 });
    for (const v of ['YES', '', undefined, 'maybe']) expect(campaignState(hi, { HI_PAUSE: v }).on).toBe(false);
    expect(campaignState(main, { PAUSE: 'YES', SENDERS: 'default=7011:10,dubai_car_recovery=8448:5' })).toMatchObject({ on: false, perDay: 15 });
    for (const v of ['NO', '', undefined]) expect(campaignState(main, { PAUSE: v }).on).toBe(true);
    expect(campaignState(main, { SENDERS: 'something else' })).toMatchObject({ perDay: null, senders: null });
    expect(parseSenders('default=7011:10')).toEqual([{ session: 'default', label: '7011', limit: 10 }]);
  });

  it('every campaign with controls exists, and its keys are known', () => {
    for (const c of CONTROLS) {
      expect(registry().campaigns.find((x) => x.slug === c.slug)?.channel).toBe('whatsapp');
      for (const k of [c.pauseKey, c.limit?.key, c.sendersKey, ...c.messages.flatMap((m) => m.keys)]) if (k) expect(SETTING_KEYS).toContain(k);
    }
    expect(controlsFor('gads-outreach')).toBeNull();
  });

  it('keeps only campaign settings from the sheet, never your number', () => {
    expect(pickSettings([{ Key: ' PAUSE ', Value: 'YES' }, { Key: 'ADMIN_CHATID', Value: 'secret' }, { Key: 'HI_DAILY_LIMIT', Value: 10 }, { Value: 'x' }])).toEqual({ PAUSE: 'YES', HI_DAILY_LIMIT: '10' });
    expect(settingsUrl('https://n8n.example/webhook/outreach-dashboard-bridge')).toBe('https://n8n.example/webhook/outreach-dashboard-settings');
    expect(settingsUrl('http://host:5678/webhook/outreach-dashboard-bridge/')).toBe('http://host:5678/webhook/outreach-dashboard-settings');
  });
});
