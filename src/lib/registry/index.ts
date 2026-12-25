import { z } from 'zod';
import registryJson from '../../../config/registry.json';

export const SHEET_STATES = [
  'new',
  'awaiting_approval',
  'ready',
  'queued',
  'sent',
  'failed',
  'replied',
  'completed',
  'bounced',
  'excluded',
  'unknown',
] as const;
export type SheetState = (typeof SHEET_STATES)[number];

const fieldRef = z.object({
  const: z.union([z.string(), z.number()]).optional(),
  field: z.string().optional(),
  /** Read `field` (dot-path allowed) from this named ancestor node's output instead of the send
   * node's immediate input. Needed when a gate/check node sits between the item that built the
   * payload and the actual send node, so the immediate input no longer carries those fields. */
  node: z.string().optional(),
  template: z.string().optional(),
  transform: z.enum(['minus_one', 'plus_one', 'fu_status', 'fu_suffix', 'followup_word']).optional(),
});

const sendNode = z.object({
  node: z.string(),
  provider: z.enum(['hostinger_api', 'smtp', 'waha']),
  detect: z.enum(['http_error_output', 'http_never_error', 'smtp', 'waha_key']),
  sender: fieldRef,
  recipient: fieldRef,
  leadKey: fieldRef.optional(),
  subject: fieldRef.optional(),
  name: fieldRef.optional(),
  step: fieldRef,
});

const workflow = z.object({
  id: z.string(),
  name: z.string(),
  campaign: z.object({ slug: z.string().optional(), source: z.string().optional(), fromSource: z.string().optional() }),
  sendNodes: z.array(sendNode),
});

const statusRule = z.object({ match: z.string(), state: z.enum(SHEET_STATES) });

const source = z.object({
  key: z.string(),
  kind: z.enum(['google_sheet', 'n8n_data_table']),
  name: z.string(),
  channel: z.enum(['email', 'whatsapp']),
  rowKey: z.array(z.string()).min(1),
  rowKeyNormalize: z.enum(['email', 'phone', 'none']).optional(),
  campaign: z.union([
    z.string(),
    z.object({
      rules: z.array(z.object({ column: z.string(), regex: z.string(), campaign: z.string() })),
      default: z.string(),
    }),
  ]),
  phoneRule: z.enum(['india10', 'uae', 'any']).optional(),
  /** Country dialing code for numbers the sheet stores without one (e.g. "91"), for call/WhatsApp links. */
  dialCode: z.string().regex(/^\d{1,4}$/).optional(),
  columns: z.object({
    name: z.array(z.string()).optional(),
    email: z.array(z.string()).optional(),
    phone: z.array(z.string()).optional(),
    website: z.array(z.string()).optional(),
    city: z.array(z.string()).optional(),
    country: z.array(z.string()).optional(),
    category: z.array(z.string()).optional(),
    status: z.string(),
    scheduledAt: z.string().optional(),
    scheduledDate: z.string().optional(),
    sender: z.string().optional(),
    touchNumber: z.string().optional(),
    maxTouches: z.string().optional(),
    lastSentAt: z.string().optional(),
    /** history "two_step": when the second message went out. */
    secondSentAt: z.string().optional(),
    lastSentDate: z.string().optional(),
    lastSentDateFallback: z.string().optional(),
    subject: z.string().optional(),
    notes: z.string().optional(),
    draft: z.string().optional(),
    stopFlag: z.string().optional(),
    stage: z.string().optional(),
    nextTouchDate: z.string().optional(),
    /** Free-text sales stage kept in the sheet (e.g. "Lead Stage"); seeds the pipeline stage. */
    pipelineStage: z.string().optional(),
    /** A booked meeting's time, written by the booking workflow; non-empty means stage "meeting". */
    meetingTime: z.string().optional(),
    /** Short summary of the lead's reply written by the reply-handling workflow. */
    replyNote: z.string().optional(),
  }),
  blankStatus: z.enum(SHEET_STATES),
  requireDraft: z.boolean().optional(),
  statusRules: z.array(statusRule),
  history: z.enum(['status_sent_iso', 'touch_sequence', 'status_sent_date', 'fu_status', 'stage_counter', 'wa_status', 'two_step', 'suspension']),
  // Follow-ups stored as separate rows: pattern captures (lead key, step) from `column`, e.g. "^(.*)-fu(\\d+)$".
  touchRows: z.object({ column: z.string(), pattern: z.string() }).optional(),
  omitColumns: z.array(z.string()).optional(),
  /** Rows that are not leads (parked by hand, test numbers): left out completely. */
  skipRows: z.array(z.object({ column: z.string(), regex: z.string() })).optional(),
  /** What every lead of this list is, shown where other lists show the kind of business. */
  fixedCategory: z.string().optional(),
  /** The city column also holds remarks: the city is the part before the first comma. */
  cityUntilComma: z.boolean().optional(),
  /** Longest cell kept as it is (default 500 characters); longer ones are cut. */
  rawMax: z.number().optional(),
  /** Sheet statuses that decide the pipeline stage (first match wins) until a person picks a stage in the app. */
  stageRules: z.array(z.object({ match: z.string(), stage: z.enum(['contacted', 'lost']) })).optional(),
});

