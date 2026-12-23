// Ready replies: on or off, the name under your emails, and what the AI may say about you.
import { one, q } from '../db';

export interface BriefSettings {
  /** Off: nothing is sent to the AI; the built-in texts are used. */
  on: boolean;
  /** The name under your emails. */
  me: string;
  /** Your own version of "what it knows about you". Null: the first text, kept in n8n. */
  about: string | null;
}

export const DEFAULT_BRIEF_SETTINGS: BriefSettings = { on: true, me: 'Rohit Kumar', about: null };
export const ABOUT_MAX = 4000;

export async function briefSettings(): Promise<BriefSettings> {
  const row = await one<{ value: Partial<BriefSettings> }>(`select value from app_state where key = 'brief_settings'`);
  return { ...DEFAULT_BRIEF_SETTINGS, ...(row?.value ?? {}) };
}

export async function saveBriefSettings(patch: Partial<BriefSettings>): Promise<BriefSettings> {
  const next = { ...(await briefSettings()), ...patch };
  await q(`insert into app_state (key, value) values ('brief_settings', $1) on conflict (key) do update set value = excluded.value, updated_at = now()`, [JSON.stringify(next)]);
  return next;
}
