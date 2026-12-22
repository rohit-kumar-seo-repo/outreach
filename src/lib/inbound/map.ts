// Turns one row from each inbound source into one InboundEvent. The rows look the same whether n8n pushed
// them the moment they arrived or the Data Bridge read them back later, so both paths share this mapping.
// Pure (no database): see tests/inbound.test.ts.
import { classifyReply, needsYou, type Intent } from '@/lib/crm/intent';

export const INBOUND_SOURCES = ['website_form_leads', 'website_leads', 'landing_leads', 'cal_bookings', 'intent_radar'] as const;
export type InboundSource = (typeof INBOUND_SOURCES)[number];

/** Our own sites only. A form from any other host is refused, so client-site leads never land here by accident. */
export const SITE_CAMPAIGN: Record<string, string> = {
  'rohitkumarseo.com': 'web-rohitkumarseo',
  'rkdigitalmedia.in': 'web-rkdigitalmedia',
  'adssuspensionrecovery.com': 'web-adssuspensionrecovery',
};
export const BUILDERS_CAMPAIGN = 'web-builders-landing';
export const BOOKING_CAMPAIGN = 'booked-calls';
export const RADAR_CAMPAIGN = 'suspension-radar';

/** Radar posts older than this are not brought in, and hot ones stop asking for you after RADAR_HOURS. */
export const RADAR_IMPORT_DAYS = 3;
export const RADAR_HOURS = 48;

export interface InboundEvent {
  kind: 'form' | 'booking' | 'radar';
  source: string;
  campaign: string;
  extId: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
  website: string | null;
  city: string | null;
  title: string | null;
  body: string | null;
  intent: Intent;
  needsYou: boolean;
  link: string | null;
  startsAt: Date | null;
  status: string | null;
  details: Record<string, string>;
  receivedAt: Date;
}

type Row = Record<string, unknown>;
const s = (v: unknown, max = 3000) => (v === null || v === undefined ? '' : String(v)).replace(/^'(?=[=+\-@])/, '').trim().slice(0, max);
const orNull = (v: string) => v || null;

/** ISO timestamps as they are; "2026-12-19 15:35:28" and "2026-12-19 1:45" are India time (the sheets say so). */
export function parseWhen(v: unknown): Date | null {
  const t = s(v, 60);
  if (!t) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t);
  const d = new Date(m ? `${m[1]}-${m[2]}-${m[3]}T${m[4].padStart(2, '0')}:${m[5]}:${m[6] ?? '00'}+05:30` : t);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Digits with a country code. A bare Indian mobile gets 91; anything else keeps exactly what they typed. */
export function inboundPhone(v: unknown): string | null {
  const t = s(v, 60);
  let d = t.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (!t.startsWith('+')) {
    if (/^0[6-9]\d{9}$/.test(d)) d = d.slice(1);
    if (/^[6-9]\d{9}$/.test(d)) return `91${d}`;
  }
  return d.length >= 8 && d.length <= 15 ? d : null;
}

function cleanEmail(v: unknown): string | null {
  const e = s(v, 200).toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e) ? e : null;
}

/** someone@example.com and the like: only ever typed by a test. */
export function isTestEmail(email: string): boolean {
  return /@example\.[a-z.]+$/i.test(email);
}

