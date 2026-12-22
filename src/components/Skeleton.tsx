'use client';

// What shows the instant you tap, in the shape of the page that is coming, so nothing jumps when it arrives.
import { usePathname } from 'next/navigation';

const Bar = ({ className = '' }: { className?: string }) => <span className={`skel block rounded-lg ${className}`} />;

function Row({ tall = false }: { tall?: boolean }) {
  return (
    <div className="card flex items-start gap-3 p-4">
      <Bar className="h-10 w-10 shrink-0 !rounded-full" />
      <div className="min-w-0 flex-1 space-y-2.5 pt-0.5">
        <Bar className="h-3.5 w-2/5" />
        <Bar className="h-3 w-4/5" />
        {tall && <Bar className="mt-3 h-10 w-full !rounded-xl" />}
      </div>
    </div>
  );
}

const Rows = ({ n = 5, tall }: { n?: number; tall?: boolean }) => (
  <div className="space-y-3">
    {Array.from({ length: n }, (_, i) => (
      <Row key={i} tall={tall} />
    ))}
  </div>
);

const Pills = () => (
  <div className="flex gap-2 overflow-hidden">
    {[84, 104, 92, 110].map((w) => (
      <span key={w} className="skel h-[34px] shrink-0 rounded-full" style={{ width: w }} />
    ))}
  </div>
);

function Today() {
  return (
    <div className="space-y-5">
      <div className="hero -mx-1 h-[296px] px-5 pt-5 sm:mx-0 sm:h-[330px]">
        <span className="block h-3.5 w-28 rounded-full bg-white/15" />
        <span className="mt-6 block h-7 w-3/5 rounded-lg bg-white/15" />
        <div className="mt-10 grid grid-cols-3 gap-2">
          {[0, 1, 2].map((i) => (
            <span key={i} className="h-[72px] rounded-2xl bg-white/10" />
          ))}
        </div>
      </div>
      <Bar className="h-12 w-full !rounded-2xl" />
      <Rows n={3} tall />
    </div>
  );
}

function Call() {
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <Bar className="h-7 w-40" />
      <div className="card space-y-4 p-5">
        <Bar className="h-6 w-3/5" />
        <Bar className="h-3.5 w-2/5" />
        <Bar className="h-20 w-full !rounded-2xl" />
        <Bar className="h-3.5 w-4/5" />
        <Bar className="h-3.5 w-3/5" />
      </div>
      <Row />
    </div>
  );
}

function Lead() {
  return (
    <div className="space-y-4">
      <Bar className="h-4 w-20" />
      <div className="card space-y-4 p-5">
        <div className="flex items-center gap-3">
          <Bar className="h-12 w-12 !rounded-full" />
          <div className="flex-1 space-y-2.5">
            <Bar className="h-5 w-3/5" />
            <Bar className="h-3 w-2/5" />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {[0, 1, 2].map((i) => (
            <Bar key={i} className="h-12 !rounded-2xl" />
          ))}
        </div>
      </div>
      <Rows n={3} />
    </div>
  );
}

function MailList() {
  return (
    <div data-fullbleed className="min-h-[70vh] bg-canvas">
      <div className="space-y-3 bg-white p-4">
        <Bar className="h-7 w-32" />
        <Pills />
      </div>
      <div className="divide-y divide-line bg-white">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex gap-3 px-4 py-3.5">
            <Bar className="h-10 w-10 shrink-0 !rounded-full" />
            <div className="flex-1 space-y-2.5">
              <Bar className="h-3.5 w-2/5" />
              <Bar className="h-3 w-4/5" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function List({ title = true }: { title?: boolean }) {
  return (
    <div className="space-y-4">
      {title && <Bar className="h-7 w-36" />}
      <Pills />
      <Rows />
    </div>
  );
}

export function PageSkeleton() {
  const p = usePathname();
  const body =
    p === '/' ? <Today />
    : p === '/call' ? <Call />
    : p === '/inbox' ? <MailList />
    : /^\/leads\/./.test(p) ? <Lead />
    : <List title={!/^\/(whatsapp|campaigns|overview|sending|reports)/.test(p)} />;
  return (
    <div className="skel-in" role="status" aria-label="Loading">
      {body}
    </div>
  );
}
