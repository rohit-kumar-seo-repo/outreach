import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ArrowLeft, ArrowRight, Settings2, Sparkles } from 'lucide-react';
import { pauseCampaign, resumeCampaign, saveCampaignSettings } from '@/app/actions/whatsapp';
import { LeadList } from '@/components/crm/LeadList';
import { PhoneTabs } from '@/components/PhoneTabs';
import { AnimatedBar } from '@/components/motion';
import { Card, EmptyState, fmt, Fold, Notice, Pill, RateCell } from '@/components/ui';
import { CampaignSwitch, DailyLimit, MessageEditor } from '@/components/whatsapp/CampaignControls';
import { presentAll } from '@/lib/crm/present';
import { listPipeline } from '@/lib/crm/queries';
import { q } from '@/lib/db';
import { campaignBySlug } from '@/lib/metrics/campaigns';
import { campaignFunnel, waSessions } from '@/lib/metrics/whatsapp';
import { campaignState, controlsFor, type CampaignControls } from '@/lib/whatsapp/campaign-rules';
import { liveSettings } from '@/lib/whatsapp/live-settings';
import { listTemplates, templateCoverage } from '@/lib/whatsapp/templates';
import { formatDateTime, relativeTime } from '@/lib/time';
import { onMeans } from '../words';

const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const SHOWN = 20;

/** The switch, the messages and how many a day, as the sending workflows have them right now. */
async function LiveControls({ c }: { c: CampaignControls }) {
  const [live, sessions] = await Promise.all([liveSettings(), waSessions()]);
  if (!live)
    return (
      <Notice tone="warn" title="The live settings are not available right now">
        The app could not read them from n8n. The campaign keeps running as it is. Try again in a minute.
      </Notice>
    );
  const v = live.values;
  const state = campaignState(c, v);
  const connected = Object.fromEntries(sessions.map((s) => [s.name, s.status === 'WORKING']));
  return (
    <div className="space-y-4">
      {!live.fresh && <Notice tone="warn">Could not check n8n just now. This is how it was {relativeTime(live.at)}.</Notice>}
      <Card title="Sending">
        <CampaignSwitch slug={c.slug} name={c.name} pauseKey={c.pauseKey} on={state.on} onMeans={onMeans(c, state)} />
        <div className="mt-3 border-t border-line pt-2">
          {c.sendersKey && !state.senders ? (
            <p className="py-2 text-[13px] text-ink-2">The numbers are set up in a way this app does not know, so change them in the sheet.</p>
          ) : (
            <DailyLimit slug={c.slug} limitKey={c.limit?.key} limit={state.perDay ?? 0} max={c.limit?.max} sendersKey={c.sendersKey} senders={state.senders ?? undefined} connected={connected} />
          )}
          {c.sendersKey && <p className="mt-1 text-[12.5px] text-ink-3">New businesses a day from each of your numbers.</p>}
        </div>
      </Card>
      <Card title="Messages" subtitle="This is what goes out now. A change is used from the next message on.">
        <div className="divide-y divide-line">
          {c.messages.map((m) => (
            <MessageEditor key={m.id} slug={c.slug} title={m.title} when={m.when} keys={m.keys} values={m.keys.map((k) => v[k] ?? '')} />
          ))}
        </div>
      </Card>
    </div>
  );
}

function ControlsLoading() {
  return (
    <div className="space-y-4" role="status" aria-label="Reading the live settings">
      <div className="skel h-40 rounded-2xl" />
      <div className="skel h-72 rounded-2xl" />
    </div>
  );
}

