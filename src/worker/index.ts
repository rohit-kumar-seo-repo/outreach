// Background sync worker: runs every integration on its own cadence. Jobs are guarded by
// Postgres advisory locks so a slow run is never overlapped by the next tick (or a second worker).
import { env } from '../lib/env';
import { pool, withAdvisoryLock } from '../lib/db';
import { recordIntegrationError } from '../lib/errors';
import { migrate } from '../lib/migrate';
import { syncRegistry } from '../lib/registry/sync';
import { evaluateAlerts } from '../lib/alerts';
import { deriveLeads } from '../lib/sync/derive';
import { syncMailboxes } from '../lib/sync/mail-sync';
import { scanN8nWorkflows, syncN8nExecutions, syncUntrackedWorkflowExecutions } from '../lib/sync/n8n-sync';
import { syncSheets } from '../lib/sync/sheets-sync';
import { syncWaha, wahaConfigured } from '../lib/sync/waha';
import { quickWhatsAppCheck } from '../lib/sync/waha-quick';
import { syncInstagram } from '../lib/instagram/sync';
import { syncInbound } from '../lib/inbound/sync';
import { runLeadAlerts } from '../lib/push/alerts';
import { refreshOwnWhatsApp } from '../lib/push/own-whatsapp';
import { loadServiceAddresses } from '../lib/service-addresses';

interface Job {
  name: string;
  everySec: number;
  run: () => Promise<void>;
}

const log = (...a: unknown[]) => console.log(new Date().toISOString(), '[worker]', ...a);

async function runJob(job: Job): Promise<void> {
  const started = Date.now();
  const res = await withAdvisoryLock(`job:${job.name}`, async () => {
    try {
      await job.run();
    } catch (err) {
      log(`${job.name} failed:`, (err as Error).message);
      await recordIntegrationError(`job:${job.name}`, `${job.name} job crashed: ${(err as Error).message}`).catch(() => undefined);
    }
  });
  if (res === 'locked') log(`${job.name} skipped (previous run still active)`);
  else log(`${job.name} finished in ${Math.round((Date.now() - started) / 1000)}s`);
}

async function main(): Promise<void> {
  if (env.previewMode) {
    log('PREVIEW_MODE=true: sync worker disabled (sample data only).');
    return;
  }
  await migrate(log);
  await syncRegistry();
  await loadServiceAddresses();
  const i = env.intervals;
  const jobs: Job[] = [
    { name: 'n8n-workflows', everySec: i.workflows, run: scanN8nWorkflows },
    { name: 'sheets', everySec: i.sheets, run: syncSheets },
    { name: 'n8n-executions', everySec: i.n8n, run: syncN8nExecutions },
    { name: 'n8n-workflow-health', everySec: i.workflowHealth, run: syncUntrackedWorkflowExecutions },
    { name: 'mailboxes', everySec: i.mail, run: syncMailboxes },
    { name: 'waha', everySec: i.waha, run: syncWaha },
    // Instagram comment + DM bot logs from n8n (via the Data Bridge), every 2 minutes
    { name: 'instagram', everySec: 120, run: syncInstagram },
    // Website forms, booked calls and radar: n8n pushes them instantly, this re-check catches anything missed
    { name: 'inbound', everySec: i.sheets, run: async () => log(`inbound: ${(await syncInbound()).join('; ')}`) },
    // Your own WhatsApp number for hot-lead messages, from the settings sheet (changes about never)
    { name: 'own-whatsapp', everySec: 6 * 3600, run: async () => log(`own-whatsapp: ${await refreshOwnWhatsApp()}`) },
    { name: 'derive', everySec: i.derive, run: deriveLeads },
    {
      name: 'alerts',
      everySec: i.alerts,
      run: async () => {
        const r = await evaluateAlerts();
        if (r.opened) log(`alerts: ${r.opened} new, ${r.open} open`);
      },
    },
  ];
  // Phone alerts run on their own clock, from before the first pass: a slow sync job or a restart must never
  // delay a buzz or a "call in 15 minutes".
  const alertTimer = setInterval(() => {
    runLeadAlerts()
      .then((r) => r.sent && log(`phone alerts: ${r.sent} sent`))
      .catch((err) => recordIntegrationError('job:phone-alerts', `Phone alerts failed: ${(err as Error).message}`).catch(() => undefined));
  }, 30_000);
  // WhatsApp replies: a light look every 30 seconds, so a reply is in the app (and buzzes) without waiting for the full sync.
  let looking = false;
  let looks = 0;
  const whatsappTimer = setInterval(() => {
    if (looking || !wahaConfigured()) return;
    looking = true;
    quickWhatsAppCheck()
      .then((r) => {
        if (r.saved || r.failed.length || looks % 120 === 0) log(`whatsapp check: ${r.accounts} accounts, ${r.listed} chats listed, ${r.chats} lead chats read, ${r.saved} new messages${r.failed.length ? `, failed ${r.failed.join('; ')}` : ''}`);
        looks++;
      })
      .catch((err) => log('whatsapp check failed:', (err as Error).message))
      .finally(() => {
        looking = false;
      });
  }, 30_000);
  // First pass in dependency order: leads (sheets) before send events so events link to leads.
  for (const job of jobs) await runJob(job);
  const next = new Map(jobs.map((j) => [j.name, Date.now() + j.everySec * 1000]));
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    log('shutting down');
    clearInterval(alertTimer);
    clearInterval(whatsappTimer);
    await pool().end().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  // Manual "sync now" requests from the dashboard are stored in app_state.
  for (;;) {
    const now = Date.now();
    await loadServiceAddresses().catch(() => undefined); // a change reaches the worker without a restart
    const requested = await pool()
      .query<{ value: { jobs: string[] } }>(`delete from app_state where key = 'sync_request' returning value`)
      .then((r) => r.rows[0]?.value.jobs ?? [])
      .catch(() => [] as string[]);
    for (const job of jobs) {
      if (stopping) return;
      if (now >= next.get(job.name)! || requested.includes(job.name) || requested.includes('all')) {
        await runJob(job);
        if (job.name !== 'derive' && job.name !== 'alerts') await runJob(jobs.find((j) => j.name === 'derive')!);
        next.set(job.name, Date.now() + job.everySec * 1000);
      }
    }
    await new Promise((r) => setTimeout(r, 15_000));
  }
}

main().catch((err) => {
  console.error('[worker] fatal', err);
  process.exit(1);
});
