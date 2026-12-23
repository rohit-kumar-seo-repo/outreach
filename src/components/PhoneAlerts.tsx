'use client';

// Turning phone alerts on for this device, and the small helpers that go with it (icon number, "opened" mark).
import { BellRing, Check, Loader2, Share, X } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState, useTransition } from 'react';
import { deviceKnown, markSeen, removeDevice, saveDevice, saveMyNumber, sendTestAlert, sendWhatsAppTest, updatePushSettings } from '@/app/actions/push';
import type { PushSettings } from '@/lib/push/settings';

type State = 'checking' | 'on' | 'off' | 'blocked' | 'open-from-icon' | 'unsupported';

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
const deviceName = () => (/iPhone/.test(navigator.userAgent) ? 'iPhone' : isIos() ? 'iPad' : /Android/.test(navigator.userAgent) ? 'Android phone' : /Mac/.test(navigator.platform) ? 'Mac' : /Win/.test(navigator.platform) ? 'Windows PC' : 'Browser');

async function currentSub(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration('/');
  return (await reg?.pushManager.getSubscription()) ?? null;
}

function useDevice(): [State, () => Promise<void>] {
  const [state, setState] = useState<State>('checking');
  const check = useCallback(async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return setState(isIos() && !installed() ? 'open-from-icon' : 'unsupported');
    if (Notification.permission === 'denied') return setState('blocked');
    try {
      const sub = await currentSub();
      setState(sub && Notification.permission === 'granted' && (await deviceKnown(sub.endpoint)) ? 'on' : 'off');
    } catch {
      setState('off');
    }
  }, []);
  useEffect(() => {
    void check();
  }, [check]);
  return [state, check];
}

function keyBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const raw = atob(b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64url.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Must run straight from a tap: iPhones only show the permission question then. */
async function turnOn(publicKey: string): Promise<string | null> {
  if ((await Notification.requestPermission()) !== 'granted') return 'Alerts were not allowed. You can allow them in the phone’s Settings, under Notifications, Outreach.';
  await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  const reg = await navigator.serviceWorker.ready;
  const old = await reg.pushManager.getSubscription();
  const sub = old ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
  const j = sub.toJSON();
  const r = await saveDevice({ endpoint: sub.endpoint, p256dh: j.keys?.p256dh ?? '', auth: j.keys?.auth ?? '', device: deviceName() });
  return r.ok ? null : r.error;
}

function EnableButton({ publicKey, onDone, className = '' }: { publicKey: string; onDone: () => Promise<void>; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className={className}>
      <button
        type="button"
        disabled={busy}
        className="btn btn-primary btn-lg w-full justify-center sm:w-auto"
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            setError(await turnOn(publicKey));
          } catch (e) {
            setError(`Could not turn alerts on: ${(e as Error).message}`);
          }
          await onDone();
          setBusy(false);
        }}
      >
        {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <BellRing size={18} aria-hidden />}
        Turn on alerts
      </button>
      {error && (
        <p role="alert" className="mt-2 text-[13px] text-critical">
          {error}
        </p>
      )}
    </div>
  );
}

/** On Today, until this phone has alerts on (or you close it on this device). */
export function AlertsBanner({ publicKey }: { publicKey: string }) {
  const [state, check] = useDevice();
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    try {
      setHidden(localStorage.getItem('alerts-banner') === 'closed');
    } catch {
      setHidden(false);
    }
  }, []);
  if (hidden || (state !== 'off' && state !== 'open-from-icon')) return null;
  return (
    <div className="card relative mt-4 flex flex-col gap-3 p-4 pr-12 sm:flex-row sm:items-center">
      <span className="icon-grad attn-reply">
        <BellRing size={16} aria-hidden />
      </span>
      <p className="flex-1 text-[13.5px] leading-snug text-ink-2">
        <strong className="block text-[15px] font-semibold text-ink">Get a buzz when a new lead comes in</strong>
        {state === 'off' ? 'Website enquiries and booked calls appear on your lock screen. Silent at night.' : 'On an iPhone, open this app from its Home Screen icon first. Then this button appears.'}
      </p>
      {state === 'off' && <EnableButton publicKey={publicKey} onDone={check} />}
      <button
        type="button"
        aria-label="Close"
        className="icon-btn absolute right-1.5 top-1.5"
        onClick={() => {
          setHidden(true);
          try {
            localStorage.setItem('alerts-banner', 'closed');
          } catch {
            /* closes for now */
          }
        }}
      >
        <X size={17} aria-hidden />
      </button>
    </div>
  );
}

