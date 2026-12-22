'use client';

import { Check, Copy } from 'lucide-react';
import { useState } from 'react';

export function CopyText({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  return (
    <button
      type="button"
      className="btn btn-lg justify-center"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setState('done');
        } catch {
          setState('failed');
        }
        setTimeout(() => setState('idle'), 2500);
      }}
    >
      {state === 'done' ? <Check size={17} className="text-emerald-600" aria-hidden /> : <Copy size={17} aria-hidden />}
      <span aria-live="polite">{state === 'done' ? 'Copied' : state === 'failed' ? 'Press and hold the text to copy' : label}</span>
    </button>
  );
}
