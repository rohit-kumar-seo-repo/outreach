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
- Hot radar posts ask for you for 48 hours, then drop out by themselves. "Done" on a radar post does not put it in the pipeline.

## What buzzes the phone

| Event | Alert |
|---|---|
| Website form, or anyone who asks for a call (email, WhatsApp, form) | Once, right away. One more after 15 minutes if the lead has not been opened. |
| New booked call | Once |
| Booked call starts within 15 minutes | Once, also in quiet hours |
| Anything else (questions, radar posts, reminders) | Never. It is the number on the app icon. |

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
