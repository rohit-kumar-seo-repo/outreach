'use client';

// Buttons of the suspension leads. Each one waits for the sheet: "Approved" only shows once the automation really has it.
import { Check, Hand, Loader2, RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { moveSuspensionLead, readSuspensionAgain, saveSuspensionMessage, switchSuspension, type SuspensionMove } from '@/app/actions/suspension';
import { MESSAGE_MAX, type PlannedMessage } from '@/lib/suspension/plan';

const OFFLINE = 'No connection. Nothing was changed.';

function useAct() {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (act: () => Promise<{ ok: true } | { ok: false; error: string }>, done?: () => void) =>
    start(async () => {
      setError(null);
      try {
        const r = await act();
        if (r.ok) done?.();
        else setError(r.error);
      } catch {
        setError(OFFLINE);
      }
    });
  return { pending, error, run };
}

function Problem({ error }: { error: string | null }) {
  return error ? (
    <p className="mt-2 text-[13px] font-medium text-critical" role="alert">
      {error}
    </p>
  ) : null;
}

/** The automation's on/off row. Turning on asks first, because it starts sending; turning off is immediate. */
export function SuspensionSwitch({ on }: { on: boolean }) {
  const [asking, setAsking] = useState(false);
  const { pending, error, run } = useAct();
  const set = (next: boolean) => {
    setAsking(false);
    run(() => switchSuspension(next));
  };
  return (
    <div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="Automatic messages to suspension leads"
        disabled={pending}
        onClick={() => (on ? set(false) : setAsking((a) => !a))}
        className="flex min-h-11 w-full items-center justify-between gap-4 text-left"
      >
        <span className="min-w-0">
          <span className={`flex items-center gap-2 text-[15px] font-semibold ${on ? 'text-good-text' : 'text-ink'}`}>
            <span className={`h-2 w-2 shrink-0 rounded-full ${on ? 'bg-emerald-500' : 'bg-slate-400'}`} aria-hidden />
            {pending ? 'Saving…' : on ? 'Automatic messages are on' : 'Automatic messages are off'}
          </span>
          <span className="block text-[13px] leading-snug text-ink-2">
            {on ? 'Up to 3 new businesses a day, 2 to 3 PM India time (10 to 11 PM for America). One reminder after 3 days.' : 'Nothing goes out by itself. You can still call and write.'}
          </span>
        </span>
        <span className={`relative h-[30px] w-[50px] shrink-0 rounded-full transition-colors ${on ? 'bg-emerald-600' : 'bg-slate-300'} ${pending ? 'opacity-60' : ''}`} aria-hidden>
          <span className={`absolute top-[3px] h-6 w-6 rounded-full bg-white shadow transition-[left] ${on ? 'left-[23px]' : 'left-[3px]'}`} />
        </span>
      </button>
      {asking && !on && (
        <div className="mt-2 rounded-2xl bg-slate-50 p-3.5 ring-1 ring-line">
          <p className="text-[13.5px] leading-snug text-ink">
            <strong className="font-semibold">Start sending to real businesses?</strong> Every lead you approved gets its messages on the planned days.
          </p>
          <div className="mt-3 flex gap-2">
            <button type="button" className="btn btn-primary flex-1 justify-center" onClick={() => set(true)}>
              Turn on
            </button>
            <button type="button" className="btn flex-1 justify-center" onClick={() => setAsking(false)}>
              Keep off
            </button>
          </div>
        </div>
      )}
      <Problem error={error} />
    </div>
  );
}

/** Approve / hold back / "I will handle this". Shows only what is possible right now. */
export function LeadMoves({ leadId, name, canApprove, canHold, canTake, back = false }: { leadId: number; name: string; canApprove: boolean; canHold: boolean; canTake: boolean; back?: boolean }) {
  const { pending, error, run } = useAct();
  const [pressed, setPressed] = useState<SuspensionMove | null>(null);
  if (!canApprove && !canHold && !canTake) return null;
  const go = (move: SuspensionMove) => {
    setPressed(move);
    run(() => moveSuspensionLead(leadId, move));
  };
  const icon = (move: SuspensionMove, normal: React.ReactNode) => (pending && pressed === move ? <Loader2 size={15} className="animate-spin" aria-hidden /> : normal);
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {canApprove && (
          <button type="button" className={`btn ${back ? '' : 'btn-primary'} whitespace-nowrap`} disabled={pending} onClick={() => go('approve')} aria-label={`${back ? 'Put back in the plan' : 'Approve'}: ${name}`}>
            {icon('approve', <Check size={16} aria-hidden />)} {back ? 'Put back in the plan' : 'Approve'}
          </button>
        )}
        {canHold && (
          <button type="button" className="btn whitespace-nowrap" disabled={pending} onClick={() => go('hold')} aria-label={`Hold back: ${name}`}>
            {icon('hold', <Hand size={15} aria-hidden />)} Hold back
          </button>
        )}
        {canTake && (
          <button type="button" className="btn whitespace-nowrap" disabled={pending} onClick={() => go('mine')} aria-label={`I will handle ${name}`}>
            {icon('mine', null)} I will handle this
          </button>
        )}
      </div>
      <Problem error={error} />
    </div>
  );
}

