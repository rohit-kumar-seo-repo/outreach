import { PhoneAlertsPanel } from '@/components/PhoneAlerts';
import { q } from '@/lib/db';
import { vapidKeys } from '@/lib/push/send';
import { pushSettings } from '@/lib/push/settings';
import { formatDate, relativeTime } from '@/lib/time';

export const metadata = { title: 'Phone alerts' };

export default async function NotificationsPage() {
  const [keys, settings, devices] = await Promise.all([
    vapidKeys(),
    pushSettings(),
    q<{ id: number; device: string | null; created_at: Date; last_ok_at: Date | null; failures: number }>('select id, device, created_at, last_ok_at, failures from push_subscriptions order by id'),
  ]);
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-[26px] font-bold tracking-tight text-ink">Phone alerts</h1>
      <p className="mb-5 mt-1 text-[14px] text-ink-2">Your phone buzzes only for leads you should answer right away.</p>
      <PhoneAlertsPanel
        publicKey={keys.publicKey}
        settings={settings}
        devices={devices.map((d) => ({
          id: d.id,
          device: d.device ?? 'Device',
          since: formatDate(d.created_at),
          last: d.failures > 0 ? 'The last alert was not accepted' : d.last_ok_at ? `Last alert ${relativeTime(d.last_ok_at)}` : 'No alert sent yet',
          problem: d.failures > 0,
        }))}
      />
    </div>
  );
}
