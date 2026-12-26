import { BellOff, BellRing, ListTodo } from 'lucide-react';
import { PhoneAlertsPanel } from '@/components/PhoneAlerts';
import { q } from '@/lib/db';
import { ownWhatsApp } from '@/lib/push/own-whatsapp';
import { ALERT_PLAN } from '@/lib/push/words';
import { vapidKeys } from '@/lib/push/send';
import { pushSettings } from '@/lib/push/settings';
import { formatDate, relativeTime } from '@/lib/time';

export const metadata = { title: 'Phone alerts' };

const LOOK = {
  buzz: { Icon: BellRing, look: 'bg-emerald-600 text-white' },
  list: { Icon: ListTodo, look: 'bg-amber-100 text-amber-800' },
  never: { Icon: BellOff, look: 'bg-slate-100 text-slate-600' },
};

export default async function NotificationsPage() {
  const [keys, settings, own, devices] = await Promise.all([
    vapidKeys(),
    pushSettings(),
    ownWhatsApp(),
    q<{ id: number; device: string | null; created_at: Date; last_ok_at: Date | null; failures: number }>('select id, device, created_at, last_ok_at, failures from push_subscriptions order by id'),
  ]);
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-[24px] font-bold tracking-tight text-ink">Phone alerts</h1>
      <p className="mb-5 mt-1 text-[14px] text-ink-2">One buzz per lead, only when somebody needs you. Plus one message in the morning.</p>
      <PhoneAlertsPanel
        publicKey={keys.publicKey}
        settings={settings}
        myNumberEnds={own && !own.chatId.endsWith('@lid') ? own.chatId.replace(/@.*$/, '').slice(-4) : null}
        myNumberSet={!!own}
        devices={devices.map((d) => ({
          id: d.id,
          device: d.device ?? 'Device',
          since: formatDate(d.created_at),
          last: d.failures > 0 ? 'The last alert was not accepted' : d.last_ok_at ? `Last alert ${relativeTime(d.last_ok_at)}` : 'No alert sent yet',
          problem: d.failures > 0,
        }))}
      />
      <section className="card mt-4 p-5">
        <h2 className="text-[17px] font-semibold text-ink">What reaches you</h2>
        <div className="mt-1 divide-y divide-line">
          {ALERT_PLAN.map((g) => {
            const { Icon, look } = LOOK[g.id];
            return (
              <div key={g.id} className="flex gap-3 py-4 last:pb-0">
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${look}`}>
                  <Icon size={17} aria-hidden />
                </span>
                <div className="min-w-0">
                  <h3 className="text-[14.5px] font-semibold leading-9 text-ink">{g.title}</h3>
                  <ul className="space-y-1 text-[13.5px] leading-snug text-ink-2">
                    {g.items.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
