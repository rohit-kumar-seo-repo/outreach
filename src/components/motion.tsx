'use client';

import { motion, MotionConfig, useSpring, useTransform } from 'motion/react';
import { usePathname } from 'next/navigation';
import { type ReactNode, useEffect, useRef, useState } from 'react';

/** Wraps the whole app once: every animation below respects the OS "reduce motion" setting. */
export function MotionProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

const EASE = [0.16, 1, 0.3, 1] as const;

const TAB_ORDER = ['/', '/leads', '/call', '/inbox', '/whatsapp'];
const depth = (p: string) => p.split('/').filter(Boolean).length;
const tabOf = (p: string) => TAB_ORDER.findIndex((t) => (t === '/' ? p === '/' : p === t || p.startsWith(`${t}/`)));

/** Deeper pages and tabs to the right come in from the right, going back comes in from the left. */
export function direction(from: string, to: string): string {
  const [a, b] = [tabOf(from), tabOf(to)];
  if (a >= 0 && b >= 0 && a !== b) return b > a ? 'page-in page-next' : 'page-in page-back';
  if (depth(from) !== depth(to)) return depth(to) > depth(from) ? 'page-in page-next' : 'page-in page-back';
  return 'page-in';
}

/** A route's content slides in on navigation. The first page of a visit is simply there: no blank wait. */
export function PageTransition({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [at, setAt] = useState({ path, how: '' });
  if (at.path !== path) setAt({ path, how: direction(at.path, path) });
  return (
    <div key={at.path} className={at.how}>
      {children}
    </div>
  );
}

/** Fades a section in once, slightly delayed. Plain CSS, so it runs before and without the app's code. */
export function Reveal({
  children,
  delay = 0,
  className = '',
  role,
  as: Tag = 'div',
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
  role?: string;
  as?: 'div' | 'section';
}) {
  return (
    <Tag className={`rise ${className}`} role={role} style={delay ? { animationDelay: `${delay}s` } : undefined}>
      {children}
    </Tag>
  );
}

/** Wraps a list of items (e.g. KPI cards) so each one fades in slightly after the last. */
export function Stagger({ children, className }: { children: ReactNode[]; className?: string }) {
  return (
    <div className={className}>
      {children.map((child, i) => (
        <div key={i} className="rise" style={i ? { animationDelay: `${Math.min(i, 8) * 0.045}s` } : undefined}>
          {child}
        </div>
      ))}
    </div>
  );
}

/**
 * Counts up to `value` instead of popping in. Real numbers only — this never invents data, it only
 * animates the same figure the server computed. Jumps straight to the value under reduced motion.
 */
export function AnimatedNumber({ value, format }: { value: number; format?: (n: number) => string }) {
  const fmt = format ?? ((n: number) => new Intl.NumberFormat('en-IN').format(Math.round(n)));
  const spring = useSpring(0, { stiffness: 120, damping: 20, mass: 0.6 });
  const display = useTransform(spring, (v) => fmt(v));
  const first = useRef(true);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      spring.jump(value);
    } else if (first.current) {
      // Count up from zero the first time a card mounts, then just glide to new values on refresh.
      spring.jump(0);
      spring.set(value);
    } else {
      spring.set(value);
    }
    first.current = false;
  }, [value, spring]);
  return <motion.span className="tabular">{display}</motion.span>;
}

/** A horizontal bar that grows into place instead of appearing at full width. */
export function AnimatedBar({ pct, className = 'bg-brand', trackClassName = 'bg-slate-100' }: { pct: number; className?: string; trackClassName?: string }) {
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <div className={`h-1.5 overflow-hidden rounded-full ${trackClassName}`}>
      <motion.div
        className={`h-full rounded-full ${className}`}
        initial={{ width: 0 }}
        animate={{ width: `${clamped}%` }}
        transition={{ duration: 0.6, ease: EASE }}
      />
    </div>
  );
}

/** Subtle hover/press feedback for a clickable card — lifts a couple of px, settles back on release. */
export function Lift({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.div className={className} whileHover={{ y: -2 }} whileTap={{ y: 0, scale: 0.99 }} transition={{ duration: 0.15, ease: EASE }}>
      {children}
    </motion.div>
  );
}

/** Several proportional segments side by side in one track (e.g. accepted/failed/replies for a day), each growing in. */
export function AnimatedSegments({ segments, className = 'bg-slate-100' }: { segments: { pct: number; className: string; title?: string }[]; className?: string }) {
  return (
    <span className={`flex h-full flex-1 overflow-hidden rounded-sm ${className}`}>
      {segments.map((s, i) => (
        <motion.span
          key={i}
          className={`h-full ${s.className}`}
          title={s.title}
          initial={{ width: 0 }}
          animate={{ width: `${Math.max(0, Math.min(100, s.pct))}%` }}
          transition={{ duration: 0.5, ease: EASE, delay: i * 0.04 }}
        />
      ))}
    </span>
  );
}
