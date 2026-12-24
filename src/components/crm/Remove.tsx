'use client';

// One tap takes somebody who is not a lead out of the app for good; a bar at the bottom offers Undo for a few seconds.
import { AnimatePresence, motion } from 'motion/react';
import { Check, ListChecks, Loader2, Undo2, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from 'react';
import { bringBack, removeWho, type RemoveResult, type Who } from '@/app/actions/remove';
import { useDismiss } from './FocusActions';

const FAILED = 'Could not save. Check your connection and try again.';
const UNDO_MS = 8000;

type Removed = { label: string; saved: Promise<RemoveResult> };
const EVENT = 'crm:removed';
const CLOSE = 'crm:removed-close';

function start(who: Who, label: string): Promise<RemoveResult> {
  const saved = removeWho(who).catch((): RemoveResult => ({ ok: false, error: FAILED }));
  window.dispatchEvent(new CustomEvent<Removed>(EVENT, { detail: { label, saved } }));
  return saved;
}

/** Removes one person: folds their card away at once, or leaves the page they were on (`after`). */
export function useRemove(who: Who, name: string, after?: 'back' | string) {
  const item = useDismiss();
  const router = useRouter();
  const [pending, run] = useTransition();
  return {
    pending,
    remove: () => {
      item?.hide();
      run(async () => {
        const r = await start(who, `${name} removed`);
        if (!r.ok) item?.restore(r.error);
        else if (after === 'back') {
          if (window.history.length > 1) router.back();
          else router.replace('/leads');
        } else if (after) router.replace(after);
      });
    },
  };
}

const LOOK = {
  // The small cross in the corner of a card or a chat row; the tap area is larger than it looks.
  corner: "relative z-10 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-3 transition-colors after:absolute after:-inset-1.5 after:content-[''] hover:bg-red-50 hover:text-critical active:scale-90 active:bg-red-50 active:text-critical",
  button: 'btn whitespace-nowrap text-ink-2',
  small: 'btn btn-sm whitespace-nowrap text-ink-2',
  large: 'btn btn-lg justify-center whitespace-nowrap text-ink-2',
} as const;

export function RemoveButton({ who, name, after, look = 'corner', className = '' }: { who: Who; name: string; after?: 'back' | string; look?: keyof typeof LOOK; className?: string }) {
  const { pending, remove } = useRemove(who, name, after);
  return (
    <button
      type="button"
      disabled={pending}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        remove();
      }}
      aria-label={`Not a lead: remove ${name}`}
      title="Not a lead: remove for good"
      className={`pointer-events-auto ${LOOK[look]} ${className}`}
    >
      <X size={look === 'large' ? 18 : look === 'small' ? 14 : 16} aria-hidden />
      {look !== 'corner' && 'Not a lead'}
    </button>
  );
}

