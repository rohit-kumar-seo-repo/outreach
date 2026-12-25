// Background sync worker: runs every integration on its own cadence. Jobs are guarded by
// Postgres advisory locks so a slow run is never overlapped by the next tick (or a second worker).
import { env } from '../lib/env';
import { pool, withAdvisoryLock } from '../lib/db';
import { closeOldIntegrationErrors, recordIntegrationError, resolveIntegrationErrors } from '../lib/errors';
import { migrate } from '../lib/migrate';
import { syncRegistry } from '../lib/registry/sync';
import { evaluateAlerts } from '../lib/alerts';
import { deriveLeads } from '../lib/sync/derive';
import { syncMailboxes } from '../lib/sync/mail-sync';
import { scanN8nWorkflows, syncN8nExecutions, syncUntrackedWorkflowExecutions } from '../lib/sync/n8n-sync';
import { syncSheets } from '../lib/sync/sheets-sync';
import { syncWaha } from '../lib/sync/waha';
import { startWhatsAppLive } from '../lib/sync/waha-live';
import { syncInstagram } from '../lib/instagram/sync';
import { syncInbound } from '../lib/inbound/sync';
import { runLeadAlerts } from '../lib/push/alerts';
import { runBriefs } from '../lib/brief/write';
import { refreshOwnWhatsApp } from '../lib/push/own-whatsapp';
import { loadServiceAddresses } from '../lib/service-addresses';
import { tidyRemoved } from '../lib/crm/removed';
import { tidyNewPeople } from '../lib/whatsapp/new-people';
import { keepInStep } from '../lib/suspension/changes';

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
      await resolveIntegrationErrors(`job:${job.name}`);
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
    // WhatsApp chats you said are not leads, and new people nobody decided about: deleted when their time is up
    { name: 'whatsapp-tidy', everySec: 3600, run: async () => {
      await tidyRemoved();
      log(`whatsapp-tidy: ${await tidyNewPeople()} chats deleted`);
    } },
    { name: 'derive', everySec: i.derive, run: deriveLeads },
    {
      name: 'alerts',
      everySec: i.alerts,
      run: async () => {
        await closeOldIntegrationErrors();
        const r = await evaluateAlerts();
        if (r.opened) log(`alerts: ${r.opened} new, ${r.open} open`);
      },
    },
  ];
  // Phone alerts run on their own clock, from before the first pass: a slow sync job or a restart must never
  // delay a buzz or a "call in 15 minutes".
  let alertsBroken = true; // also closes one left open by an earlier start
  const alertTimer = setInterval(() => {
    runLeadAlerts()
      .then(async (r) => {
        if (r.sent) log(`phone alerts: ${r.sent} sent`);
        if (alertsBroken) await resolveIntegrationErrors('job:phone-alerts');
        alertsBroken = false;
      })
      .catch((err) => {
        alertsBroken = true;
        return recordIntegrationError('job:phone-alerts', `Phone alerts failed: ${(err as Error).message}`).catch(() => undefined);
      });
  }, 30_000);
  // Ready replies: a few leads at a time, on a separate clock because the AI takes seconds per lead.
  let writing = false;
  const briefTimer = setInterval(() => {
    if (writing) return;
    writing = true;
    runBriefs()
      .then((r) => {
        if (r.written || r.notes.length) log(`ready replies: ${[`${r.written} written`, ...r.notes].join('; ')}`);
      })
      .catch((err) => recordIntegrationError('reply-writer', `Ready replies failed: ${(err as Error).message}`, {}, 'warning').catch(() => undefined))
      .finally(() => {
        writing = false;
      });
  }, 40_000);
  // Suspension leads: tells the sheet about leads you took over, so no automatic message follows.
  let telling = false;
  const sheetTimer = setInterval(() => {
    if (telling) return;
    telling = true;
    keepInStep()
      .then((r) => r && log(`suspension leads: ${r}`))
      .catch((err) => recordIntegrationError('suspension:step', `Suspension leads: ${(err as Error).message}`).catch(() => undefined))
      .finally(() => {
        telling = false;
      });
  }, 30_000);
  // WhatsApp replies: a live stream from the WhatsApp server, so a reply is in the app (and buzzes) at once.
  const whatsapp = startWhatsAppLive(log);
  // First pass in dependency order: leads (sheets) before send events so events link to leads.
  for (const job of jobs) await runJob(job);
  const problems = await pool()
    .query<{ source_key: string }>(`select distinct source_key from integration_errors where resolved_at is null order by 1`)
    .then((r) => r.rows.map((x) => x.source_key))
    .catch(() => []);
  log(`first round done; open problems: ${problems.join(', ') || 'none'}`);
  const next = new Map(jobs.map((j) => [j.name, Date.now() + j.everySec * 1000]));
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    log('shutting down');
    clearInterval(alertTimer);
    clearInterval(briefTimer);
    clearInterval(sheetTimer);
    await Promise.race([whatsapp.stop(), new Promise((r) => setTimeout(r, 3_000))]).catch(() => undefined);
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
