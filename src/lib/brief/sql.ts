// How a written brief is matched to a lead. SQL over: leads `l`, their latest message `r` (REPLY_JOIN in
// src/lib/crm/queries.ts) and `b`. A new message from them, or anything you sent since, puts a brief out of date.

/** Which message of theirs a brief is about. */
export const MESSAGE_KEY_SQL = `(r.ch || ':' || floor(extract(epoch from r.at) * 1000)::bigint)`;

export const BRIEF_JOIN = `left join lead_briefs b on b.lead_id = l.id and b.message_key = ${MESSAGE_KEY_SQL}`;

/** 'checkin' once you have answered their latest message (they went quiet, or your own reminder is due), else 'reply'. */
export const BRIEF_MODE_SQL = `(case when l.last_outbound_at > r.at then 'checkin' else 'reply' end)`;

/** The reply still fits: written for this situation, and nothing was sent to them since. */
export const BRIEF_REPLY_VALID_SQL = `(b.reply is not null and b.mode = ${BRIEF_MODE_SQL} and b.written_at > coalesce(l.last_outbound_at, '-infinity'::timestamptz))`;

/** You answered this recently: too early to check in, also when a reminder is still open. */
export const CHECKIN_AFTER_HOURS = 12;
export const JUST_ANSWERED_SQL = `(l.last_outbound_at > r.at and l.last_outbound_at > now() - interval '${CHECKIN_AFTER_HOURS} hours')`;
