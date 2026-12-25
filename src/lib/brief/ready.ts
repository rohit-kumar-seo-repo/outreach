// What to show for one lead: the line on what they want, and the reply that is ready to check. The AI's when it is
// there, the built-in one until then. Null when there is nothing to answer.
import type { LeadCard } from '../crm/queries';
import { caseOf, ruleReplies, ruleWant, type BriefFacts } from './rules';
import { problemLine } from '../suspension/problem';
import { CHECKIN_AFTER_HOURS } from './sql';

export interface Ready {
  leadId: number;
  text: string;
  by: 'ai' | 'rules';
  mode: 'reply' | 'checkin';
}

/** Where a reply can be written. Forum posts bring their own reply; a booked call needs none. */
const ANSWERABLE = ['whatsapp', 'email', 'instagram', 'website'];

type Card = Pick<LeadCard, 'id' | 'attention' | 'replyChannel' | 'replyIntent' | 'replyText' | 'replyAt' | 'needsReplyAt' | 'category' | 'city' | 'want' | 'aiReply' | 'briefMode' | 'bookedAt' | 'answeredAt'> & { problem?: LeadCard['problem'] };

export function factsOf(c: Card, me: string, now = new Date()): BriefFacts {
  const since = c.briefMode === 'reply' ? (c.needsReplyAt ?? c.replyAt) : null;
  return {
    mode: c.briefMode,
    channel: c.replyChannel,
    intent: c.replyIntent,
    text: c.replyText ?? '',
    category: c.category,
    city: c.city,
    waitedDays: since ? Math.max(0, Math.floor((now.getTime() - since.getTime()) / 86_400_000)) : 0,
    me,
    suspension: c.problem ? problemLine(c.problem) : null,
  };
}

/** Without the AI only while they wait for you, and only when it says more than "they wrote back". */
export function wantLine(c: Card, me: string): string | null {
  if (c.want) return c.want;
  if (!c.attention || !c.replyText || !c.replyChannel || !ANSWERABLE.includes(c.replyChannel)) return null;
  const f = factsOf(c, me);
  return caseOf(f) === 'other' ? null : ruleWant(f);
}

export function readyReply(c: Card, me: string, now = new Date()): Ready | null {
  if (!c.attention || !c.replyChannel || !ANSWERABLE.includes(c.replyChannel) || c.bookedAt) return null;
  if (c.briefMode === 'checkin' && c.answeredAt && now.getTime() - c.answeredAt.getTime() < CHECKIN_AFTER_HOURS * 3600_000) return null;
  return { leadId: c.id, text: c.aiReply ?? ruleReplies(factsOf(c, me, now))[0], by: c.aiReply ? 'ai' : 'rules', mode: c.briefMode };
}
