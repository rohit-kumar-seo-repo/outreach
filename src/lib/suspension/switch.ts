// The on/off row of the "Suspension Leads" tab. Off stops all automatic messages of this list, whatever a lead says.
import { one, q } from '../db';
import { cell, SWITCH_ROW, type Row } from './plan';

export interface SwitchState {
  on: boolean;
  at: Date;
}

const KEY = 'suspension_switch';

export async function saveSwitch(on: boolean): Promise<void> {
  await q(`insert into app_state (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value, updated_at = now()`, [KEY, JSON.stringify({ on })]);
}

/** From the rows as read from the sheet. Anything but ON is off, as in the workflows. */
export async function readSwitch(rows: Row[]): Promise<void> {
  const row = rows.find((r) => cell(r, 'Lead ID').toUpperCase() === SWITCH_ROW);
  if (rows.length) await saveSwitch(!!row && cell(row, 'Status').toUpperCase() === 'ON');
}

/** Null: the list was never read. */
export async function switchState(): Promise<SwitchState | null> {
  const r = await one<{ value: { on?: boolean }; updated_at: Date }>('select value, updated_at from app_state where key = $1', [KEY]);
  return r ? { on: r.value.on === true, at: r.updated_at } : null;
}
