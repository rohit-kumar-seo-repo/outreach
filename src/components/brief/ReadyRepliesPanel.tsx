'use client';

// Settings for ready replies: on or off, your name, and what the AI may say about you.
import { useState, useTransition } from 'react';
import { updateBriefSettings } from '@/app/actions/brief';
import { Toggle } from '@/components/PhoneAlerts';
import { GrowingTextarea } from './ReadyText';

export function ReadyRepliesPanel({ on, me, about, isOwn }: { on: boolean; me: string; about: string; /** You changed the text before. */ isOwn: boolean }) {
  const [s, setS] = useState({ on, me, about });
  const [saved, setSaved] = useState({ me, about });
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const save = (patch: Parameters<typeof updateBriefSettings>[0], done: string, undo: () => void = () => undefined) => {
    setNote(null);
    start(async () => {
      const r = await updateBriefSettings(patch).catch(() => ({ ok: false as const, error: 'Could not save. Check your connection.' }));
      if (r.ok) {
        if (typeof patch.about === 'string' || typeof patch.me === 'string') setSaved({ me: s.me, about: s.about });
        setNote({ ok: true, text: done });
      } else {
        undo();
        setNote({ ok: false, text: r.error });
      }
    });
  };
  const changed = s.me !== saved.me || s.about !== saved.about;
  return (
    <div className="space-y-4">
      <section className="card px-5 py-2">
        <Toggle
          on={s.on}
          label="Let the AI write them"
          help="Off: a simple ready reply is still there, written by the app itself"
          onChange={(v) => {
            setS({ ...s, on: v });
            save({ on: v }, v ? 'The AI is on.' : 'The AI is off. Nothing is sent to it any more.', () => setS((x) => ({ ...x, on: !v })));
          }}
        />
      </section>

      <form
        className="card space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          save({ ...(s.me !== saved.me ? { me: s.me } : {}), ...(s.about !== saved.about ? { about: s.about } : {}) }, 'Saved. Waiting replies are written again with this.');
        }}
      >
        <div>
          <label htmlFor="brief-about" className="block text-[15px] font-semibold text-ink">
            What it knows about you
          </label>
          <p className="mb-2 mt-0.5 text-[13px] text-ink-2">It only says things about you that are written here. Add your prices if you want them in replies.</p>
          <GrowingTextarea id="brief-about" value={s.about} onChange={(e) => setS({ ...s, about: e.target.value })} rows={8} max={560} maxLength={4000} className="field w-full py-2.5 leading-relaxed" placeholder="I am … I help … My prices …" />
        </div>
        <div>
          <label htmlFor="brief-me" className="block text-[15px] font-semibold text-ink">
            Your name in replies
          </label>
          <input id="brief-me" value={s.me} onChange={(e) => setS({ ...s, me: e.target.value })} maxLength={80} autoComplete="name" className="field mt-2 w-full" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className="btn btn-primary btn-lg" disabled={!changed || pending}>
            {pending ? 'Saving…' : 'Save'}
          </button>
          {isOwn && (
            <button type="button" className="btn btn-lg" disabled={pending} onClick={() => save({ about: null }, 'The first text is back. Reload the page to see it.')}>
              Back to the first text
            </button>
          )}
        </div>
      </form>
      {note && (
        <p role={note.ok ? 'status' : 'alert'} className={`px-1 text-[13.5px] ${note.ok ? 'text-ink-2' : 'text-critical'}`}>
          {note.text}
        </p>
      )}
    </div>
  );
}
