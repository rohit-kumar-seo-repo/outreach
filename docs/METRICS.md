# How every number is calculated

All counts come from four SQL views in `db/migrations/002_metric_views.sql`. The dashboard, the CSV exports and the reports all read from these views. Days are calendar days in `APP_TIMEZONE` (Asia/Kolkata by default).

## Core definitions

| Term | Definition |
|---|---|
| **Send attempt** | One row in `send_attempts`. Each attempt is written by one source (see "Sources of a send" below). `idempotency_key` makes re-syncs safe: the same event can never be stored twice. |
| **Send** (`v_sends`) | One distinct *(campaign, recipient, step)* that a server **accepted**. Step 0 is the first email; steps 1+ are follow-ups. When several sources report the same send, it counts once, timed by the most precise source (`exact` > `date_only` > `unknown`). |
| **Failed send** (`v_failed_sends`) | A *(campaign, recipient, step)* that failed and was never accepted later. A retry that succeeds removes the failure. |
| **Reply** (`v_replies`) | An inbound email matched to a contacted lead (`is_outreach_reply`), counted once per Message-ID across folders and mailboxes. Or an inbound WhatsApp message from a lead, received after the first outreach message to them. |
| **Bounce** (`v_bounces`) | A delivery-status notification parsed from a synced mailbox. Counted once per recipient per day. A hard bounce also adds the address to suppressions. A sheet row marked "BOUNCED" sets the lead's status to Bounced, but it is not counted here: the Bounces KPI only counts bounces seen in mailboxes. |

### Sources of a send

| Source | What it records |
|---|---|
| `n8n_execution` | n8n's own record of an HTTP or SMTP send node. |
| `n8n_push` | Events pushed to `/api/ingest/n8n`. |
| `sheet_status` | The sheet's "Sent …" or `Date Sent` value. |
| `mailbox_sent` | A copy of the message in a synced Sent folder. |
| `manual` | Entered by hand. |

### Time quality

Every send carries one of these, and the UI labels it:

- **exact**: a real timestamp (n8n execution, ISO timestamp in the sheet, or Sent-folder copy).
- **date_only**: the sheet only has a date. The send is placed at 12:00 local time on that day.
- **unknown**: the source recorded "sent" without any date. These sends are counted in totals and campaign stats, but never in a per-day number. Charts show them in a separate "date unknown" note.

## Delivery funnel (Overview)

Each stage is shown separately, and a stage is never presented as a later one.

| Stage | Meaning |
|---|---|
| **Scheduled** | Leads with a future `ScheduledSendISO` / `Send Date` in their sheet (queued or approved). |
| **Attempted** | Accepted sends + failed sends. |
| **Accepted** | `v_sends`: the mail API returned success (HTTP 2xx or SMTP 250), or WAHA returned a message key. This is **not** delivery. |
| **Bounced** | Accepted sends to a recipient who later bounced. |
| **Confirmed** | Accepted sends that have evidence of delivery: a reply (email), or a WhatsApp ack of 2 (delivered) or higher. |
| **Unverified** | Accepted − bounced − confirmed. There is no evidence either way. Email offers no reliable delivery receipt, so most email sends end up here. |

Opens and clicks are not tracked. Nothing on the dashboard is called a "success" based on opens.

## Overview KPIs

| KPI | Definition |
|---|---|
| Sent today | `v_sends`, step 0, known time, local date = today |
| Follow-ups sent today | `v_sends`, step > 0, known time, local date = today |
| Replies today | `v_replies`, email; WhatsApp is shown separately |
| Scheduled tomorrow | Leads whose `scheduled_send_at` / `scheduled_date` falls on tomorrow's local date |
| Follow-ups due / overdue | Leads with `next_followup_at` on or before today, excluding leads that replied, bounced, were suppressed or completed. See "Follow-up rules" below. |
| Bounces / failed today | `v_bounces` / `v_failed_sends` with a known time today |
| Active campaigns | Campaigns whose n8n sender workflow is active. If the workflow state can't be read, the status is "unknown", not "active". |
| Leads ready / remaining | Leads still in the sheet with status Ready, Queued, Awaiting approval, Needs draft or Failed |

### Follow-up rules

`next_followup_at` comes from each campaign's rule in `config/registry.json`:

- `source_schedule`: the sheet's own next-touch time.
  - SEO Audit: the next `ScheduledSendAtUTC`.
  - Google Ads / SEO Visibility: the earliest approved `-fuN` row.
  - AAR: `next_send_date`.
