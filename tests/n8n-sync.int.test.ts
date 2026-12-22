// Regression test: scanN8nWorkflows() recorded an integration error on failure but never
// resolved it on a later success, so a transient n8n API outage stayed "open" on the
// Integrations page forever. Against a real Postgres (set TEST_DATABASE_URL; skipped otherwise).
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const TEST_DB = process.env.TEST_DATABASE_URL;
const d = TEST_DB ? describe : describe.skip;

d('n8n workflow scan self-heals its own integration error', () => {
  let db: typeof import('@/lib/db');

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.APP_TIMEZONE = 'Asia/Kolkata';
    process.env.N8N_BASE_URL = 'https://n8n.test';
    process.env.N8N_API_KEY = 'test-n8n-key';
    db = await import('@/lib/db');
    await db.q('drop schema public cascade');
    await db.q('create schema public');
    const { migrate } = await import('@/lib/migrate');
    await migrate(() => undefined);
    const { syncRegistry } = await import('@/lib/registry/sync');
    await syncRegistry();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await db?.pool().end();
  });

  it('clears the "n8n:workflows" error once the scan succeeds again', async () => {
    const { one } = db;
    const { scanN8nWorkflows } = await import('@/lib/sync/n8n-sync');

    vi.stubGlobal('fetch', async () => new Response('unauthorized', { status: 401 }));
    await scanN8nWorkflows();
    const failed = await one<{ resolved_at: Date | null }>(`select resolved_at from integration_errors where source_key = 'n8n:workflows'`);
    expect(failed?.resolved_at).toBeNull();

    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ data: [], nextCursor: null }), { status: 200, headers: { 'content-type': 'application/json' } }));
    await scanN8nWorkflows();
    const healed = await one<{ resolved_at: Date | null }>(`select resolved_at from integration_errors where source_key = 'n8n:workflows'`);
    expect(healed?.resolved_at).not.toBeNull();
  });

  it('opens sender runs one at a time, oldest first, picks up after a break, and skips a run n8n cannot hand over', async () => {
    const { q, one } = db;
    const { registry } = await import('@/lib/registry');
    const { syncN8nExecutions } = await import('@/lib/sync/n8n-sync');
    const wfId = registry().workflows[0]!.id;
    const run = (id: string) => ({ id, workflowId: wfId, status: 'success', mode: 'trigger', startedAt: '2026-12-20T10:00:00.000Z', stoppedAt: '2026-12-20T10:00:05.000Z', finished: true });
    // An earlier round stored the six newest runs, then broke off: 101 is a gap behind them.
    for (let id = 105; id <= 110; id++) {
      await q(`insert into n8n_executions (execution_id, workflow_id, status, started_at, final) values ($1, $2, 'success', now(), true)`, [String(id), wfId]);
    }
    const broken = new Set(['103']);
    const opened: string[] = [];
    let atOnce = 0;
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(String(input));
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
      if (url.pathname === '/api/v1/executions') {
        expect(url.searchParams.get('includeData')).toBe('false');
        const mine = url.searchParams.get('workflowId') === wfId;
        return json({ data: mine ? ['110', '109', '108', '107', '106', '105', '104', '103', '102', '101'].map(run) : [], nextCursor: null });
      }
      const id = url.pathname.split('/').at(-1)!;
      expect(++atOnce).toBe(1);
      await new Promise((r) => setTimeout(r, 5));
      atOnce--;
      opened.push(id);
      return broken.has(id) ? json({ message: 'too large' }, 502) : json({ ...run(id), data: { resultData: { runData: {} } } });
    });

    await syncN8nExecutions();
    expect(opened).toEqual(['101', '102', '103']); // 104 waits until n8n has had a rest
    await syncN8nExecutions();
    await syncN8nExecutions();
    expect(opened).toEqual(['101', '102', '103', '103', '103', '104']);
    const skipped = await one<{ final: boolean; parse_error: string }>(`select final, parse_error from n8n_executions where execution_id = '103'`);
    expect(skipped?.final).toBe(true);
    expect(skipped?.parse_error).toContain('could not hand over');

    await syncN8nExecutions();
    expect(opened).toHaveLength(6); // everything known now
  });

  it('works off a long backlog over several rounds instead of holding everything else up', async () => {
    const { one } = db;
    const { registry } = await import('@/lib/registry');
    const { syncN8nExecutions } = await import('@/lib/sync/n8n-sync');
    const wfId = registry().workflows[1]!.id;
    const run = (id: string) => ({ id, workflowId: wfId, status: 'success', mode: 'trigger', startedAt: '2026-12-20T10:00:00.000Z', stoppedAt: '2026-12-20T10:00:05.000Z', finished: true });
    let clock = Date.now();
    const now = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    const opened: string[] = [];
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(String(input));
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
      if (url.pathname === '/api/v1/executions') return json({ data: url.searchParams.get('workflowId') === wfId ? ['204', '203', '202', '201'].map(run) : [], nextCursor: null });
      const id = url.pathname.split('/').at(-1)!;
      opened.push(id);
      clock += 50_000; // each run takes n8n 50 seconds
      return json({ ...run(id), data: { resultData: { runData: {} } } });
    });
    try {
      await syncN8nExecutions();
      expect(opened).toEqual(['201', '202']);
      await syncN8nExecutions();
      expect(opened).toEqual(['201', '202', '203', '204']);
    } finally {
      now.mockRestore();
    }
    const stored = await one<{ n: number }>(`select count(*)::int as n from n8n_executions where workflow_id = $1 and final`, [wfId]);
    expect(stored?.n).toBe(4);
  });
});