/** "Checked 3 min ago". Opening the page reads the sheet again when the copy is older than a minute. */
export function Checked({ at, text }: { at: string | null; text: string }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const asked = useRef(false);
  const again = () =>
    start(async () => {
      try {
        if (await readSuspensionAgain()) router.refresh();
      } catch {
        // Offline: the last copy stays on screen.
      }
    });
  useEffect(() => {
    if (asked.current || (at && Date.now() - Date.parse(at) < 60_000)) return;
    asked.current = true;
    again();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <button type="button" onClick={again} disabled={busy} className="-my-1.5 inline-flex min-h-9 items-center gap-1.5 text-[12.5px] text-ink-3" aria-label="Read the list again">
      <RefreshCw size={13} className={busy ? 'animate-spin' : ''} aria-hidden /> {busy ? 'Reading the list…' : text}
    </button>
  );
}

/** One planned message, with its text, and a way to change it while it has not gone out. */
export function PlanMessage({ leadId, message }: { leadId: number; message: PlannedMessage }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(message.text);
  const { pending, error, run } = useAct();
  const clean = text.trim();
  const tooLong = clean.length > MESSAGE_MAX;
  const column = message.column;
  return (
    <div className="pt-2">
      {message.subject && <p className="mb-1.5 text-[12.5px] text-ink-3 [overflow-wrap:anywhere]">Subject: {message.subject}</p>}
      {open && column ? (
        <>
          <label htmlFor={id} className="sr-only">
            {message.title}
          </label>
          <textarea id={id} value={text} onChange={(e) => setText(e.target.value)} rows={Math.min(12, Math.max(3, text.split('\n').length + Math.ceil(text.length / 48)))} className="field w-full !text-[16px] leading-snug" />
          <p className={`mt-1 text-right text-[12px] tabular ${tooLong ? 'font-semibold text-critical' : 'text-ink-3'}`}>
            {clean.length} / {MESSAGE_MAX}
          </p>
          <div className="mt-1 flex gap-2">
            <button
              type="button"
              className="btn btn-primary flex-1 justify-center"
              disabled={pending || clean.length < 5 || tooLong || clean === message.text.trim()}
              onClick={() => run(() => saveSuspensionMessage(leadId, column, clean), () => setOpen(false))}
            >
              {pending && <Loader2 size={15} className="animate-spin" aria-hidden />} Save
            </button>
            <button
              type="button"
              className="btn flex-1 justify-center"
              disabled={pending}
              onClick={() => {
                setText(message.text);
                setOpen(false);
              }}
            >
              Cancel
            </button>
          </div>
        </>
      ) : (
        <>
          <p className={`whitespace-pre-wrap break-words rounded-xl px-3 py-2 text-[13.5px] leading-snug [overflow-wrap:anywhere] ${message.id === 'email' ? 'bg-slate-50 text-ink ring-1 ring-line' : 'rounded-tr-sm bg-[#d9fdd3] text-[#111b21]'}`}>{message.text || 'Not written yet.'}</p>
          {column && (
            <button
              type="button"
              className="mt-1 inline-flex min-h-9 items-center text-[13px] font-medium text-brand"
              onClick={() => {
                setText(message.text);
                setOpen(true);
              }}
              aria-label={`Change: ${message.title}`}
            >
              Change this message
            </button>
          )}
        </>
      )}
      <Problem error={error} />
    </div>
  );
}
