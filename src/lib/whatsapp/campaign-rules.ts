// What can be changed about a live WhatsApp campaign, and the rule for each value. Pure: used by the page,
// the server action and the tests. The n8n workflow "Outreach Dashboard: Campaign Settings" has the same list
// and the same rules, so a value it would refuse is refused here first, in plain words.

export const SETTING_KEYS = ['HI_PAUSE', 'HI_DAILY_LIMIT', 'HI_MSG1_TEXT', 'HI_PITCH_TEXT', 'PAUSE', 'SENDERS', 'MSG1_TEXT', 'MSG1_TEXT_G', 'FOLLOWUP_TEXT', 'FOLLOWUP_TEXT_G'] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];
export type SettingValues = Partial<Record<SettingKey, string>>;

/** What a placeholder becomes in the preview. */
export const PLACEHOLDERS: Record<string, { label: string; sample: string }> = {
  '{business}': { label: 'Business name', sample: 'Sparkle Cleaning' },
  '{Name}': { label: 'Business name', sample: 'Sparkle Cleaning' },
  '{Location}': { label: 'Area', sample: 'Jaipur' },
  '{City}': { label: 'City', sample: 'Jaipur' },
  '{Searches}': { label: 'Searches a month', sample: '2,400' },
};

export interface MessageDef {
  id: string;
  title: string;
  /** When it goes out. */
  when: string;
  /** One key, or the pair [cities with a search number, all other cities]. */
  keys: [SettingKey] | [SettingKey, SettingKey];
}

export interface CampaignControls {
  slug: string;
  /** The short name on the campaign cards. */
  name: string;
  how: string;
  pauseKey: SettingKey;
  /** One daily number for the campaign… */
  limit?: { key: SettingKey; max: number };
  /** …or one per WhatsApp number (stored as "session=label:limit,…"). */
  sendersKey?: SettingKey;
  schedule: string;
  messages: MessageDef[];
}

export const MAX_PER_NUMBER = 20;

export const CONTROLS: CampaignControls[] = [
  {
    slug: 'wa-hi-first',
    name: 'India: Hi first',
    how: 'Asks “are you from this business?” first. Your offer goes only to those who say yes.',
    pauseKey: 'HI_PAUSE',
    limit: { key: 'HI_DAILY_LIMIT', max: 15 },
    schedule: 'every day, 11 am to 1 pm',
    messages: [
      { id: 'first', title: 'First message', when: 'Sent to each new business', keys: ['HI_MSG1_TEXT'] },
      { id: 'offer', title: 'After they say yes', when: 'Sent 1 to 3 minutes after a yes', keys: ['HI_PITCH_TEXT'] },
    ],
  },
  {
    slug: 'wa-india-gads',
    name: 'India: Google Ads offer',
    how: 'Sends your offer straight away, then one follow-up to those who did not answer.',
    pauseKey: 'PAUSE',
    sendersKey: 'SENDERS',
    schedule: 'Monday to Saturday',
    messages: [
      { id: 'first', title: 'First message', when: 'Sent to each new business', keys: ['MSG1_TEXT', 'MSG1_TEXT_G'] },
      { id: 'followup', title: 'Follow-up', when: 'Sent from 3 hours later, only if they did not answer', keys: ['FOLLOWUP_TEXT', 'FOLLOWUP_TEXT_G'] },
    ],
  },
];

export function controlsFor(slug: string): CampaignControls | null {
  return CONTROLS.find((c) => c.slug === slug) ?? null;
}

interface TextRule {
  min: number;
  max: number;
  allowed: string[];
  needed?: string;
}

export const TEXT_RULES: Partial<Record<SettingKey, TextRule>> = {
  HI_MSG1_TEXT: { min: 5, max: 300, allowed: ['{business}'], needed: '{business}' },
  HI_PITCH_TEXT: { min: 20, max: 1500, allowed: [] },
  MSG1_TEXT: { min: 20, max: 1500, allowed: ['{Name}', '{Location}', '{City}', '{Searches}'] },
  MSG1_TEXT_G: { min: 20, max: 1500, allowed: ['{Name}', '{Location}', '{City}'] },
  FOLLOWUP_TEXT: { min: 20, max: 1500, allowed: ['{Name}', '{Location}', '{City}', '{Searches}'] },
  FOLLOWUP_TEXT_G: { min: 20, max: 1500, allowed: ['{Name}', '{Location}', '{City}'] },
};

