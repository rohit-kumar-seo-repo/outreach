import { one, q } from '@/lib/db';
import { env } from '@/lib/env';

export interface PushSettings {
  /** Buzz for every lead to answer now, and for booked calls. */
  now: boolean;
  /** One more buzz if a "now" lead was not opened after REPEAT_MINUTES. */
  repeat: boolean;
  /** One message at MORNING_AT with who needs you today. */
  morning: boolean;
  /** The same "now" leads and new bookings as a WhatsApp message to your own number. */
  whatsapp: boolean;
  quiet: boolean;
  /** Hours in the app timezone, 0-23. The quiet time may cross midnight. */
  quietStart: number;
  quietEnd: number;
}

export const DEFAULT_PUSH_SETTINGS: PushSettings = { now: true, repeat: true, morning: true, whatsapp: true, quiet: true, quietStart: 22, quietEnd: 8 };

export async function pushSettings(): Promise<PushSettings> {
  const row = await one<{ value: Partial<PushSettings> }>(`select value from app_state where key = 'push_settings'`);
  return { ...DEFAULT_PUSH_SETTINGS, ...(row?.value ?? {}) };
}

export async function savePushSettings(patch: Partial<PushSettings>): Promise<void> {
  const next = { ...(await pushSettings()), ...patch };
  await q(`insert into app_state (key, value) values ('push_settings', $1) on conflict (key) do update set value = excluded.value, updated_at = now()`, [JSON.stringify(next)]);
}

export function isQuiet(s: PushSettings, now = new Date()): boolean {
  if (!s.quiet || s.quietStart === s.quietEnd) return false;
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: env.timezone, hour: '2-digit', hourCycle: 'h23' }).format(now));
  return s.quietStart < s.quietEnd ? h >= s.quietStart && h < s.quietEnd : h >= s.quietStart || h < s.quietEnd;
}

/** Minutes after midnight in the app timezone. */
export function localMinutes(now: Date): number {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: env.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now).split(':').map(Number);
  return h * 60 + m;
}
