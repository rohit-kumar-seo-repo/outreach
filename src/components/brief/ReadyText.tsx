'use client';

// The text box behind every reply, with the ready reply already in it. The words are yours the moment you touch
// them: a better version from the AI only replaces a text you have not changed. Nothing is sent from here.
import { Loader2, RotateCcw, Sparkles, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, useTransition, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { anotherReply } from '@/app/actions/brief';
import type { Ready } from '@/lib/brief/ready';

export interface ReadyText {
  body: string;
  setBody: (v: string) => void;
  /** After a send: empty, and the ready reply is not offered again. */
  sent: () => void;
  bar: ReactNode;
}

/** `titled`: the card around it already says that this is a ready reply. */
export function useReadyText(ready: Ready | null, titled = false): ReadyText {
  const [body, setBody] = useState(ready?.text ?? '');
  const [used, setUsed] = useState(false);
  const [undo, setUndo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // What we put in the box last: while the box still says exactly this, it is safe to replace.
  const given = useRef(ready?.text ?? '');
  const seen = useRef<string[]>(ready ? [ready.text] : []);
  const latest = useRef(body);
  latest.current = body;

  const put = (text: string) => {
    given.current = text;
    if (!seen.current.includes(text)) seen.current.push(text);
    setBody(text);
  };

  // The page brought a new one: the AI has written its own, or they wrote again after you answered.
  const next = ready?.text ?? null;
  const fresh = ready?.mode === 'reply';
  useEffect(() => {
    if (next === null || seen.current.includes(next)) return;
    if (used ? !fresh || latest.current !== '' : latest.current !== given.current) return;
    given.current = next;
    seen.current.push(next);
    setUsed(false);
    setUndo(null);
    setBody(next);
  }, [next, used, fresh]);

  const show = !!ready && !used;
  const untouched = body !== '' && body === given.current;
  const bar = show ? (
    <div className="space-y-1">
      <div className="flex min-h-9 flex-wrap items-center gap-x-0.5 text-[12.5px]">
        <span className={`mr-auto flex items-center gap-1.5 py-1 font-medium ${body !== '' && !untouched ? 'text-ink-3' : 'text-indigo-700'}`}>
          {!titled && <Sparkles size={14} className="shrink-0" aria-hidden />}
          {body !== '' && !untouched ? 'Your version' : titled ? 'Check it, then send' : 'Ready reply'}
        </span>
        {undo !== null && undo !== body && !pending && (
          <button type="button" className="tool" onClick={() => { put(undo); setUndo(null); }}>
            <RotateCcw size={13} aria-hidden /> Undo
          </button>
        )}
        {body === '' && undo === null ? (
          <button type="button" className="tool" onClick={() => put(ready.text)}>
            Use it
          </button>
        ) : (
          <button
            type="button"
            className="tool"
            disabled={pending}
            onClick={() => {
              setError(null);
              start(async () => {
                const r = await anotherReply(ready.leadId, seen.current).catch(() => ({ ok: false as const, error: 'Could not write another. Check your connection.' }));
                if (!r.ok) return setError(r.error);
                if (latest.current.trim()) setUndo(latest.current);
                put(r.text);
              });
            }}
          >
            {pending ? <Loader2 size={13} className="animate-spin" aria-hidden /> : null}
            {pending ? 'Writing…' : 'Write another'}
          </button>
        )}
        {body !== '' && !pending && (
          <button type="button" className="tool" aria-label="Clear the text" title="Clear the text" onClick={() => { setUndo(body); setBody(''); }}>
            <X size={16} aria-hidden />
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-[12px] text-critical">
          {error}
        </p>
      )}
    </div>
  ) : null;

  return {
    body,
    setBody,
    sent: () => {
      given.current = '';
      setBody('');
      setUndo(null);
      setUsed(true);
    },
    bar,
  };
}

/** Grows with the text, so the whole reply can be read before it is sent. */
export function GrowingTextarea({ value, max = 320, className = '', ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string; max?: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    const h = el.scrollHeight + el.offsetHeight - el.clientHeight;
    el.style.height = `${Math.min(h, max)}px`;
    el.style.overflowY = h > max ? 'auto' : 'hidden';
  }, [value, max]);
  return <textarea ref={ref} value={value} className={`resize-none ${className}`} {...rest} />;
}
