'use client';

// The controls of a live WhatsApp campaign. Every change goes to the sheet the sending workflows read, and
// "Saved" only shows once the sheet really holds the new value.
import { Check, Loader2, Minus, Plus, RotateCcw } from 'lucide-react';
import { useId, useRef, useState, useTransition } from 'react';
import { changeCampaign } from '@/app/actions/campaign';
import { checkText, fillSample, formatSenders, MAX_PER_NUMBER, PLACEHOLDERS, placeholdersFor, TEXT_RULES, type Sender, type SettingKey } from '@/lib/whatsapp/campaign-rules';

function useSave(slug: string) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = (changes: Record<string, string | number>, done?: () => void) =>
    start(async () => {
      setError(null);
      setSaved(false);
      try {
        const r = await changeCampaign(slug, changes);
        if (!r.ok) return setError(r.error);
        setSaved(true);
        done?.();
      } catch {
        setError('No connection. Nothing was changed on this screen; reload to see what is live.');
      }
    });
  return { pending, error, saved, setSaved, save };
}

function Status({ pending, error, saved, savedText = 'Saved. The next messages use it.' }: { pending: boolean; error: string | null; saved: boolean; savedText?: string }) {
  if (pending)
    return (
      <p className="flex items-center gap-1.5 text-[13px] text-ink-3" role="status">
        <Loader2 size={14} className="animate-spin" aria-hidden /> Saving…
      </p>
    );
  if (error)
    return (
      <p className="text-[13px] font-medium text-critical" role="alert">
        {error}
      </p>
    );
  if (saved)
    return (
      <p className="flex items-center gap-1.5 text-[13px] font-medium text-good-text" role="status">
        <Check size={15} aria-hidden /> {savedText}
      </p>
    );
  return null;
}