/** Lives in the page frame, so it stays while the list below it changes. */
export function UndoBar() {
  const [now, setNow] = useState<(Removed & { n: number }) | null>(null);
  const [state, setState] = useState<'open' | 'undoing' | 'back' | 'error'>('open');
  const [error, setError] = useState('');
  const n = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const closeIn = (ms: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNow(null), ms);
  };
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<Removed>).detail;
      const mine = ++n.current;
      setState('open');
      setNow({ ...d, n: mine });
      closeIn(UNDO_MS);
      void d.saved.then((r) => {
        if (r.ok || mine !== n.current) return;
        setError(r.error);
        setState('error');
        closeIn(UNDO_MS);
      });
    };
    const close = () => setNow(null);
    window.addEventListener(EVENT, on);
    window.addEventListener(CLOSE, close); // the selection bar takes its place
    return () => {
      window.removeEventListener(EVENT, on);
      window.removeEventListener(CLOSE, close);
      clearTimeout(timer.current);
    };
  }, []);

  async function undo() {
    if (!now) return;
    clearTimeout(timer.current);
    setState('undoing');
    const r = await now.saved;
    const b = r.ok ? await bringBack(r.undo).catch(() => ({ ok: false as const, error: FAILED })) : r;
    if (!b.ok) setError(b.error);
    setState(b.ok ? 'back' : 'error');
    closeIn(b.ok ? 1800 : UNDO_MS);
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+100px)] z-50 flex justify-center px-4 lg:bottom-6 lg:left-[240px]" role="status" aria-live="polite">
      <AnimatePresence>
        {now && (
          <motion.div
            key={now.n}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.2 }}
            className="pointer-events-auto flex w-full max-w-[420px] items-center gap-3 rounded-2xl bg-[#12142b] py-2 pl-4 pr-2 text-white shadow-2xl ring-1 ring-white/10"
          >
            <span className="min-w-0 flex-1 py-1">
              <span className="block truncate text-[14px] font-semibold">{state === 'error' ? 'That did not work' : state === 'back' ? 'Back on your list' : now.label}</span>
              {state !== 'back' && <span className="block text-[12px] leading-snug text-white/70">{state === 'error' ? error : 'Stays out, also after a refresh.'}</span>}
            </span>
            {(state === 'open' || state === 'undoing') && (
              <button type="button" disabled={state === 'undoing'} onClick={undo} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl bg-white/12 px-4 text-[14px] font-semibold transition-colors hover:bg-white/20 active:bg-white/25">
                {state === 'undoing' ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Undo2 size={16} aria-hidden />} Undo
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function BringBackButton({ who, name }: { who: Who; name: string }) {
  const item = useDismiss();
  const [pending, run] = useTransition();
  const [error, setError] = useState('');
  return (
    <span className="flex shrink-0 flex-col items-end gap-1">
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          item?.hide();
          run(async () => {
            const r = await bringBack(who).catch(() => ({ ok: false as const, error: FAILED }));
            if (r.ok) return;
            if (item) item.restore(r.error);
            else setError(r.error);
          });
        }}
        className="btn shrink-0 whitespace-nowrap"
        aria-label={`Bring back ${name}`}
      >
        <Undo2 size={15} className="max-sm:hidden" aria-hidden /> Bring back
      </button>
      {error && (
        <span role="alert" className="text-[12px] text-critical">
          {error}
        </span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// Several at once: "Select" on the Leads page, tap the cards, "Remove"

const SelectCtx = createContext<{ on: boolean; picked: ReadonlySet<number>; toggle: (id: number) => void; setOn: (on: boolean) => void } | null>(null);

export function SelectLeads({ ids, children }: { ids: number[]; children: ReactNode }) {
  const [on, setOnState] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [pending, run] = useTransition();
  const setOn = (v: boolean) => {
    setOnState(v);
    setPicked(new Set());
  };
  const here = ids.filter((id) => picked.has(id));
  const all = here.length === ids.length && ids.length > 0;
  const ctx = useMemo(
    () => ({
      on,
      picked,
      setOn,
      toggle: (id: number) =>
        setPicked((p) => {
          const next = new Set(p);
          if (!next.delete(id)) next.add(id);
          return next;
        }),
    }),
    [on, picked],
  );
  return (
    <SelectCtx.Provider value={ctx}>
      {children}
      {on && (
        <div className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+100px)] z-40 flex justify-center px-4 lg:bottom-6 lg:left-[240px]">
          <div className="flex w-full max-w-[460px] items-center gap-2 rounded-2xl bg-white p-2 pl-4 shadow-2xl ring-1 ring-line-strong" role="toolbar" aria-label="Selected leads">
            <span className="min-w-0 flex-1 text-[14px] font-semibold leading-tight text-ink" aria-live="polite">
              {here.length === 0 ? 'Tap the ones to remove' : `${here.length} selected`}
              <button type="button" onClick={() => setPicked(all ? new Set() : new Set(ids))} className="link block py-1 text-[12.5px] font-medium">
                {all ? 'None' : `All ${ids.length} on this page`}
              </button>
            </span>
            <button type="button" onClick={() => setOn(false)} className="btn min-h-11">
              Cancel
            </button>
            <button
              type="button"
              disabled={here.length === 0 || pending}
              onClick={() =>
                run(async () => {
                  const r = await start({ leadIds: here }, here.length === 1 ? '1 lead removed' : `${here.length} leads removed`);
                  if (r.ok) setOn(false);
                })
              }
              className="btn min-h-11 border-red-200 bg-red-50 text-critical hover:bg-red-100 disabled:opacity-50"
            >
              {pending ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <X size={16} aria-hidden />} Remove
            </button>
          </div>
        </div>
      )}
    </SelectCtx.Provider>
  );
}

export function SelectToggle() {
  const ctx = useContext(SelectCtx);
  if (!ctx) return null;
  return (
    <button type="button" aria-pressed={ctx.on} onClick={() => { if (!ctx.on) window.dispatchEvent(new Event(CLOSE)); ctx.setOn(!ctx.on); }} className="btn whitespace-nowrap">
      <ListChecks size={16} aria-hidden /> {ctx.on ? 'Stop' : 'Select'}
    </button>
  );
}

/** Covers a card while selecting: a tap anywhere picks it instead of opening it. */
export function SelectCover({ id, name }: { id: number; name: string }) {
  const ctx = useContext(SelectCtx);
  if (!ctx?.on) return null;
  const on = ctx.picked.has(id);
  return (
    <button type="button" role="checkbox" aria-checked={on} aria-label={name} onClick={() => ctx.toggle(id)} className={`absolute inset-0 z-20 cursor-pointer rounded-[inherit] transition-colors ${on ? 'bg-red-500/8 ring-2 ring-inset ring-red-400' : 'bg-white/30'}`}>
      <span className={`absolute right-3 top-3 flex h-7 w-7 items-center justify-center rounded-full ring-2 ${on ? 'bg-critical text-white ring-critical' : 'bg-white ring-line-strong'}`}>{on && <Check size={16} strokeWidth={3} aria-hidden />}</span>
    </button>
  );
}
