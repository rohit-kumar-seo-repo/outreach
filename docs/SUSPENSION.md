# Suspension leads

Businesses that posted in the Google Ads Community because their account is suspended. An AI chat finds them and writes them into the sheet tab "Suspension Leads". The app shows the list on **Suspension leads** (menu, or the row on Today) and lets you steer it.

## What the sheet holds, and where you see it

| In the sheet | In the app |
|---|---|
| Business, WhatsApp number, email, city | Name, city, Call / WhatsApp / Email buttons |
| The email text | Read for the case itself: the policy, how many appeals were rejected, and anything special (`src/lib/suspension/problem.ts`). Only what the text says about them is used, not the line about other cases you fixed |
| Post Link | "Their post" |
| Notes, first line | City, and who you will reach (for example a reservations line) |
| Notes, the lines below it | Remarks: what is known about the case. Policy and appeals are read from here too when the email text does not name them |
| Status, Send From, Asked At, Follow-up At, Email Status … | One plain line: what goes out next and when, or that it is your turn (`planOf()` in `src/lib/suspension/plan.ts`) |
| Message 1, Follow-up, Meet Message, Email | The four messages, each with its day. You can change the three WhatsApp texts until they are sent |
| The row `SWITCH` | The on/off switch at the top of the page |

The second message (column "Meet Message") comes in two kinds. When it mentions the suspension, the lead has **two questions**: first only "Is this the right number for …?", then whether they want help. Otherwise the first message asks about the suspension and the second one asks for a Google Meet. n8n and the app tell them apart the same way (`twoQuestions()` in `plan.ts`).

## Finding and calling a lead

The filters at the top combine: country (from the dialing code of the number, India first), call (not called yet, call again, spoke) and search (name, number, city, problem, remarks). They live in the address, so a view can be bookmarked, e.g. `/suspension?country=India&call=todo`. Each card has the status, the last remark, and **Log a call or add a remark**. A call you logged as "Spoke" stops the automatic messages; a remark alone does not. See `src/lib/suspension/filter.ts`.

## Who does what

Four n8n workflows send the messages and read the replies; the app never sends any of them by itself:

| Workflow | When (India time) |
|---|---|
| First question and reminder | 9 AM to 6 PM where the lead is (by country code, `whatsappHours()` in `plan.ts` copies the sender's table), at most 5 new businesses and 3 reminders a day. The reminder goes out 3 days after the question |
| Reply handler | A yes gets the second message after 1 to 3 minutes; anything unclear is yours; a no closes the lead |
| Backup email | Weekdays 11 AM to 12, at most 2 a day, only without an answer on WhatsApp |
| Reply alert | Every 10 minutes: an answer to the backup email stops the automatic messages. The app sends the alert (see below) |

A lead only gets messages while its status is `Approved` (then `Asked`, …) and the switch is `ON`.

## What the app changes in the sheet

| You | The sheet |
|---|---|
| Approve | `Approved`, email too. A missing day becomes the next one possible, and the email never goes out before the question |
| Hold back | `Draft`, email too |
| Answer, log a call you had, change the stage, "I will handle this" | `Rohit Talking`: nothing goes out by itself any more |
| Not a lead, or they are not interested | `Closed`. Undo brings the old status back |
| Change a message | That text only |
| The switch | `ON` or `PAUSE` |

The app cannot write to the sheet itself. The n8n workflow "Outreach Dashboard — Suspension Leads (saves one row)" does:

- Webhook `outreach-dashboard-suspension`, next to the Data Bridge and with the same key (`N8N_BRIDGE_URL`, `N8N_BRIDGE_KEY`).
- It reads the row first and checks the change against it: only the columns above, never a text that is already sent, never an approval after the question went out. The rules are in [n8n/suspension-save.js](n8n/suspension-save.js), a copy of `refuse()` in `plan.ts`; `tests/suspension-n8n.test.ts` fails when the two differ. After changing one, change both, and paste the file into the node "Check Change".
- A button tells you at once when a change is not saved. A take-over is kept in the table `sheet_updates` and repeated until n8n has it. After 5 tries it shows on Connections.

## Replies

- Read as answers to "is it still suspended?" (`classifySuspensionReply()` in `src/lib/crm/intent.ts`): "blocked" and "not yet" are a yes here, "it is solved now" is a no. In doubt it stays with you.
- **Alerts about answers come only from the app.** The messages n8n sent to your own number are off since 27 December 2026. Problems with sending still come on WhatsApp from "1 Sender".
- To switch them back on: in "2 Reply Handler" enable the node "Alert Rohit"; in "4 Reply Alert" connect "Alert Texts" to "Alert Rohit" again instead of straight to "Mark Handled". Do not just disable "Alert Rohit" in "4 Reply Alert" to switch it off: "Alert Delivered" would then fail every 10 minutes.
- An answer to the backup email counts too, also from a colleague at the same company or with the same subject from another address (`matchInbound()` in `src/lib/sync/matching.ts`).
- Anything they say puts the lead in **Now** and buzzes once. A bare "hello" or "ok" waits on Today without a buzz.
- With two questions, the answer to the first one stays silent, because the second question follows by itself. If it does not follow within 6 minutes, the lead is yours (`is_confirm` in `src/lib/sync/wa-store.ts`).
- The ready reply offers a short Google Meet, never a price or a promise.
- "Not on WhatsApp" and "did not arrive" ask you once to call them.

The list is read every 15 minutes with the other sheets, and when you tap "List checked …".
