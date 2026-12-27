# Leads that come to you, and phone alerts

## Where they come from

| Source key | What | n8n | Campaign |
|---|---|---|---|
| `website_form_leads` | Fluent Forms on rohitkumarseo.com (form 8) and adssuspensionrecovery.com (form 3). The newsletter sign-up (form 2) is left out | "Outreach Dashboard — Website Form Intake" stores them in the data table `website_form_leads` | `web-rohitkumarseo`, `web-adssuspensionrecovery` |
| `website_leads` | rkdigitalmedia.in contact form, sheet tab "Website Leads" | "RK Digital Media - Website Contact Lead Alerts" | `web-rkdigitalmedia` |
| `landing_leads` | Builders landing page, sheet tab "Landing Leads" | builders landing page workflow | `web-builders-landing` |
| `cal_bookings` | Cal.com bookings, data table `cal_bookings` | "Cal.com — Booking Webhook Receiver" | `booked-calls` |
| `intent_radar` | Suspension posts, sheet tab "Signals" (last 3 days only) | Intent Radar | `suspension-radar` |

- Every arrival is one row in `inbound_messages`, unique on its source ID. The push and the 15-minute re-check can deliver the same lead without doubling it.
- The same person (same email, or same last 10 phone digits) is added to the lead you already have.
- Forms from any other site are refused. Client-site leads never land here.
- Form checks are ignored: anything sent from an address on one of the own domains, or from an `@example.…` address. Your personal address still counts, so you can try a form yourself.
- A booked call moves the lead to Meeting and sets a reminder at the call's time. Cancelling it removes that reminder.
- Radar posts wait for you for 48 hours (hot ones under Today, weaker ones under When free), then drop out by themselves. "Done" on a radar post does not put it in the pipeline.

## Now, Today, When free

Every lead that needs you is in one of three lists (`laneSql()` in `src/lib/crm/attention.ts`):

| List | Who |
|---|---|
| Now | A website form, anyone asking for a call, a yes to the offer in a "Hi first" WhatsApp campaign, a [suspension lead](SUSPENSION.md) who says something (not just "hello" or "ok"), a lead who wrote to you first on WhatsApp, a booked call starting within 15 minutes |
| Today | Other questions and interest, a bare "Namaste" or "ok" from a suspension lead, hot radar posts, your reminders |
| When free | Good leads quiet for 5 days, people who said "later", weaker radar posts |

A lead that keeps waiting slides down: out of Now after 3 days, into When free after 14. The number on the app icon is Now + Today.

"Hi first" campaigns: a yes to the first "are you from …?" gets the offer from n8n by itself, so it is not a lead yet. If no offer follows within 6 minutes, it does need you (`is_confirm` in `src/lib/sync/wa-store.ts`).

"New on WhatsApp" sits between Now and Today: people who wrote first and are not a lead yet. They are not counted in any list and never buzz. See [WHATSAPP.md](WHATSAPP.md#new-people).

## What buzzes the phone

| Event | Alert |
|---|---|
| A lead lands in Now | Once, right away. One more after 15 minutes if you neither opened nor answered it. Not when you opened it (or tapped "It's a lead") after the message came. |
| The same lead writes more | Quiet until you answer, for up to 3 hours. Only asking for a call buzzes again. |
| You are chatting with them (you typed something in the last hour, on the phone or in the app) | Not right away: WhatsApp shows you the message. One "Waiting for your answer" if it is still open after 15 minutes. |
| New booked call | Once |
| Booked call starts within 15 minutes | Once, also in quiet hours |
| 8:30 every morning | One message: how many leads need you, who is first, today's calls, how many new people wrote on WhatsApp. Not sent after 11:00. |
| Anything else (questions, a "hello" or "ok", radar posts, reminders) | Never. It is the number on the app icon. |
| Automatic replies, a no, a yes to "Is this the right number?" | Never, and not in any list. |

- **What it says** is what they did: "Said yes" only for a yes, "Asked your price", "Sent a voice note or a file", "Wrote back" (`whatHappened()` in `src/lib/push/words.ts`), with their own words below. The plan on the Phone alerts page is `ALERT_PLAN` in the same file: change both when a rule changes.
- **"Ok"**: after a question, or after an automatic message, it is a yes. After something you typed that asked nothing, they only read it (`onlyNods()` in `src/lib/crm/intent.ts`). `wa_messages.typed` says who wrote a message on your side: true for you, false for an automation, empty when not known.
- **Last message, and last one that says something**: `leads.needs_reply_at` and `leads.real_reply_at`. Only the second one can buzz.
- **Your own WhatsApp**: new leads in Now and new bookings also go to your own number, once each, from one of your connected accounts. The number comes from `ADMIN_CHATID` in the "WA Settings" tab, or from the Phone alerts page, which then wins. It is kept only in the database. Skipped where an n8n workflow already sends the same alert: the rkdigitalmedia.in and builders forms, the main India campaign and the Instagram bots (`*_ALREADY_ON_WHATSAPP` in `src/lib/push/alerts.ts`). Empty those lists when the n8n alerts are switched off. Suspension leads stay in the list although n8n no longer sends the ones about WhatsApp answers: for those you want only the phone alert. Also skipped when the lead wrote to that same number: that phone has the message already.
- **WhatsApp replies** arrive at once: the worker listens to the WhatsApp server's live stream (`src/lib/sync/waha-live.ts`) and keeps messages from leads, and from new people until you decide. Groups and new people you marked "not a lead" are dropped, never stored. If the stream is down, the full sync every 15 minutes still brings the replies of leads; messages of new people sent in that time are missed.
- **Quiet hours** (10 pm to 8 am India time, adjustable on the Phone alerts page): nothing buzzes except a booked call about to start. Leads from the night arrive as one message when quiet hours end.
- Leads more than 16 hours old when an alert could first go out never buzz. Importing old enquiries or turning alerts on later does not flood the phone.
- Code: `src/lib/push/alerts.ts` (rules), `src/lib/push/send.ts` (Web Push), `public/sw.js` (shows them). Each event has a unique `dedupe_key` in `lead_alerts`.

## Setup

- iPhone: iOS 16.4 or newer, app on the Home Screen, opened from its icon. Menu, Phone alerts, Turn on alerts, Allow.
- Server: nothing. The Web Push key pair is created on first use and kept in `app_state` (`push_vapid`). Deleting it signs every device out of alerts.
- Alerts are encrypted for the device. Only Apple, Google, Mozilla and Microsoft push addresses are accepted.

## The form connections in WordPress

Each form has a second Fluent Forms webhook called "Outreach app" (Form → Settings → WebHook) next to the one it already had. It posts every field to the n8n intake with `?site=<host>&form=<id>`. Switch it off there to stop a form from arriving here. A new form needs its own webhook with the same address; a new site also has to be added in `SITE_CAMPAIGN` and in the intake's "Clean Up Form Fields" step.

The worker log has one line per 15-minute check: `inbound: website_form_leads 3 rows, 1 new; …`. A source that could not be read says `FAILED` and why, e.g. `(ECONNREFUSED)`.
