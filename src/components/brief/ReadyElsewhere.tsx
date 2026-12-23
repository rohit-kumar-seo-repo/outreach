'use client';

// A ready reply for a lead with no conversation inside the app (website forms, Instagram): change it here, then open
// WhatsApp, your email app or Instagram with the text already in place. You press send there.
import { Check, Copy, ExternalLink, Mail, MessageCircle } from 'lucide-react';
import { useState } from 'react';
import type { Ready } from '@/lib/brief/ready';
import { GrowingTextarea, useReadyText } from './ReadyText';

export function ReadyElsewhere({ ready, wa, email, subject, instagram }: { ready: Ready; wa: string | null; email: string | null; subject: string; instagram: string | null }) {
  const text = useReadyText(ready, true);
  const [copied, setCopied] = useState<'no' | 'yes' | 'failed'>('no');
  const [opened, setOpened] = useState(false);
  const body = text.body.trim();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(body);
      setCopied('yes');
    } catch {
      setCopied('failed');
    }
    setTimeout(() => setCopied('no'), 3000);
  };
  const off = body ? '' : 'pointer-events-none opacity-50';
  return (
    <div className="space-y-2.5">
      {text.bar}
      <GrowingTextarea aria-label="Your reply" value={text.body} onChange={(e) => text.setBody(e.target.value)} rows={3} max={420} placeholder="Write your reply…" className="field w-full py-2.5 leading-relaxed" />
      <div className="grid grid-cols-2 gap-2">
        {wa && (
          <a href={`${wa}?text=${encodeURIComponent(body)}`} target="_blank" rel="noopener noreferrer" onClick={() => setOpened(true)} className={`btn btn-lg justify-center border-transparent bg-[#128c7e] text-white hover:bg-[#0f7a6e] ${off}`}>
            <MessageCircle size={18} aria-hidden /> WhatsApp
          </a>
        )}
        {email && (
          <a href={`mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replace(/\n/g, '\r\n'))}`} onClick={() => setOpened(true)} className={`btn btn-lg justify-center ${off}`}>
            <Mail size={18} aria-hidden /> Email
          </a>
        )}
        {instagram && (
          <a href={instagram} target="_blank" rel="noopener noreferrer" onClick={() => { void copy(); setOpened(true); }} className={`btn btn-primary btn-lg justify-center ${off}`}>
            <ExternalLink size={18} aria-hidden /> Copy and open Instagram
          </a>
        )}
        {!instagram && (
          <button type="button" disabled={!body} onClick={() => void copy()} className={`btn btn-lg justify-center ${wa && email ? 'col-span-2' : ''}`}>
            {copied === 'yes' ? <Check size={18} className="text-emerald-600" aria-hidden /> : <Copy size={18} aria-hidden />}
            {copied === 'yes' ? 'Copied' : 'Copy'}
          </button>
        )}
      </div>
      <p role="status" className="text-[12.5px] text-ink-3">
        {copied === 'failed' ? 'Could not copy. Press and hold the text to copy it.' : instagram && copied === 'yes' ? 'Copied. Paste it in the chat.' : opened ? 'Sent it? Tap Done at the top, so this lead leaves your list.' : 'It opens with your text in place. You press send there.'}
      </p>
    </div>
  );
}