- `days_after_last`: RKD cadence of 3, 7 and 14 days after the previous touch.
- `none`: no follow-up workflow exists, so none are ever "due".
- A manual follow-up date set on a lead overrides the rule.

## Campaign metrics

Every rate is shown as **numerator / denominator** next to the percentage.

| Metric | Numerator | Denominator |
|---|---|---|
| Reply rate | Contacted leads with ≥ 1 reply | Contacted leads (≥ 1 accepted send) |
| Positive rate | Contacted leads with a reply marked positive | Contacted leads |
| Bounce rate | Contacted leads that bounced | Contacted leads |
| Reply after follow-up | Leads whose first reply came after their first follow-up | Leads that received ≥ 1 follow-up. Shown as "Not measurable" when this is 0. |
| Qualified rate | Contacted leads ever marked qualified, meeting booked or won | Contacted leads |
| Meeting rate | Contacted leads ever marked meeting booked or won | Contacted leads |
| Won | Contacted leads whose latest outcome is won (count, not a rate) | — |

Failed sends are shown as a count ("failed, never accepted"), not as a rate.

"Best business results so far" on the Campaigns page ranks campaigns by meeting rate once any outcome has been recorded. Until then it falls back to reply rate and says so. Opens are never used.

## Business outcomes

Outcomes come from the lead's pipeline stage. Moving a lead to Interested or Proposal records **qualified**, Meeting records **meeting booked**, Won records **won** and Lost records **lost**, dated the day of the change. New and Contacted record nothing. Outcomes recorded before the pipeline existed became the starting stage of their lead. The deal value lives on the lead (Leads → a lead → **Deal value**).

- Every entry is kept, so a lead can move qualified → meeting booked → won. The lead's current outcome is its latest entry by date (`leads.outcome`).
- Entries are counted under the lead's campaign.
- Only contacted leads count in campaign results. An outcome on a lead with no accepted send is stored but shown with a warning.
- **Won value** is the sum of each won lead's latest won entry, shown per currency and never converted.
- **Lost** counts leads whose latest outcome is lost.
- A lead with any outcome is no longer counted as "follow-up due". The dashboard never stops or starts a sequence in n8n.
- Every entry and removal is written to the audit log.

## Sending volume

Sending volume shows per mailbox and per domain, per local day (`APP_TIMEZONE`).

**Daily total = outreach sends + other sent mail.**

- **Outreach sends** are accepted email sends, deduplicated across n8n runs, sheets and Sent folders.
  - Sends with no known date are left out of the daily numbers.
  - A day marked `*` includes sends dated only by a sheet, with no time.
- **Other sent mail** is every message in the mailbox's Sent folders that is not linked to an outreach send, such as manual replies or digests. Providers limit all outgoing mail, so it counts.
- Sends made over SMTP leave no Sent-folder copy. They appear only when n8n or a sheet records them.
- A send whose sender was never recorded is shown as "Sender not recorded".

**Limits** are set on the Sending volume page, per mailbox or per domain. Each limit has a daily maximum and a warning level (80% by default).

| State | Rule |
|---|---|
| No limit set | No limit is configured |
| Within limit | Today's total is below the warning level |
| Near limit | Today's total is at or above the warning level and at or below the limit |
| Over limit | Today's total is above the limit |

Limits only raise alerts. The dashboard never pauses sending.

## Alerts

The worker checks these rules every 5 minutes (`SYNC_ALERTS_SECONDS`), and **Check now** on the Alerts page runs them immediately.

- **One alert per problem.** Each alert stays open until its rule stops finding the problem, then it resolves on its own.
- **A failed check changes nothing.** If a rule cannot run, for example because the database query fails, its open alerts stay as they are and the error is shown on Integrations.
- **Acknowledge** only hides an alert from the sidebar badge. A warning that becomes critical shows again.

