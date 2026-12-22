'use client';

// Makes the installed app respond like an app: a line at the top the moment a link is tapped, pull down to
// refresh, and fresh numbers when you come back to it. Nothing here changes data.
import { ArrowUpRight, Loader2 } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';

const PULL_AT = 64; // how far the arrow travels before letting go refreshes
const AWAY_MS = 30_000;

/** Call mode picks its lead on the server, so a refresh there could swap the person you are calling. */
const mayRefresh = (path: string) => path !== '/call' && !document.activeElement?.matches('input, textarea, select, [contenteditable]');

export function AppFeel() {
  const router = useRouter();
  const path = usePathname();
  const query = useSearchParams().toString();
  const [loading, setLoading] = useState(false);
  const [pull, setPull] = useState(0);
  const [refreshing, startRefresh] = useTransition();
  const pathRef = useRef(path);
  pathRef.current = path;

  // The tap line: starts with the tap, ends when the new page is there.
  useEffect(() => setLoading(false), [path, query]);
  useEffect(() => {
    let giveUp: ReturnType<typeof setTimeout>;
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a');
      if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || a.target === '_blank' || a.hasAttribute('download')) return;
      const to = new URL(a.href, location.href);
      if (to.origin !== location.origin || to.pathname.startsWith('/api/') || to.pathname + to.search === location.pathname + location.search) return;
      setLoading(true);
      clearTimeout(giveUp);
      giveUp = setTimeout(() => setLoading(false), 10_000);
    };
    document.addEventListener('click', onClick, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      clearTimeout(giveUp);
    };
  }, []);

  // Coming back to the app after a while: get fresh numbers without a blank screen.
  useEffect(() => {
    let left = 0;
    const onChange = () => {
      if (document.visibilityState === 'hidden') left = Date.now();
      else if (left && Date.now() - left > AWAY_MS && mayRefresh(pathRef.current)) startRefresh(() => router.refresh());
    };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, [router]);

  // Pull down to refresh (an installed app has no reload button).
  useEffect(() => {
    let y0: number | null = null;
    let x0 = 0;
    let d = 0;
    const inScroller = (el: Element | null) => {
      for (let n = el; n && n !== document.body; n = n.parentElement) if (n.scrollTop > 0 || n.matches('aside, dialog, textarea, [data-no-pull]')) return true;
      return false;
    };
    const start = (e: TouchEvent) => {
      y0 = e.touches.length === 1 && window.scrollY <= 0 && document.body.style.overflow !== 'hidden' && mayRefresh(pathRef.current) && !inScroller(e.target as Element) ? e.touches[0].clientY : null;
      x0 = e.touches[0].clientX;
      d = 0;
    };
    const move = (e: TouchEvent) => {
      if (y0 === null) return;
      const dy = e.touches[0].clientY - y0;
      // a sideways swipe or a normal scroll is not a pull
      if (dy < 0 || window.scrollY > 0 || (d === 0 && Math.abs(e.touches[0].clientX - x0) > dy)) {
        y0 = null;
        d = 0;
      } else d = Math.min(PULL_AT * 1.3, dy * 0.45);
      setPull(d > 6 ? d : 0);
    };
    const end = () => {
      if (y0 !== null && d >= PULL_AT) startRefresh(() => router.refresh());
      y0 = null;
      d = 0;
      setPull(0);
    };
    const passive = { passive: true } as const;
    window.addEventListener('touchstart', start, passive);
    window.addEventListener('touchmove', move, passive);
    window.addEventListener('touchend', end, passive);
    window.addEventListener('touchcancel', end, passive);
    return () => {
      window.removeEventListener('touchstart', start);
      window.removeEventListener('touchmove', move);
      window.removeEventListener('touchend', end);
      window.removeEventListener('touchcancel', end);
    };
  }, [router]);

  const shown = refreshing ? PULL_AT : pull;
  const ready = pull >= PULL_AT;
  return (
    <>
      {loading && <div className="tap-line" role="progressbar" aria-label="Loading" />}
      <div
        className={`pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+12px)] z-[45] flex justify-center lg:hidden ${pull ? '' : 'transition-[transform,opacity] duration-200'}`}
        style={{ transform: `translate3d(0, ${shown}px, 0)`, opacity: Math.min(1, shown / 36) }}
        role="status"
      >
        {shown > 0 && (
          <span className={`flex h-10 w-10 items-center justify-center rounded-full bg-[#0b1020] shadow-[var(--shadow-pop)] ring-1 ring-white/20 ${ready || refreshing ? 'text-[#ffc233]' : 'text-white'}`}>
            {refreshing ? <Loader2 size={19} className="animate-spin" aria-label="Refreshing" /> : <ArrowUpRight size={20} aria-hidden style={{ transform: `rotate(${135 - Math.min(1, pull / PULL_AT) * 180}deg)` }} />}
          </span>
        )}
      </div>
    </>
  );
}