const campaign = z.object({
  slug: z.string(),
  name: z.string(),
  channel: z.enum(['email', 'whatsapp', 'instagram', 'website', 'booking', 'radar']),
  brand: z.string(),
  description: z.string().optional(),
  workflowIds: z.array(z.string()).default([]),
  leadsFromSends: z.boolean().optional(),
  waSession: z.string().optional(),
  /** WhatsApp: the first message only asks who they are and n8n answers a yes with the pitch, so that first yes is not a lead yet. */
  askFirst: z.boolean().optional(),
  /** Few, valuable leads: whatever they answer (except "later") is one to answer right away. */
  hotReplies: z.boolean().optional(),
  /** WhatsApp: nothing is sent; the leads here wrote to one of your numbers first. */
  wroteFirst: z.boolean().optional(),
  followup: z.object({
    mode: z.enum(['none', 'source_schedule', 'days_after_last']),
    cadenceDays: z.array(z.number()).optional(),
    maxSteps: z.number().optional(),
    note: z.string().optional(),
  }),
});

const registrySchema = z.object({
  owner: z.object({ internalDomains: z.array(z.string()), internalAddresses: z.array(z.string()) }),
  mailboxes: z.array(z.object({ address: z.string(), via: z.enum(['hostinger_api', 'smtp']) })),
  /** Addresses that no longer exist: never listed as mailboxes; old sends from them keep the sender text only. */
  retiredMailboxes: z.array(z.string()).default([]),
  campaigns: z.array(campaign),
  sources: z.array(source),
  workflows: z.array(workflow),
  inboundWorkflows: z.array(z.object({ id: z.string(), name: z.string(), kind: z.literal('waha_inbound'), node: z.string() })),
  ignoredWorkflows: z.object({ ids: z.array(z.string()) }),
});

export type Registry = z.infer<typeof registrySchema>;
export type CampaignDef = z.infer<typeof campaign>;
export type SourceDef = z.infer<typeof source>;
export type WorkflowDef = z.infer<typeof workflow>;
export type SendNodeDef = z.infer<typeof sendNode>;
export type FieldRef = z.infer<typeof fieldRef>;

let cached: Registry | null = null;

export function registry(): Registry {
  if (!cached) {
    const parsed = registrySchema.parse(registryJson);
    // Cross-reference checks: a typo here would silently drop data, so fail loudly instead.
    const slugs = new Set(parsed.campaigns.map((c) => c.slug));
    const keys = new Set(parsed.sources.map((s) => s.key));
    for (const s of parsed.sources) {
      const targets = typeof s.campaign === 'string' ? [s.campaign] : [...s.campaign.rules.map((r) => r.campaign), s.campaign.default];
      for (const t of targets) if (!slugs.has(t)) throw new Error(`registry: source ${s.key} references unknown campaign ${t}`);
    }
    for (const w of parsed.workflows) {
      if (w.campaign.slug && !slugs.has(w.campaign.slug)) throw new Error(`registry: workflow ${w.id} references unknown campaign ${w.campaign.slug}`);
      for (const k of [w.campaign.source, w.campaign.fromSource]) if (k && !keys.has(k)) throw new Error(`registry: workflow ${w.id} references unknown source ${k}`);
    }
    cached = parsed;
  }
  return cached;
}

/**
 * Looks up `column` on `row`, falling back to a case-insensitive key match. Needed because the
 * same source config is matched against two different row shapes: the raw sheet row (its own
 * header casing, e.g. "LeadID") when reading the sheet, and an n8n send node's reshaped input
 * (often camelCase, e.g. "leadId") when routing a send attempt to a campaign.
 */
function valueForColumn(row: Record<string, unknown>, column: string): unknown {
  if (column in row) return row[column];
  const lower = column.toLowerCase();
  for (const k of Object.keys(row)) if (k.toLowerCase() === lower) return row[k];
  return undefined;
}

export function campaignForRow(src: SourceDef, row: Record<string, unknown>): string {
  if (typeof src.campaign === 'string') return src.campaign;
  for (const rule of src.campaign.rules) {
    if (new RegExp(rule.regex, 'i').test(String(valueForColumn(row, rule.column) ?? ''))) return rule.campaign;
  }
  return src.campaign.default;
}

export function isInternalAddress(addr: string | null | undefined): boolean {
  if (!addr) return false;
  const a = addr.toLowerCase();
  const reg = registry();
  if (reg.owner.internalAddresses.includes(a)) return true;
  const domain = a.split('@')[1];
  return !!domain && reg.owner.internalDomains.includes(domain);
}
