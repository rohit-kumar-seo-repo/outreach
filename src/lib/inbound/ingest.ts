// Saves an inbound event: finds (or creates) the person, keeps one row per arrival, and lets a booked call
// move the lead to Meeting with a reminder at the call's time. Safe to repeat: the same row changes nothing.
import { tx, type Queryable } from '@/lib/db';
import { registry } from '@/lib/registry';
import type { InboundEvent } from './map';

export function isInternalAddress(email: string): boolean {
  const e = email.toLowerCase();
  return registry().owner.internalAddresses.some((a) => a.toLowerCase() === e) || isOwnDomain(e);
}

export function isOwnDomain(email: string): boolean {
  const e = email.toLowerCase();
  return registry().owner.internalDomains.some((d) => e.endsWith(`@${d.toLowerCase()}`));
}

export async function ingestInbound(e: InboundEvent): Promise<{ leadId: number; inserted: boolean }> {
  return tx(async (c) => {
    const camp = await c.query<{ id: number }>('select id from campaigns where slug = $1', [e.campaign]);
    if (!camp.rows[0]) throw new Error(`campaign ${e.campaign} missing (registry not synced yet)`);
    // The push and the re-check can carry the same row at the same moment: one at a time per arrival.
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [`inbound:${e.extId}`]);
    const prev = (
      await c.query<{ id: number; lead_id: number; starts_at: Date | null; status: string | null }>('select id, lead_id, starts_at, status from inbound_messages where ext_id = $1', [e.extId])
    ).rows[0];
    const leadId = prev?.lead_id ?? (await findLead(c, camp.rows[0].id, e)) ?? (await createLead(c, camp.rows[0].id, e));
    const changed = !prev || prev.status !== e.status || (prev.starts_at?.getTime() ?? 0) !== (e.startsAt?.getTime() ?? 0);
    if (prev) {
      if (changed) {
        await c.query(`update inbound_messages set status = $2, starts_at = $3, needs_you = $4, link = coalesce($5, link), details = $6, updated_at = now() where id = $1`, [prev.id, e.status, e.startsAt, e.needsYou, e.link, JSON.stringify(e.details)]);
      }
    } else {
      await c.query(
        `insert into inbound_messages (ext_id, kind, source, lead_id, campaign_id, title, body, intent, needs_you, link, starts_at, status, details, received_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [e.extId, e.kind, e.source, leadId, camp.rows[0].id, e.title, e.body, e.intent, e.needsYou, e.link, e.startsAt, e.status, JSON.stringify(e.details), e.receivedAt],
      );
      await c.query(
        `update leads set email = coalesce(email, $2), email_norm = coalesce(email_norm, $2), phone = coalesce(phone, $3), phone_norm = coalesce(phone_norm, $4), name = coalesce(name, $5), updated_at = now() where id = $1`,
        [leadId, e.email, e.phone ? `+${e.phone}` : null, e.phone, e.name],
      );
    }
    if (e.kind === 'booking' && changed) await applyBooking(c, leadId, e, prev?.starts_at ?? null);
    return { leadId, inserted: !prev };
  });
}

/** The same person, by email or by the last 10 digits of their number: first in this list, then anyone already in contact. */
async function findLead(c: Queryable, campaignId: number, e: InboundEvent): Promise<number | null> {
  if (e.kind === 'radar') return null; // a post has no contact details
  const r = await c.query<{ id: number }>(
    `select l.id from leads l join campaigns c on c.id = l.campaign_id
      where (($1::text is not null and l.email_norm = $1)
          or ($2::text is not null and length($2::text) >= 10 and right(regexp_replace(coalesce(l.phone_norm, ''), '\\D', '', 'g'), 10) = right($2::text, 10)))
        and (l.campaign_id = $3 or c.channel in ('website', 'booking') or l.sends_accepted > 0 or l.last_reply_at is not null)
        and not (l.is_duplicate and l.stage is null)
      order by (l.campaign_id = $3) desc, l.last_reply_at desc nulls last, l.last_contacted_at desc nulls last, l.id desc limit 1`,
    [e.email, e.phone, campaignId],
  );
  return r.rows[0]?.id ?? null;
}

async function createLead(c: Queryable, campaignId: number, e: InboundEvent): Promise<number> {
  const r = await c.query<{ id: number }>(
    `insert into leads (campaign_id, source_row_key, name, email, email_norm, email_valid, phone, phone_norm, category, city, website, raw)
     values ($1,$2,$3,$4,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
    [campaignId, `in:${e.extId}`, e.name ?? e.company ?? e.email ?? (e.phone ? `+${e.phone}` : 'New lead'), e.email, !!e.email, e.phone ? `+${e.phone}` : null, e.phone, e.company ?? e.title, e.city, e.website, JSON.stringify({ inbound: { source: e.source, kind: e.kind } })],
  );
  return r.rows[0].id;
}

async function applyBooking(c: Queryable, leadId: number, e: InboundEvent, oldStart: Date | null): Promise<void> {
  const live = e.status === 'accepted' && e.startsAt && e.startsAt.getTime() > Date.now();
  if (live) {
    // A booked call beats any earlier stage; proposal, won and lost stay as you set them.
    await c.query(
      `update leads set stage = 'meeting', stage_source = 'booking', stage_changed_at = $2
        where id = $1 and (stage is null or stage in ('new', 'contacted', 'interested'))`,
      [leadId, e.receivedAt],
    );
    await c.query('update leads set manual_followup_at = $2 where id = $1', [leadId, e.startsAt]);
  } else if (e.status !== 'accepted') {
    // cancelled / moved: drop the reminder it set, unless you have changed it since
    await c.query('update leads set manual_followup_at = null where id = $1 and manual_followup_at = any($2)', [leadId, [oldStart, e.startsAt].filter(Boolean)]);
  }
}