/** Placeholders that work for every one of these keys. */
export function placeholdersFor(keys: readonly SettingKey[]): string[] {
  return (TEXT_RULES[keys[0]]?.allowed ?? []).filter((p) => keys.every((k) => TEXT_RULES[k]?.allowed.includes(p)));
}

export function checkText(key: SettingKey, value: string): string | null {
  const rule = TEXT_RULES[key];
  if (!rule) return 'This text cannot be changed here.';
  if (value.trim().length < rule.min) return 'This message is too short.';
  if (value.length > rule.max) return `This message is too long: ${value.length} of ${rule.max} characters.`;
  const odd = (value.match(/\{[^{}]*\}/g) ?? []).filter((h) => !rule.allowed.includes(h));
  if (odd.length) return `${odd[0]} cannot be filled in for this message. ${rule.allowed.length ? `Use ${rule.allowed.join(', ')}.` : 'Write it without { }.'}`;
  if (/[{}]/.test(value.replace(/\{[^{}]*\}/g, ''))) return 'There is a stray { or } in the message.';
  if (rule.needed && !value.includes(rule.needed)) return `Keep ${rule.needed} in this message. It becomes the business name.`;
  return null;
}

export interface Sender {
  session: string;
  label: string;
  limit: number;
}

const SENDER = /^(default=7011|dubai_car_recovery=8448|outreach2=8287):(1?\d|20)$/;

/** "default=7011:10,dubai_car_recovery=8448:10" → one entry per number. Null when it holds anything unexpected. */
export function parseSenders(value: string | undefined): Sender[] | null {
  const parts = String(value ?? '').split(',').map((s) => s.trim());
  if (!parts.every((p) => SENDER.test(p))) return null;
  return parts.map((p) => {
    const [session, rest] = p.split('=');
    const [label, limit] = rest.split(':');
    return { session, label, limit: Number(limit) };
  });
}

export function formatSenders(senders: Sender[]): string {
  return senders.map((s) => `${s.session}=${s.label}:${s.limit}`).join(',');
}

/** The value as it must be written to the sheet, or why it cannot be. */
export function checkSetting(key: string, value: unknown): { ok: true; value: string | number } | { ok: false; error: string } {
  const bad = (error: string) => ({ ok: false as const, error });
  if (!(SETTING_KEYS as readonly string[]).includes(key)) return bad('This setting cannot be changed here.');
  const k = key as SettingKey;
  if (k === 'HI_PAUSE' || k === 'PAUSE') return value === 'YES' || value === 'NO' ? { ok: true, value } : bad('Choose on or off.');
  if (k === 'HI_DAILY_LIMIT') {
    const n = typeof value === 'number' ? value : /^\d{1,2}$/.test(String(value)) ? Number(value) : NaN;
    return Number.isInteger(n) && n >= 0 && n <= 15 ? { ok: true, value: n } : bad('Choose 0 to 15 messages a day.');
  }
  if (k === 'SENDERS') {
    const s = typeof value === 'string' ? parseSenders(value) : null;
    return s && s.length <= 3 && new Set(s.map((x) => x.session)).size === s.length ? { ok: true, value: formatSenders(s) } : bad(`Choose 0 to ${MAX_PER_NUMBER} messages a day for each number.`);
  }
  if (typeof value !== 'string') return bad('This must be text.');
  const text = value.replace(/\r\n?/g, '\n').trim();
  const why = checkText(k, text);
  return why ? bad(why) : { ok: true, value: text };
}

/** The message as a business would see it. */
export function fillSample(text: string): string {
  return Object.entries(PLACEHOLDERS).reduce((t, [token, p]) => t.split(token).join(p.sample), text);
}

export interface CampaignState {
  on: boolean;
  /** Messages a day across its numbers; null when the sheet holds something this app does not understand. */
  perDay: number | null;
  senders: Sender[] | null;
}

export function campaignState(c: CampaignControls, values: SettingValues): CampaignState {
  const raw = (values[c.pauseKey] ?? '').trim().toUpperCase();
  // The two campaigns read their switch differently: Hi first only runs on an exact NO, the main one stops on an exact YES.
  const on = c.pauseKey === 'HI_PAUSE' ? raw === 'NO' : raw !== 'YES';
  if (c.sendersKey) {
    const senders = parseSenders(values[c.sendersKey]);
    return { on, senders, perDay: senders ? senders.reduce((n, s) => n + s.limit, 0) : null };
  }
  const n = parseInt(values[c.limit!.key] ?? '', 10);
  return { on, senders: null, perDay: Number.isNaN(n) ? null : Math.min(n, c.limit!.max) };
}
