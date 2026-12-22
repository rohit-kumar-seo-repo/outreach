import { env } from '../env';
import { fetchJson } from './http';
import type { N8nExecution } from './n8n-extract';

export interface N8nWorkflowSummary {
  id: string;
  name: string;
  active: boolean;
  updatedAt?: string;
  isArchived?: boolean;
  nodes?: { name: string; type: string; disabled?: boolean; parameters?: Record<string, unknown> }[];
}

function headers(): Record<string, string> {
  return { 'X-N8N-API-KEY': env.n8nApiKey, accept: 'application/json' };
}

export function n8nConfigured(): boolean {
  return !!env.n8nBaseUrl && !!env.n8nApiKey;
}

/**
 * Run list only, newest first, without what each run handled. Never ask n8n for many runs with their data at
 * once: one run can hold a whole lead sheet, and 20 of those in one answer ran n8n out of memory (22 Dec 2026).
 */
export async function listExecutions(workflowId: string, cursor?: string, limit = 100): Promise<{ data: N8nExecution[]; nextCursor?: string | null }> {
  const url = new URL(`${env.n8nBaseUrl}/api/v1/executions`);
  url.searchParams.set('workflowId', workflowId);
  url.searchParams.set('includeData', 'false');
  url.searchParams.set('limit', String(limit));
  if (cursor) url.searchParams.set('cursor', cursor);
  return fetchJson(url.toString(), { headers: headers(), timeoutMs: 60_000 });
}

/** One run with everything it handled. Call these one after another, never in parallel. */
export async function getExecution(id: string): Promise<N8nExecution> {
  const url = new URL(`${env.n8nBaseUrl}/api/v1/executions/${encodeURIComponent(id)}`);
  url.searchParams.set('includeData', 'true');
  return fetchJson(url.toString(), { headers: headers(), timeoutMs: 60_000, retries: 0 });
}

export async function listWorkflows(): Promise<N8nWorkflowSummary[]> {
  const out: N8nWorkflowSummary[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const url = new URL(`${env.n8nBaseUrl}/api/v1/workflows`);
    url.searchParams.set('limit', '100');
    if (cursor) url.searchParams.set('cursor', cursor);
    const res = await fetchJson<{ data: N8nWorkflowSummary[]; nextCursor?: string | null }>(url.toString(), { headers: headers() });
    out.push(...res.data);
    if (!res.nextCursor) break;
    cursor = res.nextCursor;
  }
  return out;
}
