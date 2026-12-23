import { one, q, tx } from '../db';
import { recordIntegrationError, redact, resolveIntegrationErrors } from '../errors';
import { registry } from '../registry';
import { getExecution, listExecutions, listWorkflows, n8nConfigured } from './n8n-client';
import { HttpError } from './http';
import { extractFromExecution, senderNodesIn, type N8nExecution, type RunData } from './n8n-extract';
import { recordSendAttempt } from './record';
import { finishRun, markSource, startRun } from './runs';
import { keepNewPerson, leadByHiddenId, leadByPhone } from '../whatsapp/new-people';
import { phoneFromJid, recordWaMessage } from './wa-store';

const FINAL = new Set(['success', 'error', 'crashed', 'canceled']);
// Stop paging back once this many already-final executions are seen in a row.
const KNOWN_STREAK_STOP = 5;
const MAX_PAGES = 60;

async function executionIsKnownFinal(id: string): Promise<boolean> {
  // Failed runs stored before error messages were captured are fetched once more to record why they failed.
  const row = await one<{ final: boolean }>(
    `select final and not (status in ('error', 'crashed') and error_message is null) as final from n8n_executions where execution_id = $1`,
    [id],
  );
  return !!row?.final;
}

/** The error n8n reports for a failed run: the workflow-level error, else the first failing node's. */
export function executionError(exec: N8nExecution): string | null {
  const top = exec.data?.resultData?.error?.message;
  if (top) return redact(String(top)).slice(0, 500);
  for (const [node, runs] of Object.entries(exec.data?.resultData?.runData ?? {})) {
    for (const run of runs ?? []) {
      const msg = (run as { error?: { message?: string } }).error?.message;
      if (msg) return redact(`${node}: ${msg}`).slice(0, 500);
    }
  }
  return null;
}

async function saveExecution(exec: N8nExecution, extracted: number, parseError: string | null): Promise<void> {
  const final = FINAL.has(String(exec.status)) || (exec.finished === true && !exec.status);
  // '' marks a failed run whose error n8n did not report, so it is not fetched again.
  const error = exec.status === 'error' || exec.status === 'crashed' ? (executionError(exec) ?? '') : null;
  await q(
    `insert into n8n_executions (execution_id, workflow_id, status, mode, started_at, stopped_at, processed_at, attempts_extracted, parse_error, final, error_message)
     values ($1,$2,$3,$4,$5,$6,now(),$7,$8,$9,$10)
     on conflict (execution_id) do update set status = excluded.status, stopped_at = excluded.stopped_at,
       processed_at = now(), attempts_extracted = excluded.attempts_extracted, parse_error = excluded.parse_error, final = excluded.final,
       error_message = excluded.error_message`,
    [String(exec.id), exec.workflowId, exec.status ?? null, exec.mode ?? null, exec.startedAt ?? null, exec.stoppedAt ?? null, extracted, parseError, final, error],
  );
}

async function processSendExecution(exec: N8nExecution): Promise<number> {
  const wf = registry().workflows.find((w) => w.id === exec.workflowId);
  if (!wf) return 0;
  const { attempts, warnings } = extractFromExecution(exec, wf);
  await tx(async (c) => {
    for (const a of attempts) await recordSendAttempt(a, c);
  });
  for (const w of warnings.slice(0, 5)) {
    await recordIntegrationError(`n8n:wf:${wf.id}`, `${wf.name}: ${w}`, { executionId: exec.id }, 'warning');
  }
  return attempts.length;
}