/** On/off. Turning on asks first, because it starts sending; turning off is immediate. */
export function CampaignSwitch({ slug, name, pauseKey, on, onMeans }: { slug: string; name: string; pauseKey: SettingKey; on: boolean; onMeans: string }) {
  const [asking, setAsking] = useState(false);
  const [now, setNow] = useState(on);
  const { pending, error, saved, save } = useSave(slug);
  const set = (next: boolean) => {
    setAsking(false);
    save({ [pauseKey]: next ? 'NO' : 'YES' }, () => setNow(next));
  };
  return (
    <div>
      <button
        type="button"
        role="switch"
        aria-checked={now}
        aria-label={`${name}: sending`}
        disabled={pending}
        onClick={() => (now ? set(false) : setAsking((a) => !a))}
        className="flex min-h-11 w-full items-center justify-between gap-4 text-left"
      >
        <span className="min-w-0">
          <span className={`flex items-center gap-2 text-[15px] font-semibold ${now ? 'text-good-text' : 'text-ink'}`}>
            <span className={`h-2 w-2 shrink-0 rounded-full ${now ? 'bg-emerald-500' : 'bg-slate-400'}`} aria-hidden />
            {now ? 'On' : 'Off'}
          </span>
          <span className="block text-[13px] leading-snug text-ink-2">{now ? onMeans : 'Nothing is being sent.'}</span>
        </span>
        <span className={`relative h-[30px] w-[50px] shrink-0 rounded-full transition-colors ${now ? 'bg-emerald-600' : 'bg-slate-300'} ${pending ? 'opacity-60' : ''}`} aria-hidden>
          <span className={`absolute top-[3px] h-6 w-6 rounded-full bg-white shadow transition-[left] ${now ? 'left-[23px]' : 'left-[3px]'}`} />
        </span>
      </button>
      {asking && !now && (
        <div className="mt-2 rounded-2xl bg-slate-50 p-3.5 ring-1 ring-line">
          <p className="text-[13.5px] leading-snug text-ink">
            <strong className="font-semibold">Start sending to real businesses?</strong> {onMeans}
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
      <Status pending={pending} error={error} saved={saved} savedText={now ? 'Turned on.' : 'Turned off. A message already going out may still arrive.'} />
    </div>
  );
}

/** A WhatsApp bubble with the message as a business would see it. */
export function Bubble({ text, className = '' }: { text: string; className?: string }) {
  return (
    <div className={`rounded-2xl bg-[#efe7dd] p-3 ${className}`}>
      <p className="ml-auto w-fit max-w-[94%] whitespace-pre-wrap break-words rounded-xl rounded-tr-sm bg-[#d9fdd3] px-3 py-2 text-[13.5px] leading-snug text-[#111b21] shadow-sm">{fillSample(text)}</p>
    </div>
  );
}

function OneText({ slug, keys, title, when, value }: { slug: string; keys: SettingKey[]; title: string; when: string; value: string }) {
  const id = useId();
  const [live, setLive] = useState(value);
  const [before, setBefore] = useState<string | null>(null);
  const [text, setText] = useState(value);
  const [open, setOpen] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const { pending, error, saved, setSaved, save } = useSave(slug);
  const tokens = placeholdersFor(keys);
  const max = Math.min(...keys.map((k) => TEXT_RULES[k]?.max ?? 1500));
  const changed = text.trim() !== live.trim();
  // The strictest version first, so the hint only names what works in all of them.
  const strictest = [...keys].sort((a, b) => (TEXT_RULES[a]?.allowed.length ?? 0) - (TEXT_RULES[b]?.allowed.length ?? 0));
  const problem = strictest.map((k) => checkText(k, text)).find(Boolean) ?? null;

  const write = (next: string, undoing = false) =>
    save(Object.fromEntries(keys.map((k) => [k, next])), () => {
      setBefore(undoing ? null : live);
      setLive(next);
      setText(next);
      setOpen(false);
    });
  const insert = (token: string) => {
    const el = area.current;
    const at = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? at;
    setText(text.slice(0, at) + token + text.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + token.length, at + token.length);
    });
  };

  return (
    <div className="py-4 first:pt-0 last:pb-0">
      <div className="mb-2 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold text-ink">{title}</h3>
          <p className="text-[12.5px] text-ink-3">{when}</p>
        </div>
        {!open && (
          <button
            type="button"
            className="btn shrink-0"
            onClick={() => {
              setOpen(true);
              setSaved(false);
            }}
          >
            Change
          </button>
        )}
      </div>
      {!open ? (
        <Bubble text={live} />
      ) : (
        <div>
          <label htmlFor={id} className="sr-only">
            {title}
          </label>
          <textarea id={id} ref={area} value={text} onChange={(e) => setText(e.target.value)} rows={Math.min(14, Math.max(3, text.split('\n').length + Math.ceil(text.length / 60)))} className="field w-full !text-[16px] leading-snug" />
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {tokens.map((t) => (
              <button key={t} type="button" className="chip" onClick={() => insert(t)} title={`Adds ${t}`}>
                <Plus size={13} aria-hidden /> {PLACEHOLDERS[t].label}
              </button>
            ))}
            <span className={`ml-auto text-[12px] tabular ${text.length > max ? 'font-semibold text-critical' : 'text-ink-3'}`}>
              {text.length} / {max}
            </span>
          </div>
          {changed && problem && <p className="mt-2 text-[13px] font-medium text-critical">{problem}</p>}
          {changed && !problem && (
            <div className="mt-3">
              <p className="mb-1.5 text-[12.5px] font-medium text-ink-2">How it will look</p>
              <Bubble text={text} />
            </div>
          )}
          <div className="mt-3 flex gap-2">
            <button type="button" className="btn btn-primary flex-1 justify-center" disabled={pending || !changed || !!problem} onClick={() => write(text.trim())}>
              {pending ? <Loader2 size={16} className="animate-spin" aria-hidden /> : null} Save
            </button>
            <button
              type="button"
              className="btn flex-1 justify-center"
              disabled={pending}
              onClick={() => {
                setText(live);
                setOpen(false);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 empty:hidden">
        {(pending || error || saved) && <Status pending={pending} error={error} saved={saved} />}
        {!open && before !== null && !pending && (
          <button type="button" className="flex min-h-9 items-center gap-1.5 text-[13px] font-medium text-brand" onClick={() => write(before, true)}>
            <RotateCcw size={14} aria-hidden /> Bring the old one back
          </button>
        )}
      </div>
    </div>
  );
}

/** One live message. When the two versions of it are the same, it is edited as one. */
export function MessageEditor({ slug, title, when, keys, values }: { slug: string; title: string; when: string; keys: SettingKey[]; values: string[] }) {
  // Decided once, so saving one version never makes the other editor disappear mid-edit.
  const [mode] = useState<'one' | 'same' | 'two'>(keys.length === 1 || values[1].trim() === '' ? 'one' : values[0].trim() === values[1].trim() ? 'same' : 'two');
  // An empty second version is a choice made in the sheet (those businesses are skipped or get the first one): leave it.
  if (mode !== 'two') return <OneText slug={slug} keys={mode === 'one' ? [keys[0]] : keys} title={title} when={when} value={values[0]} />;
  return (
    <>
      <OneText slug={slug} keys={[keys[0]]} title={`${title}: big cities`} when={`${when}, in cities with a known number of Google searches`} value={values[0]} />
      <OneText slug={slug} keys={[keys[1]]} title={`${title}: everywhere else`} when={when} value={values[1]} />
    </>
  );
}

function Stepper({ label, sub, value, max, disabled, onChange }: { label: string; sub?: string; value: number; max: number; disabled: boolean; onChange: (n: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <span className="min-w-0">
        <span className="block text-[14.5px] font-medium text-ink">{label}</span>
        {sub && <span className="block text-[12.5px] text-ink-3">{sub}</span>}
      </span>
      <span className="flex items-center gap-1">
        <button type="button" className="icon-btn ring-1 ring-line" aria-label={`Fewer: ${label}`} disabled={disabled || value <= 0} onClick={() => onChange(value - 1)}>
          <Minus size={17} aria-hidden />
        </button>
        <output className="w-10 text-center text-[19px] font-bold text-ink tabular" aria-label={label}>
          {value}
        </output>
        <button type="button" className="icon-btn ring-1 ring-line" aria-label={`More: ${label}`} disabled={disabled || value >= max} onClick={() => onChange(value + 1)}>
          <Plus size={17} aria-hidden />
        </button>
      </span>
    </div>
  );
}

/** How many new businesses get a message each day: one number, or one per WhatsApp number. */
export function DailyLimit({ slug, limitKey, limit, max, sendersKey, senders, connected }: { slug: string; limitKey?: SettingKey; limit?: number; max?: number; sendersKey?: SettingKey; senders?: Sender[]; connected?: Record<string, boolean> }) {
  const [live, setLive] = useState({ limit: limit ?? 0, senders: senders ?? [] });
  const [draft, setDraft] = useState(live);
  const { pending, error, saved, setSaved, save } = useSave(slug);
  const changed = draft.limit !== live.limit || formatSenders(draft.senders) !== formatSenders(live.senders);
  const edit = (next: typeof draft) => {
    setSaved(false);
    setDraft(next);
  };
  return (
    <div>
      {sendersKey ? (
        <div className="divide-y divide-line">
          {draft.senders.map((s, i) => (
            <Stepper
              key={s.session}
              label={`Number ending ${s.label}`}
              sub={connected?.[s.session] === false ? 'Not connected, so it sends nothing' : s.limit === 0 ? 'Not used' : undefined}
              value={s.limit}
              max={MAX_PER_NUMBER}
              disabled={pending}
              onChange={(n) => edit({ ...draft, senders: draft.senders.map((x, j) => (j === i ? { ...x, limit: n } : x)) })}
            />
          ))}
        </div>
      ) : (
        <Stepper label="New businesses a day" sub={`Up to ${max}`} value={draft.limit} max={max ?? 15} disabled={pending} onChange={(n) => edit({ ...draft, limit: n })} />
      )}
      {changed && (
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            className="btn btn-primary flex-1 justify-center"
            disabled={pending}
            onClick={() => save(sendersKey ? { [sendersKey]: formatSenders(draft.senders) } : { [limitKey!]: draft.limit }, () => setLive(draft))}
          >
            Save
          </button>
          <button type="button" className="btn flex-1 justify-center" disabled={pending} onClick={() => setDraft(live)}>
            Cancel
          </button>
        </div>
      )}
      <div className="mt-2 empty:hidden">{(pending || error || saved) && <Status pending={pending} error={error} saved={saved} savedText="Saved. It counts from the next run." />}</div>
    </div>
  );
}