| Alert | Opens when | Severity |
|---|---|---|
| n8n workflow failing | A tracked workflow's latest run in the last 7 days failed and no run has succeeded since. The alert includes n8n's error message, with any tokens masked. | Critical |
| Mailbox sync failing | A mailbox's last sync returned an error. "Not connected" is a setup state, not an alert. | Warning; critical after 6 h without a successful sync |
| Spreadsheet sync failing | One or more sheet sources returned an error. They are grouped into a single alert. | Warning |
| Sync failing (n8n, WhatsApp) | That integration's last sync returned an error. | Warning; critical after 6 h |
| Follow-ups overdue | Leads with status "follow-up due" whose due date is more than the grace period (0 days by default) in the past. One alert covers all of them, with a count per campaign. | Warning; critical when the oldest is more than 7 days late |
| Bounce spike | For a sending domain: at least 5 bounces in 24 h, **and** either the bounces are ≥ 5% of the domain's sends in the last 48 h, or they are ≥ 3× its usual daily bounces over the previous 14 days. | Warning; critical at twice the rate threshold |
| Near / over daily limit | A mailbox or domain reached its warning level or passed its limit today. | Near: warning. Over: critical. |

The bounce thresholds and the follow-up grace period can be changed on the Alerts page.

**Optional alert emails.** When "Send new alerts to n8n" is ticked, each new alert is posted once to the n8n webhook `outreach-dashboard-alerts`. The request carries the same header key as the data bridge. An alert is posted again if it escalates to critical.

The n8n workflow "Outreach Dashboard — Alerts" emails one summary per batch to the same address as the Daily Outreach Summary, through the same mailbox API credential. The workflow is active and the setting is on (since 29 Sep 2026, migration 004). Untick the setting or deactivate the workflow to stop the emails.

## Data coverage

The Data coverage page marks every campaign-day in the last 45 days with one of three states.

| State | Rule |
|---|---|
| **Complete** | Every send that day is recorded with its time. Either the day is inside the synced n8n execution history for a campaign sent by n8n, or the day is inside the Sent-folder sync of every mailbox a mailbox-API campaign sends from. |
| **Approximate** (`~n`) | Outside that window, but a sheet records sends that day. Sheets can be edited later, so sends can be missing. |
| **Unknown** (`?`) | No source covers the day. A blank day is not proof that nothing was sent. |

- **n8n window.** n8n history starts at the earliest execution the dashboard has synced. It stops being complete after the last successful n8n sync while that sync is failing.
- **Undated sends** come from sheet rows with no date. They are counted per campaign in their own column and never placed on a day.

Cohort mode ("leads first contacted in the date range") only counts sends linked to a lead.

## Inbox

The inbox groups mail into conversations (by In-Reply-To/References, else by address and subject) across every synced mailbox. The domain and mailbox selectors limit every view and count.

| View | Shows | Count in the menu |
|---|---|---|
| Needs you (default) | Waiting for you — the latest human message came from them; it is an outreach conversation (matched to a lead, a reply to mail you sent, or a likely match); you have not answered it since (inbox or webmail); not marked Done, not snoozed, not removed ("Not a lead"); not spam — **and** at least one of their unanswered messages needs you (see Reply types) | All such conversations |
| Screened out | Waiting the same way, but every unanswered message is a "no", unsubscribe, bare greeting, "thanks"/"ok noted" or automatic reply | All such conversations |
| Inbox | Conversations with mail received outside Spam/Trash, not snoozed | Unread |
| Sent | Conversations with mail you sent | — |
| Snoozed | Hidden until the chosen time, or until they write again | All |
| Bounces | Conversations containing a bounce report, with the failed recipient and campaign | Last 30 days |
| Spam | Anything in Spam/Junk folders | Unread |
| Unmatched | Human mail not linked to a lead | Last 30 days |
| Internal / automation | Reports, alerts and tests (see below) | Unread |