/** WAHA inbound webhook executions → WhatsApp messages (history kept even if WAHA API is not connected). */
async function processWahaInbound(exec: N8nExecution, nodeName: string): Promise<number> {
  const runData: RunData = exec.data?.resultData?.runData ?? {};
  let n = 0;
  for (const run of runData[nodeName] ?? []) {
    for (const item of run.data?.main?.[0] ?? []) {
      const j = (item.json ?? {}) as Record<string, unknown>;
      const raw = (j.raw ?? {}) as Record<string, unknown>;
      const payload = (raw.payload ?? {}) as Record<string, unknown>;
      const event = String(j.event ?? raw.event ?? '');
      if (!/^message(\.any)?$/.test(event)) continue;
      const fromMe = j.fromMe === true || payload.fromMe === true;
      const chatId = String(fromMe ? (payload.to ?? '') : (j.from ?? payload.from ?? ''));
      const id = String(payload.id ?? '');
      if (!chatId || !id || chatId.endsWith('@g.us') || chatId === 'status@broadcast') continue;
      const ts = Number(j.timestamp ?? payload.timestamp);
      // WhatsApp may address the chat by a privacy ID (…@lid); the engine sends the real number alongside.
      const data = (payload._data ?? {}) as Record<string, unknown>;
      const key = (data.key ?? {}) as Record<string, unknown>;
      const info = (data.Info ?? {}) as Record<string, unknown>;
      const phone =
        phoneFromJid(chatId) ??
        [key.remoteJidAlt, key.senderPn, info.SenderAlt, info.RecipientAlt, info.ChatAlt, payload.fromAlt, payload.toAlt].map(phoneFromJid).find((x) => x) ??
        null;
      const body = typeof j.body === 'string' ? j.body : typeof payload.body === 'string' ? payload.body : null;
      const known = (phone ? await leadByPhone(phone) : null) ?? (chatId.endsWith('@lid') ? await leadByHiddenId(chatId) : null);
      const session = String(j.session ?? raw.session ?? 'unknown');
      if (!known && !(await keepNewPerson({ session, chatId: phone ? `${phone}@c.us` : chatId, hiddenId: chatId.endsWith('@lid') ? chatId : null, fromMe, body, hasMedia: payload.hasMedia === true, message: data.message ?? data.Message }))) continue;
      const contactName = fromMe ? null : [data.verifiedBizName, data.pushName, info.PushName, info.VerifiedName].find((x) => typeof x === 'string' && x.trim());
      await recordWaMessage({
        phone,
        contactName: typeof contactName === 'string' ? contactName : null,
        session,
        messageId: id,
        chatId,
        fromMe,
        body,
        hasMedia: payload.hasMedia === true,
        ack: typeof payload.ack === 'number' ? payload.ack : null,
        sentAt: Number.isFinite(ts) ? new Date(ts * 1000) : new Date(exec.startedAt ?? Date.now()),
        source: 'n8n_webhook',
        leadId: known,
        newPerson: !known,
      });
      n++;
    }
  }
  return n;
}

// Workflows whose whole kept history was walked since this process started (see newExecutions).
const walkedFully = new Set<string>();
// Runs n8n could not hand over, with the number of tries. After three they are skipped, so one oversized
// run can neither block its workflow nor strain n8n again and again.
const openTries = new Map<string, number>();
const MAX_OPEN_TRIES = 3;
// A long backlog is worked off over several rounds, so mail, new leads and the rest never wait behind it.
const OPEN_BUDGET_MS = 90_000;
// Breathing room for n8n between two runs, so live webhooks are answered quickly during a backlog.
const OPEN_PAUSE_MS = 300;

/**
 * Runs not stored yet, oldest first. `everything` ignores the "already seen" stop and walks all runs n8n
 * still keeps: done once per start for sender workflows, so a round that broke off halfway leaves no gap.
 */
async function newExecutions(workflowId: string, everything: boolean): Promise<{ seen: number; fresh: N8nExecution[] }> {
  const fresh: N8nExecution[] = [];
  let cursor: string | undefined;
  let seen = 0;
  let knownStreak = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await listExecutions(workflowId, cursor);
    for (const exec of res.data) {
      seen++;
      if (await executionIsKnownFinal(String(exec.id))) {
        knownStreak++;
        if (!everything && knownStreak >= KNOWN_STREAK_STOP) return { seen, fresh: fresh.reverse() };
        continue;
      }
      knownStreak = 0;
      fresh.push(exec);
    }
    if (!res.nextCursor) break;
    cursor = res.nextCursor;
  }
  return { seen, fresh: fresh.reverse() };
}