export function Toggle({ on, label, help, onChange }: { on: boolean; label: string; help: string; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex min-h-14 w-full items-center justify-between gap-4 py-2.5 text-left">
      <span>
        <span className="block text-[14.5px] font-semibold text-ink">{label}</span>
        <span className="block text-[12.5px] text-ink-3">{help}</span>
      </span>
      <span className={`relative h-[30px] w-[50px] shrink-0 rounded-full transition-colors ${on ? 'bg-emerald-600' : 'bg-slate-300'}`} aria-hidden>
        <span className={`absolute top-[3px] h-6 w-6 rounded-full bg-white shadow transition-[left] ${on ? 'left-[23px]' : 'left-[3px]'}`} />
      </span>
    </button>
  );
}

const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'am' : 'pm'}`;

/** Which number the WhatsApp copies go to (last four digits only), with a way to change and try it. */
function MyWhatsApp({ ends, isSet }: { ends: string | null; isSet: boolean }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13.5px]">
        <span className="text-ink-2">{isSet ? <>Goes to {ends ? <>your number ending <strong className="text-ink tabular">{ends}</strong></> : 'your number'}</> : 'No number yet. Add yours to get these messages.'}</span>
        <span className="flex gap-2">
          {isSet && (
            <button type="button" className="btn btn-sm" disabled={pending} onClick={() => { setNote(null); start(async () => { const r = await sendWhatsAppTest().catch(() => ({ ok: false as const, error: 'Could not send. Check your connection.' })); setNote(r.ok ? 'Sent. Look at your WhatsApp.' : r.error); }); }}>
              {pending && !editing ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}
              Send a test
            </button>
          )}
          <button type="button" className="btn btn-sm" onClick={() => setEditing((e) => !e)} aria-expanded={editing}>
            {isSet ? 'Change' : 'Add number'}
          </button>
        </span>
      </div>
      {editing && (
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setNote(null);
            start(async () => {
              const r = await saveMyNumber(value).catch(() => ({ ok: false as const, error: 'Could not save. Check your connection.' }));
              if (r.ok) {
                setEditing(false);
                setValue('');
              }
              setNote(r.ok ? 'Saved.' : r.error);
            });
          }}
        >
          <input className="field min-w-0 flex-1" type="tel" inputMode="tel" autoComplete="tel" placeholder="+91 98765 43210" aria-label="Your WhatsApp number" value={value} onChange={(e) => setValue(e.target.value)} />
          <button type="submit" className="btn btn-primary" disabled={pending || !value.trim()}>
            Save
          </button>
        </form>
      )}
      {note && (
        <p role="status" className="mt-2 text-[13px] text-ink-2">
          {note}
        </p>
      )}
    </div>
  );
}

export function PhoneAlertsPanel({ publicKey, settings, myNumberEnds, myNumberSet, devices }: { publicKey: string; settings: PushSettings; myNumberEnds: string | null; myNumberSet: boolean; devices: { id: number; device: string; since: string; last: string; problem: boolean }[] }) {
  const [state, check] = useDevice();
  const [s, setS] = useState(settings);
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = (patch: Partial<PushSettings>) => {
    const before = s;
    setS({ ...s, ...patch });
    setNote(null);
    start(async () => {
      const r = await updatePushSettings(patch).catch(() => ({ ok: false as const, error: 'Could not save. Check your connection.' }));
      if (!r.ok) {
        setS(before);
        setNote(r.error);
      }
    });
  };
  return (
    <div className="space-y-4">
      <section className="card p-5">
        {state === 'checking' && <p className="text-[14px] text-ink-3">Checking this device…</p>}
        {state === 'on' && (
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <p className="flex flex-1 items-center gap-3 text-[15px] font-semibold text-ink">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-600 text-white">
                <Check size={18} strokeWidth={3} aria-hidden />
              </span>
              Alerts are on for this device
            </p>
            <div className="flex gap-2">
              <button type="button" className="btn" disabled={pending} onClick={() => start(async () => { const r = await sendTestAlert(); setNote(r.ok ? 'Test sent. It should appear in a few seconds.' : r.error); })}>
                Send a test
              </button>
              <button
                type="button"
                className="btn text-ink-2"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const sub = await currentSub();
                    if (sub) {
                      await removeDevice(sub.endpoint);
                      await sub.unsubscribe();
                    }
                    await check();
                  })
                }
              >
                Turn off
              </button>
            </div>
          </div>
        )}
        {state === 'off' && (
          <>
            <h2 className="text-[17px] font-semibold text-ink">Turn on alerts for this device</h2>
            <p className="mb-4 mt-1 text-[13.5px] text-ink-2">Your phone will ask if Outreach may send notifications. Tap Allow.</p>
            <EnableButton publicKey={publicKey} onDone={check} />
          </>
        )}
        {state === 'open-from-icon' && (
          <>
            <h2 className="text-[17px] font-semibold text-ink">Open the app from your Home Screen</h2>
            <p className="mt-1 text-[13.5px] leading-relaxed text-ink-2">
              iPhones only allow alerts for apps on the Home Screen. Tap the Outreach icon there, then come back to this page. No icon yet? In Safari tap <Share size={14} className="inline align-[-2px]" aria-label="Share" />, then Add to Home Screen.
            </p>
          </>
        )}
        {state === 'blocked' && (
          <>
            <h2 className="text-[17px] font-semibold text-ink">Alerts are blocked on this device</h2>
            <p className="mt-1 text-[13.5px] text-ink-2">Open the phone’s Settings, then Notifications, then Outreach, and turn on Allow Notifications. Then open this page again.</p>
          </>
        )}
        {state === 'unsupported' && <p className="text-[14px] text-ink-2">This browser cannot show alerts. On an iPhone you need iOS 16.4 or newer and the app on your Home Screen.</p>}
        {note && (
          <p role="status" className="mt-3 text-[13px] text-ink-2">
            {note}
          </p>
        )}
      </section>

      <section className="card divide-y divide-line px-5 py-2">
        <Toggle on={s.now} label="A lead lands in Now" help="Someone wrote, filled in a form or asked for a call. Also booked calls, and 15 minutes before one." onChange={(v) => save({ now: v })} />
        <Toggle on={s.repeat} label="Second buzz after 15 minutes" help="Once, only if you have not opened the lead" onChange={(v) => save({ repeat: v })} />
        <Toggle on={s.morning} label="Morning message at 8:30" help="Who needs you today, in one message" onChange={(v) => save({ morning: v })} />
        <Toggle on={s.whatsapp} label="Hot leads on WhatsApp too" help="The same leads as a message to your own WhatsApp" onChange={(v) => save({ whatsapp: v })} />
        {s.whatsapp && <MyWhatsApp ends={myNumberEnds} isSet={myNumberSet} />}
        <Toggle on={s.quiet} label="Quiet at night" help={`${hourLabel(s.quietStart)} to ${hourLabel(s.quietEnd)}. Night leads arrive together in the morning. A booked call still buzzes.`} onChange={(v) => save({ quiet: v })} />
        {s.quiet && (
          <div className="flex flex-wrap items-center gap-3 py-3 text-[13.5px] text-ink-2">
            {(['quietStart', 'quietEnd'] as const).map((k) => (
              <label key={k} className="flex items-center gap-2">
                {k === 'quietStart' ? 'From' : 'to'}
                <select id={k} className="field" value={s[k]} onChange={(e) => save({ [k]: Number(e.target.value) })}>
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      {hourLabel(h)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        )}
      </section>

      {devices.length > 0 && (
        <section className="card p-5">
          <h2 className="mb-2 text-[14.5px] font-semibold text-ink">Devices with alerts</h2>
          <ul className="divide-y divide-line">
            {devices.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 py-2.5 text-[13.5px]">
                <span>
                  <span className="font-semibold text-ink">{d.device}</span> <span className="text-ink-3">since {d.since}</span>
                  <span className={`block text-[12.5px] ${d.problem ? 'text-critical' : 'text-ink-3'}`}>{d.last}</span>
                </span>
                <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(async () => { await removeDevice(d.id); await check(); })}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="px-1 text-[12.5px] text-ink-3">
        Leads in Today and When free never buzz. They wait for you on <Link href="/" className="link">Today</Link>.
      </p>
    </div>
  );
}

/** Keeps the number on the app icon in step with Today whenever the app is open. */
export function IconBadge({ count }: { count: number }) {
  useEffect(() => {
    const n = navigator as Navigator & { setAppBadge?: (c: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    void (count > 0 ? n.setAppBadge?.(count) : n.clearAppBadge?.())?.catch(() => undefined);
  }, [count]);
  return null;
}

/** Tells the server you opened this lead, so it does not buzz a second time. */
export function MarkSeen({ leadId }: { leadId: number }) {
  useEffect(() => {
    void markSeen(leadId).catch(() => undefined);
  }, [leadId]);
  return null;
}