- **Unmatched** = human mail with no lead; link it or tap "Not a lead" (see [Removed people](#removed-people)).
- **Unread** is kept by the dashboard: opening a conversation marks it read here, and "Mark unread" undoes that. It starts from the mailbox's own flag, which the dashboard never changes.
- **Internal / automation** mail is labelled automatically: anything exchanged with your own mailboxes or domains, with `ADMIN_EMAIL`, or with whoever receives your automated reports; subjects like "Daily Outreach Summary", "[Outreach alert]", "Test". It never counts as a reply, and sends to those addresses never count as outreach sends.
- **Replying** sends from the mailbox that received the conversation by default. After a reply, the conversation leaves Needs you and the lead's status becomes "You replied". Follow-up dates stop as soon as a lead replies; the dashboard never schedules or sends follow-ups (your n8n sequences decide that from their sheets).

## Reply types

Every reply (email and WhatsApp) is sorted automatically by its own words, ignoring the quoted pitch below it (rules in `src/lib/crm/intent.ts`, English and common Hinglish):

| Type | Examples | Needs you? |
|---|---|---|
| Interested | "Yes", "Ok", "Sure", "haan ji", "Interested in the trial" | Yes |
| Asked a question | Anything with "?", price / cost / charges / "kitna" / details / "who is this" | Yes |
| Wants a call | "Call me", "U can call now", a phone number in the message | Yes |
| Later | "After Diwali contact me", "busy now, will get back", "next week" | Yes |
| Replied | Anything else with substance, and voice notes / images with no text | Yes |
| Not interested | "No", "Nahi", "Not interested", "already have a team", "wrong number" | No |
| Unsubscribe | "Stop", "remove me", "unsubscribe", "don't message" | No |
| Just a greeting | "Hi", "Hello sir", "Good morning" (and nothing else) | No |
| Thanks / OK | "Thanks", "Thank you sir", "Ok thanks", 👍 | No |
| Auto-reply | Out-of-office, "Thank you for contacting X, how can we help?" | No |

Your own classification (inbox "Change", WhatsApp "Change…") always overrides the automatic one. A lead's reply type is its latest substantive reply, so a "thanks" after "send me the price" does not hide the question. Leads whose reply needs you enter the pipeline as **New**; "no" / unsubscribe become **Lost**; greetings, "thanks" and auto-replies stay out of the pipeline until they say something more.

## WhatsApp numbers and replies

- WhatsApp sometimes addresses a chat by a privacy ID (`…@lid`) instead of the number. The dashboard takes the real number from the same webhook event (`remoteJidAlt`) or asks WAHA, stores the chat under the number, and links it to the lead with that number. Chats show the business name from the lead sheet (or their WhatsApp profile name) and the number, e.g. +91 98715 30594.
- Automatic WhatsApp Business messages are not replies: away messages ("we're unavailable right now…") always, and greetings ("Thank you for contacting…", "Welcome to…") when they arrive within 3 minutes of your message. They are shown as auto-replies and left out of reply rates.

## Lead status

Each lead's status is derived in this priority order (`src/lib/sync/derive.ts`):

1. Unsubscribed / suppressed
2. Bounced (a mailbox bounce, or the sheet says BOUNCED)
3. Not interested
4. You replied: you answered their latest reply (from the inbox or from webmail)
5. Positive reply
6. Replied (waiting for your answer)
7. Duplicate (an earlier row has the same address)
8. Follow-up due
9. Completed (the campaign's `maxSteps` has been reached, or the sheet says complete)
10. Email sent
11. Failed
12. Invalid address
13. Excluded (e.g. "Call list only", "Invalid email – excluded")
14. Queued
15. Awaiting approval
16. Ready
17. Needs draft

Every status can be traced to an event or to a sheet value.

## Pipeline stage

A lead's stage (Leads, Today, Call mode) is, in order:

1. the stage a person set on the lead (picker, board, or a logged call);
2. otherwise the stage written in the sheet's own sales-stage column (`pipelineStage` in `config/registry.json`, e.g. "Lead Stage": "Booked…" → Meeting, "Interested…" / "link sent" → Interested, "Handled…" → Contacted, "Not interested" → Lost; a filled `meetingTime` column → Meeting). This keeps following the sheet until a person changes the stage;
3. otherwise, for a lead that replied: **Lost** if the reply was classified not interested / unsubscribe, else **New**;
4. otherwise the lead is not in the pipeline (it still appears under Leads → All contacts).

A lead enters the pipeline when it replies or when you log a call on it (a call where you spoke moves New / unstaged leads to Contacted).

**Reminders** are the follow-ups you set yourself (Today, the lead page, the call logger). A call with no answer sets one for tomorrow 10:00, a busy line for 3 hours later, unless you pick otherwise. Logging a call clears a reminder that was already due. Won and Lost clear reminders. These are separate from the automatic sequence follow-ups n8n sends.

**Call mode queue**: open-stage leads with a callable number, in this order: reminders that are due (oldest first), leads waiting on you (see Needs you), New replies (newest first), leads not called in 3 days, starred. A lead is skipped if it was called in the last 2 hours (unless a reminder fell due after that call), has a reminder in the future, or its last call was a wrong number.

## Needs you (Focus)

Today, the Leads → **Needs you** tab and the Today badge show only leads that need a person now. Checked in this order (`src/lib/crm/attention.ts`):

1. **Reminder due**: a reminder you set is due today or overdue (any stage).
2. A reminder later than today **parks** the lead: it is hidden until then.
3. **Waiting on you**: their latest message that needs you (interested, a question, wants a call, later, or anything substantive; see Reply types) is newer than everything on your side: a reply on any channel (dashboard, webmail, WhatsApp), a call, a note, a stage change, or **Done**. Leads that only said hi / thanks, sent an auto-reply or said no never appear; neither do won / lost leads unless they write again after you set that stage.
4. **Going quiet**: an Interested / Meeting / Proposal lead with no touch from either side for 5 days.

**Done** (on a card, the lead page, or Done in the email / WhatsApp inbox) hides the lead until something new happens; it completes a reminder that is due and moves a lead still in New to Contacted. **Later** sets a reminder (3 hours, tomorrow, 3 days, next week). Today also says what was kept out of the way: replies in the last 30 days that were only a hi, thanks, auto-reply or no; open leads you already answered (waiting on them); and leads parked behind a later reminder.

## What we got (scoreboard)

Today → **What we got** and Results → Sources show one row per outreach source (campaign) for Today, 7 days or 30 days (calendar days in the dashboard timezone, ending today). Counts are by when the thing happened, not by cohort (`src/lib/metrics/scoreboard.ts`):

| Number | Meaning |
|---|---|
| Sent | Messages accepted in the period (first messages and follow-ups), each counted once. "New people" is first messages only. Sends with no reliable date are left out |
| Replies | People who replied in the period. Auto-replies are not counted |
| Interested | Of those, people whose reply needs you: interested, a question, wants a call, later, or anything substantive (see Reply types). A "no", an unsubscribe, a greeting or a thanks is a reply but not interested |
| Meetings | Leads moved to Meeting in the period (in the dashboard), or marked booked in the sheet's own stage column (dated by the reply that led to it) |
| Won | Leads won in the period that are still won, with the deal value when one currency applies |

A source's status: **Sending** (sent something in the last 3 days), **Paused** (switched off in the dashboard or in n8n), **Not sending** (leads are still waiting for a first message but nothing went out for 3+ days), **List finished** (everyone on its list was contacted), **Not started**. Today's **Outreach check** lists the sources that are Not sending, and lists that finished in the last 14 days. "N need you" on a row is the Needs you count for that source, now.

Sources are ordered by results: won, then meetings, interested, replies, sent. The detailed comparison below it keeps its cohort rates (see Campaign metrics).

The ring on Today counts **done today**: leads you marked Done, called, or answered today (a message from you after a reply that needed you), out of those plus everything still on the To do list.

## Spreadsheet capacity

For each source:

- **Rows** = rows currently present in the sheet.
- **Contacted** = rows linked to ≥ 1 accepted send. A sheet status alone does not make a row contacted.
- **Remaining** = rows in Ready + Queued + Awaiting approval + Needs draft + Failed.
- **Excluded** = invalid, duplicate, do-not-contact and call-list-only rows.

Each source card shows its column mapping and status rules, so you can check the numbers against the sheet yourself.

Follow-up rows (Google Ads sheet LeadIDs ending in `-fu1`, `-fu2`, `-fu3`) are counted as steps of the lead they belong to, not as extra leads.

## Removed people

"Not a lead" (the cross on a card or row, the button on a lead, a chat or a mail, or Select on the Leads page for several at once)
takes a person out of every list, count, inbox, scoreboard row and phone alert. Rules in `src/lib/crm/removed.ts`:

- **Who it covers**: every lead with the same email address, phone number (last ten digits), Instagram name or WhatsApp chat, in all
  campaigns. An address or number that more than ten leads share is taken for a switchboard: then only the lead you tapped goes.
- **It lasts**: the person is remembered in `removed_people`. A database trigger keeps them out when a sheet is read again, a form is
  filled in, or they turn up in a new campaign. If they write again they stay out; the Removed list says "Wrote again".
- **Undo** for 8 seconds, or **Bring back** any time under Leads → Removed: stage, notes, reminders and messages are as they were.
- **It does not change** the sheets, the mailboxes, WhatsApp or n8n. A campaign that is still writing to the person goes on; stop that
  in the sheet, or with the suppression list for WhatsApp replies and flags.
- Sent, bounce and reply rates in Results count what really happened, so they still include removed people.