/** Sender and inbound workflows: opens every new run, one at a time, and reads the messages out of it. */
async function syncWorkflowExecutions(
  workflowId: string,
  handler: (e: N8nExecution) => Promise<number>,
  deadline: number,
): Promise<{ seen: number; written: number }> {
  const { seen, fresh } = await newExecutions(workflowId, !walkedFully.has(workflowId));
  let written = 0;
  for (const [i, summary] of fresh.entries()) {
    if (i > 0) {
      if (Date.now() > deadline) return { seen, written }; // the next round goes on from here
      await new Promise((r) => setTimeout(r, OPEN_PAUSE_MS));
    }
    const id = String(summary.id);
    let exec: N8nExecution;
    try {
      exec = { ...summary, ...(await getExecution(id)) };
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) continue; // n8n cleaned it up in the meantime
      const tries = (openTries.get(id) ?? 0) + 1;
      openTries.set(id, tries);
      if (tries < MAX_OPEN_TRIES) throw err; // leave n8n alone for now, the next round starts again from this run
      openTries.delete(id);
      await saveExecution(summary, 0, `n8n could not hand over this run: ${redact((err as Error).message)}`.slice(0, 500));
      await recordIntegrationError(`n8n:wf:${workflowId}`, `Skipped execution ${id}: n8n could not hand it over in ${MAX_OPEN_TRIES} tries`, { executionId: id }, 'warning');
      continue;
    }
    try {
      const n = await handler(exec);
      written += n;
      await saveExecution(exec, n, null);
    } catch (err) {
      const msg = (err as Error).message;
      await saveExecution({ ...exec, status: 'parse_error_retry' }, 0, msg);
      await recordIntegrationError(`n8n:wf:${workflowId}`, `Could not process execution ${id}: ${msg}`, { executionId: id });
    }
  }
  walkedFully.add(workflowId);
  return { seen, written };
}

/** Health only: stores whether each run worked. Only the newest failed run is opened, to learn why it failed. */
async function syncWorkflowHealth(workflowId: string): Promise<{ seen: number }> {
  const { seen, fresh } = await newExecutions(workflowId, false);
  const newestFailed = fresh.filter((e) => e.status === 'error' || e.status === 'crashed').at(-1);
  for (const summary of fresh) {
    let exec = summary;
    if (summary === newestFailed) {
      exec = await getExecution(String(summary.id)).then(
        (full) => ({ ...summary, ...full }),
        () => summary, // too big or gone: the failure itself still counts
      );
    }
    await saveExecution(exec, 0, null);
  }
  return { seen };
}

export async function syncN8nExecutions(): Promise<void> {
  const runId = await startRun('n8n_executions', 'n8n:executions');
  if (!n8nConfigured()) {
    await finishRun(runId, 'skipped', {}, 'N8N_BASE_URL / N8N_API_KEY not configured');
    await markSource('n8n:executions', false, 'Not connected: set N8N_BASE_URL and N8N_API_KEY on the server.');
    return;
  }
  const reg = registry();
  const deadline = Date.now() + OPEN_BUDGET_MS;
  let seen = 0;
  let written = 0;
  const failures: string[] = [];
  for (const wf of reg.workflows) {
    try {
      const r = await syncWorkflowExecutions(wf.id, processSendExecution, deadline);
      seen += r.seen;
      written += r.written;
      await resolveIntegrationErrors(`n8n:wf:${wf.id}:fetch`);
    } catch (err) {
      failures.push(`${wf.name}: ${(err as Error).message}`);
      await recordIntegrationError(`n8n:wf:${wf.id}:fetch`, `Fetching executions for "${wf.name}" failed: ${(err as Error).message}`);
    }
  }
  for (const inbound of reg.inboundWorkflows) {
    try {
      const r = await syncWorkflowExecutions(inbound.id, (e) => processWahaInbound(e, inbound.node), deadline);
      seen += r.seen;
      written += r.written;
      await resolveIntegrationErrors(`n8n:wf:${inbound.id}:fetch`);
    } catch (err) {
      failures.push(`${inbound.name}: ${(err as Error).message}`);
      await recordIntegrationError(`n8n:wf:${inbound.id}:fetch`, `Fetching executions for "${inbound.name}" failed: ${(err as Error).message}`);
    }
  }
  const status = failures.length === 0 ? 'success' : failures.length < reg.workflows.length ? 'partial' : 'error';
  await finishRun(runId, status, { seen, written }, failures.join(' | ') || null);
  await markSource('n8n:executions', status !== 'error', failures.join(' | ') || null);
}

