'use client';

// Somebody new on WhatsApp: "It's a lead" / "Not a lead", on Today and in the chat; and the switch per number.
import { Check, X } from 'lucide-react';
import { useState, useTransition } from 'react';
import { itsALead, setNewPeopleOn, type NewPersonResult } from '@/app/actions/whatsapp';
import { useDismiss } from '@/components/crm/FocusActions';
import { useRemove } from '@/components/crm/Remove';

const FAILED = 'Could not save. Check your connection and try again.';

export function NewPersonButtons({ session, chatId, name, inChat = false }: { session: string; chatId: string; name: string; inChat?: boolean }) {
  const item = useDismiss();
  const { pending: removing, remove } = useRemove({ chatId }, name, inChat ? '/whatsapp/inbox?view=new_people' : undefined);
  const [saving, start] = useTransition();
  const pending = saving || removing;
  const [error, setError] = useState<string | null>(null);

  function run(fn: () => Promise<NewPersonResult>) {
    setError(null);
    item?.hide();
    start(async () => {
      const r = await fn().catch((): NewPersonResult => ({ ok: false, error: FAILED }));
      if (r.ok) return;
      if (item) item.restore(r.error);
      else setError(r.error);
    });
  }

  return (
    <div className="pointer-events-auto relative z-10 flex flex-wrap items-center gap-2" aria-busy={pending}>
      <button
        type="button"
        disabled={pending}
        onClick={() => run(() => itsALead(session, chatId))}
        aria-label={`${name}: it's a lead`}
        className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-gradient-to-br from-[#1fae5b] to-[#0f7a6c] px-4 text-[14px] font-semibold text-white shadow-sm transition-transform active:scale-95 disabled:opacity-60 sm:flex-none"
      >
        <Check size={16} strokeWidth={3} aria-hidden /> It&rsquo;s a lead
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={remove}
        aria-label={`${name}: not a lead`}
        className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-white px-4 text-[14px] font-semibold text-ink-2 ring-1 ring-line-strong transition-transform active:scale-95 disabled:opacity-60 sm:flex-none"
      >
        <X size={16} aria-hidden /> Not a lead
      </button>
      {error && (
        <span role="alert" className="w-full text-[12.5px] text-critical">
          {error}
        </span>
      )}
    </div>
  );
}

export function NewPeopleSwitch({ session, on: initial }: { session: string; on: boolean }) {
  const [on, setOn] = useState(initial);
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={pending}
      onClick={() => {
        const next = !on;
        setOn(next);
        start(async () => {
          const r = await setNewPeopleOn(session, next).catch(() => ({ ok: false }));
          if (!r.ok) setOn(!next);
        });
      }}
      className="mt-3 flex min-h-14 w-full items-center justify-between gap-4 border-t border-line pt-3 text-left"
    >
      <span>
        <span className="block text-[14px] font-semibold text-ink">Show new people</span>
        <span className="block text-[12.5px] leading-snug text-ink-3">{on ? 'Somebody new who writes to this number shows under New on WhatsApp.' : 'Only chats with your leads come in from this number.'}</span>
      </span>
      <span className={`relative h-[30px] w-[50px] shrink-0 rounded-full transition-colors ${on ? 'bg-emerald-600' : 'bg-slate-300'}`} aria-hidden>
        <span className={`absolute top-[3px] h-6 w-6 rounded-full bg-white shadow transition-[left] ${on ? 'left-[23px]' : 'left-[3px]'}`} />
      </span>
    </button>
  );
}