export default async function WaCampaignDetailPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ show?: string }> }) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const c = await campaignBySlug(slug);
  if (!c || c.channel !== 'whatsapp') notFound();
  const workflowIds = (c.config.workflowIds as string[] | undefined) ?? [];
  const controls = controlsFor(slug);
  const [leads, funnel, templates, workflows, lastExec, source, session, coverage] = await Promise.all([
    listPipeline({ view: 'open', campaign: slug, limit: SHOWN }),
    campaignFunnel(c.id),
    listTemplates(),
    q<{ id: string; name: string | null; active: boolean | null }>('select id, name, active from n8n_workflows where id = any($1)', [workflowIds]),
    q<{ workflow_id: string; status: string; started_at: Date }>(
      `select distinct on (workflow_id) workflow_id, status, started_at from n8n_executions where workflow_id = any($1) order by workflow_id, started_at desc`,
      [workflowIds],
    ),
    q<{ key: string; name: string; row_count: number | null; last_success_at: Date | null }>(
      `select distinct s.key, s.name, s.row_count, s.last_success_at from sources s join leads l on l.source_id = s.id where l.campaign_id = $1`,
      [c.id],
    ),
    q<{ status: string | null }>('select status from wa_sessions where name = $1', [String(c.config.waSession ?? '')]),
    c.templateId ? templateCoverage(c.id, c.templateId) : Promise.resolve(null),
  ]);
  const paused = !!c.controlPausedAt;
  const window = c.sendWindow ?? {};
  const template = templates.find((t) => t.id === c.templateId);

  const interested = (
    <section aria-labelledby="interested">
      <div className="mb-3 flex items-center gap-3">
        <span className="icon-grad attn-call">
          <Sparkles size={16} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="interested" className="flex items-center gap-2 text-[16.5px] font-semibold tracking-tight text-ink">
            Interested leads
            <span className="rounded-full bg-white px-2 py-0.5 text-[12px] font-semibold text-ink-2 ring-1 ring-line tabular">{leads.total}</span>
          </h2>
          <p className="text-[12.5px] text-ink-3">Said yes, asked something or want a call. Tap the status to change it.</p>
        </div>
        {leads.total > SHOWN && (
          <Link href={`/leads?campaign=${c.slug}`} className="flex min-h-10 shrink-0 items-center gap-1 text-[13px] font-medium text-brand hover:underline">
            All {leads.total} <ArrowRight size={14} aria-hidden />
          </Link>
        )}
      </div>
      {leads.rows.length > 0 ? (
        <LeadList leads={presentAll(leads.rows)} statusMenu narrow={!!controls} />
      ) : (
        <div className="card">
          <EmptyState title="Nobody yet">When someone answers with real interest, they show up here and on Today. A “no” or a plain “hi” stays out.</EmptyState>
        </div>
      )}
    </section>
  );
  const oldControls = !controls;

  return (
    <>
      <Link href="/whatsapp/campaigns" className="-ml-2 mb-1 inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-[13.5px] font-medium text-ink-2 hover:text-ink">
        <ArrowLeft size={17} aria-hidden /> Campaigns
      </Link>
      <h1 className="text-[22px] font-bold leading-tight tracking-tight text-ink">{controls?.name ?? c.name}</h1>
      <p className="mb-5 mt-1 max-w-3xl text-[13.5px] leading-snug text-ink-2">{controls?.how ?? 'Its messages are written per lead in its own sheet, so they are changed there.'}</p>

      {controls ? (
        <PhoneTabs
          label="Leads or messages"
          start={leads.total === 0 || sp.show === 'messages' ? 1 : 0}
          tabs={[
            { id: 'leads', label: 'Interested', count: leads.total, content: interested },
            {
              id: 'settings',
              label: 'Messages',
              content: (
                <Suspense fallback={<ControlsLoading />}>
                  <LiveControls c={controls} />
                </Suspense>
              ),
            },
          ]}
        />
      ) : (
        interested
      )}

      <Fold
        className="mt-6"
        title="Numbers and technical details"
        hint="Reply rate, where every lead went, workflow and sheet"
        icon={<Settings2 size={18} className="shrink-0 text-ink-3" aria-hidden />}
      >
        <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
          {oldControls && (paused ? <Pill tone="warn">Paused{c.controlPausedBy ? ` by ${c.controlPausedBy}` : ''}</Pill> : <Pill tone="good">Active</Pill>)}
          {oldControls && <span>Account: {String(c.config.waSession ?? '—')}</span>}
          {oldControls && session[0] && <Pill tone={session[0].status === 'WORKING' ? 'good' : 'critical'}>{session[0].status ?? 'unknown'}</Pill>}
          <Link href={`/campaigns/${c.slug}`} className="btn">
            Full results
          </Link>
          <Link href={`/leads?view=contacts&campaign=${c.slug}`} className="btn">
            Everyone contacted
          </Link>
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {oldControls && (
            <Card title="Controls" subtitle="A pause stops the next queued sends at the workflow's final send step (see docs/WHATSAPP.md).">
              <div className="space-y-3">
                {paused ? (
                  <>
                    {c.controlPauseReason && <p className="text-[13px] text-ink-2">Reason: {c.controlPauseReason}</p>}
                    <form action={resumeCampaign}>
                      <input type="hidden" name="slug" value={c.slug} />
                      <button type="submit" className="btn btn-primary w-full">
                        Resume sending
                      </button>
                    </form>
                  </>
                ) : (
                  <form action={pauseCampaign} className="space-y-2">
                    <input type="hidden" name="slug" value={c.slug} />
                    <input name="reason" placeholder="Reason (optional, shown to you later)" className="field w-full" maxLength={200} />
                    <button type="submit" className="btn w-full">
                      Pause sending
                    </button>
                  </form>
                )}
                <p className="text-[11.5px] text-ink-3">
                  {workflows.length === 0
                    ? 'No n8n workflow is linked to this campaign yet, so pausing here has no effect on sending.'
                    : workflows.every((w) => w.active === false)
                      ? 'The n8n workflow is also switched off, so nothing would send even without this.'
                      : 'Enforced by a gate check the n8n workflow makes before every send.'}
                </p>
              </div>
            </Card>
          )}

          <Card title="Workflow & source" subtitle="Real n8n execution history and the linked spreadsheet.">
            <dl className="space-y-1.5 text-[13px]">
              {workflows.length === 0 && <p className="text-ink-2">No linked n8n workflow.</p>}
              {workflows.map((w) => {
                const exec = lastExec.find((e) => e.workflow_id === w.id);
                return (
                  <div key={w.id} className="flex items-center justify-between gap-2">
                    <dt className="truncate">{w.name ?? w.id}</dt>
                    <dd className="flex items-center gap-1.5">
                      <Pill tone={w.active ? 'good' : 'default'}>{w.active ? 'On' : 'Off'}</Pill>
                      {exec && (
                        <span className="text-ink-3" title={formatDateTime(exec.started_at)}>
                          {relativeTime(exec.started_at)}
                        </span>
                      )}
                    </dd>
                  </div>
                );
              })}
              {source.map((s) => (
                <div key={s.key} className="flex items-center justify-between gap-2 border-t border-line pt-1.5">
                  <dt className="truncate">{s.name}</dt>
                  <dd className="text-ink-3 tabular">{fmt(s.row_count)} rows</dd>
                </div>
              ))}
            </dl>
          </Card>

          <Card title="Progress" subtitle="Unique leads contacted ÷ reply.">
            <dl className="space-y-1.5 text-[13px]">
              <div className="flex justify-between">
                <dt>Contacted</dt>
                <dd className="tabular font-medium">{fmt(c.contacted)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Reply rate</dt>
                <dd>
                  <RateCell num={c.repliedLeads} den={c.contacted} />
                </dd>
              </div>
              <div className="flex justify-between">
                <dt>Positive rate</dt>
                <dd>
                  <RateCell num={c.positiveLeads} den={c.contacted} />
                </dd>
              </div>
              <div className="flex justify-between border-t border-line pt-1.5">
                <dt>Meetings · Won</dt>
                <dd className="tabular">
                  {fmt(c.meetingLeads)} · {fmt(c.wonLeads)}
                </dd>
              </div>
            </dl>
          </Card>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card title="Where every loaded lead went" subtitle={`${fmt(funnel.loaded)} loaded, reconciled to the category below — every lead is counted exactly once.`} pad={false}>
            <table className="table-compact w-full">
              <tbody>
                {funnel.buckets.map((b) => (
                  <tr key={b.bucket}>
                    <td>
                      <Link href={`/leads?campaign=${c.slug}`} className="link">
                        {b.label}
                      </Link>
                    </td>
                    <td className="w-40">
                      <AnimatedBar pct={funnel.loaded ? Math.max(2, (b.count / funnel.loaded) * 100) : 0} />
                    </td>
                    <td className="text-right tabular">{fmt(b.count)}</td>
                  </tr>
                ))}
                <tr className="border-t border-line font-medium">
                  <td>Loaded (total)</td>
                  <td />
                  <td className="text-right tabular">{fmt(funnel.loaded)}</td>
                </tr>
              </tbody>
            </table>
          </Card>

          {oldControls && (
            <Card title="Sending settings" subtitle="Daily cap and send window are enforced by the n8n gate check; a template here is what the setup wizard would use.">
              <form action={saveCampaignSettings} className="space-y-4 text-[13px]">
                <input type="hidden" name="slug" value={c.slug} />
                <label className="block">
                  <span className="mb-1 block font-medium text-ink-2">Your daily volume limit</span>
                  <input name="dailyCap" type="number" min={1} max={1000} defaultValue={c.dailyCap ?? ''} className="field w-32" placeholder="No limit" />
                  <span className="mt-1 block text-[11.5px] text-ink-3">This is a manual limit you set — not something WhatsApp itself enforces or reports.</span>
                </label>
                <label className="block">
                  <span className="mb-1 block font-medium text-ink-2">Message template</span>
                  <select name="templateId" defaultValue={c.templateId ?? ''} className="field w-full max-w-sm">
                    <option value="">No template linked (n8n uses its own drafted message)</option>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.kind})
                      </option>
                    ))}
                  </select>
                </label>
                <fieldset>
                  <legend className="mb-1 font-medium text-ink-2">Send days</legend>
                  <div className="flex flex-wrap gap-2">
                    {DAY_LABELS.map((d, i) => (
                      <label key={d} className="flex items-center gap-1">
                        <input type="checkbox" name="sendDay" value={i + 1} defaultChecked={window.days?.includes(i + 1) ?? false} /> {d}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div className="flex gap-3">
                  <label className="block">
                    <span className="mb-1 block font-medium text-ink-2">From</span>
                    <input type="time" name="startLocal" defaultValue={window.startLocal ?? ''} className="field" />
                  </label>
                  <label className="block">
                    <span className="mb-1 block font-medium text-ink-2">To</span>
                    <input type="time" name="endLocal" defaultValue={window.endLocal ?? ''} className="field" />
                  </label>
                </div>
                <button type="submit" className="btn btn-primary">
                  Save settings
                </button>
              </form>
            </Card>
          )}
        </div>

        {oldControls && template && (
          <div className="mt-4">
            <Notice>
              Linked template: <strong>{template.name}</strong> ({template.kind}). Manage it on the{' '}
              <Link href="/whatsapp/templates" className="link">
                Templates
              </Link>{' '}
              tab.
              {coverage && coverage.needsDraft > 0 && (
                <>
                  {' '}
                  It could fill in <strong>{coverage.fullyCoverable}</strong> of the {coverage.needsDraft} lead(s) still waiting on a drafted message right now
                  {coverage.partiallyCoverable > 0 ? ` (${coverage.partiallyCoverable} more are missing at least one field this template needs)` : ''}. This is a read-only check — nothing is written
                  back to the sheet yet; ask if you want that built.
                </>
              )}
            </Notice>
          </div>
        )}
      </Fold>
    </>
  );
}