/** Only the obvious junk: a wall of links, or a message mostly in a script none of the sites use. */
export function looksLikeSpam(text: string): boolean {
  if ((text.match(/https?:\/\//gi) ?? []).length >= 3) return true;
  const odd = (text.match(/[\u0400-\u04ff\u3040-\u30ff\u4e00-\u9fff]/g) ?? []).length;
  return odd >= 10 && odd > text.length * 0.3;
}

/** Someone who fills in a form wants something, even if they only typed "hi". */
export function formIntent(text: string): Intent {
  const it = text ? classifyReply(text, { hasMedia: false }) : 'interested';
  return it === 'callback' || it === 'question' || it === 'later' ? it : 'interested';
}

function details(pairs: [string, string][]): Record<string, string> {
  return Object.fromEntries(pairs.filter(([, v]) => v));
}

function form(r: { site: string; campaign: string; extId: string; when: Date | null; name: string; email: unknown; phone: unknown; company?: string; website?: string; city?: string; service?: string; message: string; page: string; extra?: [string, string][] }): InboundEvent | null {
  const email = cleanEmail(r.email);
  const phone = inboundPhone(r.phone);
  if (!r.when || (!email && !phone)) return null;
  const spam = looksLikeSpam(r.message);
  return {
    kind: 'form', source: r.site, campaign: r.campaign, extId: r.extId, name: orNull(r.name), email, phone,
    company: orNull(r.company ?? ''), website: orNull(r.website ?? ''), city: orNull(r.city ?? ''), title: orNull(r.service ?? ''), body: orNull(r.message),
    intent: spam ? 'auto' : formIntent(r.message), needsYou: !spam, link: orNull(r.page), startsAt: null, status: spam ? 'spam' : null,
    details: details([['Company', r.company ?? ''], ['Service', r.service ?? ''], ['City', r.city ?? ''], ['Page', r.page], ...(r.extra ?? [])]),
    receivedAt: r.when,
  };
}

/** Returns null for rows that are not a lead for you: tests, other sites, your own bookings, old radar posts. */
export function mapInbound(source: InboundSource, r: Row, opts: MapOpts = {}): InboundEvent | null {
  const e = mapRow(source, r, opts);
  // A form sent from one of our own site addresses is us checking the form. Your personal address still counts,
  // so you can try a form from your phone and see it arrive.
  return e?.kind === 'form' && e.email && (isTestEmail(e.email) || opts.isOwnDomain?.(e.email)) ? null : e;
}

interface MapOpts {
  now?: Date;
  isInternal?: (email: string) => boolean;
  isOwnDomain?: (email: string) => boolean;
}

function mapRow(source: InboundSource, r: Row, opts: MapOpts): InboundEvent | null {
  const now = opts.now ?? new Date();
  switch (source) {
    // WordPress forms (rohitkumarseo.com, adssuspensionrecovery.com), stored by "Website Form Intake" in n8n
    case 'website_form_leads': {
      const site = s(r.site, 100).toLowerCase().replace(/^www\./, '');
      const campaign = SITE_CAMPAIGN[site];
      if (!campaign || !s(r.lead_id, 100)) return null;
      return form({ site, campaign, extId: `wp:${s(r.lead_id, 100)}`, when: parseWhen(r.received_at) ?? parseWhen(r.createdAt), name: s(r.name, 150), email: r.email, phone: r.phone, website: s(r.website, 200), service: s(r.service, 200), message: s(r.message), page: s(r.page, 400) });
    }
    // rkdigitalmedia.in contact form ("Website Leads" tab)
    case 'website_leads': {
      const page = s(r.Page, 400);
      if (!s(r.LeadID, 100) || /\.vercel\.app/i.test(page)) return null; // preview deployments = our own tests
      return form({ site: 'rkdigitalmedia.in', campaign: SITE_CAMPAIGN['rkdigitalmedia.in'], extId: `web:${s(r.LeadID, 100)}`, when: parseWhen(r['Received (IST)']), name: s(r.Name, 150), email: r.Email, phone: r.Phone, company: s(r.Company, 200), service: s(r.Service, 200), message: s(r.Message), page });
    }
    // Builders landing page ("Landing Leads" tab)
    case 'landing_leads': {
      if (!s(r.EnquiryID, 100)) return null;
      const extra: [string, string][] = [['Project', s(r.Project, 200)], ['Project stage', s(r.Stage, 200)], ['Ad budget', s(r.Budget, 200)]];
      const message = s(r.Message) || extra.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(' · ');
      return form({ site: 'Builders landing page', campaign: BUILDERS_CAMPAIGN, extId: `enq:${s(r.EnquiryID, 100)}`, when: parseWhen(r['Received (IST)']), name: s(r.Name, 150) || s(r.Company, 200), email: r.Email, phone: r.WhatsApp, company: s(r.Company, 200), city: s(r.City, 100), service: 'Leads for a building project', message, page: s(r.Page, 400), extra });
    }
    case 'cal_bookings': {
      const uid = s(r.uid, 100), startsAt = parseWhen(r.start_time), email = cleanEmail(r.attendee_email);
      if (!uid || !startsAt || !email || opts.isInternal?.(email)) return null; // booked by us for someone else
      const status = s(r.status, 40).toLowerCase() || 'accepted';
      const link = /^https?:\/\//.test(s(r.meeting_url, 500)) ? s(r.meeting_url, 500) : null;
      const kind = s(r.title, 200).replace(/ between .*$/i, '') || 'Call';
      return {
        kind: 'booking', source: 'cal.com', campaign: BOOKING_CAMPAIGN, extId: `cal:${uid}`, name: orNull(s(r.attendee_name, 150)), email, phone: null, company: null, website: null, city: null,
        title: kind, body: `Booked: ${kind}`, intent: 'interested', needsYou: false, link, startsAt, status,
        details: details([['Length', Number(r.duration_minutes) ? `${Number(r.duration_minutes)} minutes` : ''], ['Cancelled because', s(r.cancellation_reason, 500)]]),
        receivedAt: parseWhen(r.cal_created_at) ?? parseWhen(r.createdAt) ?? now,
      };
    }
    case 'intent_radar': {
      const id = s(r.ID, 100), when = parseWhen(r['Found At (IST)']), link = s(r.Link, 600);
      if (!id || !when || !/^https?:\/\//.test(link) || now.getTime() - when.getTime() > RADAR_IMPORT_DAYS * 86400_000) return null;
      const outcome = s(r.Outcome, 100);
      const hot = s(r.Priority, 20).toUpperCase() === 'HOT';
      return {
        kind: 'radar', source: s(r.Source, 100) || 'Forum', campaign: RADAR_CAMPAIGN, extId: `radar:${id}`, name: s(r.Title, 150) || 'Suspended advertiser', email: null, phone: null, company: null, website: null, city: null,
        title: orNull(s(r['Issue Type'], 150)), body: orNull(s(r.Title, 500)), intent: 'question', needsYou: hot && !outcome, link, startsAt: null, status: outcome || (hot ? 'hot' : 'warm'),
        details: details([['Where', s(r.Source, 100)], ['Problem', s(r['Issue Type'], 150)], ['Outcome', outcome], ['Reply', s(r['Reply To Paste'], 4000)], ['DM', s(r['DM Line'], 1000)]]),
        receivedAt: when,
      };
    }
  }
}

export function eventNeedsYou(e: Pick<InboundEvent, 'needsYou' | 'intent'>): boolean {
  return e.needsYou && needsYou(e.intent);
}