/**
 * Health only, for every active n8n workflow the registry does not track (new or unrelated
 * automations): records execution status and n8n's own error text, same as a tracked sender, but
 * never extracts send attempts — we don't know these workflows' node shapes, so nothing here can
 * write to leads or campaigns. This is what lets "n8n workflow failing" alerts (alerts.ts) and the
 * Integrations page cover every workflow, not just the ones in config/registry.json.
 */
export async function syncUntrackedWorkflowExecutions(): Promise<void> {
  const runId = await startRun('n8n_workflow_health', 'n8n:workflow_health');
  if (!n8nConfigured()) {
    await finishRun(runId, 'skipped', {}, 'N8N_BASE_URL / N8N_API_KEY not configured');
    return;
  }
  const reg = registry();
  const tracked = [...reg.workflows.map((w) => w.id), ...reg.inboundWorkflows.map((w) => w.id)];
  const rows = await q<{ id: string }>(`select id from n8n_workflows where active and not (id = any($1::text[]))`, [tracked]);
  let seen = 0;
  const failures: string[] = [];
  for (const wf of rows) {
    try {
      seen += (await syncWorkflowHealth(wf.id)).seen;
      await resolveIntegrationErrors(`n8n:wf:${wf.id}:fetch`);
    } catch (err) {
      failures.push(wf.id);
      await recordIntegrationError(`n8n:wf:${wf.id}:fetch`, `Fetching execution history for workflow ${wf.id} failed: ${(err as Error).message}`, {}, 'warning');
    }
  }
  const status = failures.length === 0 ? 'success' : failures.length < rows.length ? 'partial' : rows.length ? 'error' : 'success';
  await finishRun(runId, status, { seen }, failures.length ? `${failures.length} of ${rows.length} untracked workflow(s) failed to fetch` : null);
}

/** Refresh workflow active flags, detect sender workflows that the registry does not track. */
export async function scanN8nWorkflows(): Promise<void> {
  const runId = await startRun('n8n_workflows', 'n8n:workflows');
  if (!n8nConfigured()) {
    await finishRun(runId, 'skipped', {}, 'N8N_BASE_URL / N8N_API_KEY not configured');
    await markSource('n8n:workflows', false, 'Not connected: set N8N_BASE_URL and N8N_API_KEY on the server.');
    return;
  }
  try {
    const reg = registry();
    const tracked = new Set([...reg.workflows.map((w) => w.id), ...reg.inboundWorkflows.map((w) => w.id)]);
    const ignored = new Set(reg.ignoredWorkflows.ids);
    const all = await listWorkflows();
    for (const wf of all) {
      const senders = senderNodesIn(wf.nodes ?? []);
      await q(
        `insert into n8n_workflows (id, name, active, tracked, looks_like_sender, sender_nodes, updated_at, last_checked_at)
         values ($1,$2,$3,$4,$5,$6,$7,now())
         on conflict (id) do update set name = excluded.name, active = excluded.active, tracked = excluded.tracked,
           looks_like_sender = excluded.looks_like_sender, sender_nodes = excluded.sender_nodes,
           updated_at = excluded.updated_at, last_checked_at = now()`,
        [wf.id, wf.name, wf.active && !wf.isArchived, tracked.has(wf.id), senders.length > 0 && !ignored.has(wf.id), senders, wf.updatedAt ?? null],
      );
    }
    // Campaign status follows its workflows: active if any is active in n8n.
    for (const camp of reg.campaigns) {
      if (camp.workflowIds.length === 0) continue;
      await q(
        `update campaigns set status = case when exists (select 1 from n8n_workflows where id = any($2) and active) then 'active' else 'paused' end,
           updated_at = now() where slug = $1`,
        [camp.slug, camp.workflowIds],
      );
    }
    await finishRun(runId, 'success', { seen: all.length });
    await markSource('n8n:workflows', true, null, { rowCount: all.length });
    await resolveIntegrationErrors('n8n:workflows');
  } catch (err) {
    await finishRun(runId, 'error', {}, (err as Error).message);
    await markSource('n8n:workflows', false, (err as Error).message);
    await recordIntegrationError('n8n:workflows', `Workflow scan failed: ${(err as Error).message}`);
  }
}
