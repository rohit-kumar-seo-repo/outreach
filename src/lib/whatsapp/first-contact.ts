// Somebody the app does not know writes on WhatsApp: rules decided from the message alone. Pure, no database.
import { classifyReply } from '../crm/intent';

/** The list (campaign in config/registry.json) for leads who wrote to you first. */
export const WROTE_FIRST = 'wa-wrote-first';

/** SQL (campaigns aliased by the caller): the list above. */
export const wroteFirstSql = (c: string) => `coalesce(${c}.config->>'wroteFirst', '') = 'true'`;

/** Kinds of message only a company's system can send: order updates, offers, codes. */
const SYSTEM_KINDS = ['templateMessage', 'highlyStructuredMessage', 'buttonsMessage', 'interactiveMessage', 'listMessage', 'productMessage', 'orderMessage', 'invoiceMessage'];
const CODE = /\b(otp|one[- ]?time (password|pin|passcode|code)|verification code|security code|login code)\b/i;

/** The raw message as WhatsApp sent it, looking through the wrappers it may sit in (disappearing, view once, …). */
function kindsOf(message: unknown, depth = 0): string[] {
  if (!message || typeof message !== 'object' || depth > 3) return [];
  const entries = Object.entries(message as Record<string, unknown>);
  return entries.flatMap(([k, v]) => [k, ...kindsOf((v as { message?: unknown } | null)?.message, depth + 1)]);
}

/** Not a person writing: an automatic notification, a one-time code, or nothing readable. */
export function isNotification(m: { body: string | null; hasMedia: boolean; message?: unknown }): boolean {
  if (!m.body?.trim() && !m.hasMedia) return true;
  return CODE.test(m.body ?? '') || kindsOf(m.message).some((k) => SYSTEM_KINDS.includes(k));
}

const SERVICE =
  '(seo|google ads?|adwords|ppc|(meta|facebook|fb|instagram|insta) ads?|ads? (account|campaign)|web ?sites?|landing page|web ?design(ing|er)?|web ?develop(ment|er)|digital marketing|marketing|more (leads|calls|customers|clients|patients|enquiries)|leads|gmb|gbp|google (my )?business|google maps?|ranking|rank|suspen(ded|sion)|automation|ai agents?|n8n)';
const WANT = "(need|needs|want|wants|wanted|looking for|look for|interested in|require|searching for|help (me |us )?with|help (me|us)|can you|could you|do you|chahiye|karwana|karvana|banwana|banwani|banana hai|lagwana)";
/** They name what you do together with wanting it or a problem with it, in either order, close together. */
const ASKS = new RegExp(`\\b${WANT}\\b[^\\n]{0,60}\\b${SERVICE}\\b|\\b${SERVICE}\\b[^\\n]{0,50}\\b(chahiye|karwana|karvana|banwana|banwani|banana hai|lagwana|required|needed|price|pricing|cost|charges?|package|suspen(ded|sion)|not working|can you|help)\\b`, 'i');
/** …or they ask about you: "show me your work", "your charges", "saw your ad". */
const ABOUT_YOU =
  /\byour (seo |google ads? |web(site)? |marketing )?(services?|portfolio|prices?|pricing|charges?|rates?|fees?|packages?|agency)\b|\b(see|show|share|check|send|look at|seen|saw)( me| us)?( some of)? your (previous |past |recent )?work\b|\b(saw|seen|found|got) your (ad|website|page|profile)\b|\bfound you on (google|instagram|facebook)\b/i;
/** Somebody selling to you, or a mass message. */
const SELLING =
  /\b(we|i) (offer|provide|sell|supply|deal in|speciali[sz]e|are offering|can offer|help (businesses|companies|brands|agencies))\b|\bour (services?|products?|company|agency|team) (offer|provide|include|is|are|can|helps?)\b|\b(dear (customer|sir\/madam|user|member)|limited (time )?offer|offer valid|% ?(off|discount|cash ?back)|discount|cashback|loan|credit card|insurance|vacanc(y|ies)|hiring|job|salary|internship|resume|cv|click (here|below|the link)|unsubscribe|congratulations|lottery|invest(ment)?|trading|crypto|guest post|backlinks? (for|at|from)|white ?label|outsourc)/i;

/** Clearly somebody asking about your work: goes on the list by itself. Everything less clear waits for your tap. */
export function asksAboutWork(text: string | null | undefined): boolean {
  const t = String(text ?? '').replace(/[’‘]/g, "'").replace(/[ \t]+/g, ' ').trim();
  if (!t || t.length > 1200 || SELLING.test(t)) return false;
  if (['not_interested', 'unsubscribe', 'auto'].includes(classifyReply(t))) return false;
  return ASKS.test(t) || ABOUT_YOU.test(t);
}
