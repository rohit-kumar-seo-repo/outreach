# Security

## Access

- **One admin account.**
  - `ADMIN_EMAIL` plus a scrypt-hashed password: `ADMIN_PASSWORD_HASH`, or `ADMIN_PASSWORD` hashed in memory at startup.
  - Optional TOTP two-factor login (`ADMIN_TOTP_SECRET`), which is recommended.
- **Sessions.**
  - Random 256-bit tokens, stored hashed in Postgres.
  - Cookie `rks_session` is HttpOnly, Secure and SameSite=Lax.
  - Sessions expire after 12 h by default.
  - Settings → "Sign out everywhere" revokes all sessions.
- **Login throttling.** 5 failures per email or 10 per IP in 15 minutes blocks further attempts. Failed logins take about the same time whether or not the email exists.
- **Server actions** check the request origin against `PUBLIC_URL`.
- **Audit log.** Every data export and every manual change is recorded: replies sent, assignments, sentiment, suppressions, snoozes, read/unread, notes, business outcomes, sending limits and alert settings.
- **Security headers.** Strict CSP, HSTS, `frame-ancestors 'none'`, `noindex`. `robots.txt` disallows everything.

## Secrets

- **Where secrets live.** Only in the VPS project environment (hPanel → Docker Manager → Environment) or a local `.env` that git ignores. Nothing secret is in this repository, the compose file, the frontend bundle or the logs.
- **The Integrations page** shows only whether a setting is present (yes/no), never its value.
- **Integration errors** are redacted before they are stored or shown: bearer tokens, API keys, passwords and key/token query parameters are masked.
- **The n8n bridge** is protected by a header key (`X-Outreach-Bridge-Key`) and only reads sheets. A second webhook with the same key can change the WhatsApp campaign settings, and only the ten keys in `src/lib/whatsapp/campaign-rules.ts`, each checked in n8n as well. The live WhatsApp stream takes the WAHA key only in the address (`/ws?x-api-key=…`): the app never logs that address, and access logs for WAHA should stay off.
- **Alert notifications** are on (switched on at the owner's request, migration 004) and can be switched off on the Alerts page. The worker posts alert titles and details to the n8n `outreach-dashboard-alerts` webhook with the same header key. Error messages in alerts are redacted like integration errors.
- **The ingest endpoint** (`/api/ingest/n8n`) and the WhatsApp send gate (`/api/ingest/waha-gate`) are both disabled unless `INGEST_KEY` is set, and both reject any request without that key (constant-time comparison). The gate is called by n8n, not the browser — see [WHATSAPP.md](WHATSAPP.md#the-send-gate).
- **Uploaded WhatsApp template media** is served at a public, unauthenticated URL (`/api/whatsapp/media/{random id}`) because WAHA must be able to fetch it and cannot present a login cookie. The id is an unguessable UUID; nothing about the media besides its bytes and filename is exposed. This mirrors the existing n8n workflows, which already point WAHA at a public image URL on `rohitkumarseo.com`.

## Mail and WhatsApp safety

- **The only messages the dashboard sends on its own are a reply you write and click Send on, in the email inbox or the WhatsApp inbox.** Outreach and follow-ups stay in your approved n8n/WAHA workflows. There is no bulk, scheduled or automatic sending. Alert emails come from the n8n workflow "Outreach Dashboard — Alerts".
- **Reply safety** (`src/lib/mail/reply.ts`):
  - Sent through the Hostinger Email API with the server-side token; the browser never sees a credential.
  - The sender must be a connected mailbox (Hostinger API, last sync OK) that holds a copy of the conversation, so the reply stays in the thread. Other mailboxes are listed but disabled, with the reason.
  - At most 5 recipients, plain text, 20,000 characters, no attachments. Hard-bounced addresses are blocked.
  - Every submit carries a one-time key: a double click or a resubmitted form returns the first result instead of sending again. The same text to the same conversation is refused for 10 minutes.
  - The send is never retried automatically. A timeout is recorded as "not confirmed" and confirmed later from the Sent-folder copy.
  - Every attempt (sent, refused or unconfirmed) is stored in `mail_replies` and written to the audit log.
- **WhatsApp reply safety** (`src/lib/whatsapp/reply.ts`), the same shape as email's:
  - Sent through WAHA's API with the server-side `WAHA_API_KEY`; the browser never sees it.
  - The sending account must be the WAHA session that actually holds the chat, and it must be connected (`WORKING`) right now.
  - One text message, no media, no attachments. A number marked unsubscribed/do-not-contact is blocked.
  - A one-time key prevents a double send; the same text to the same chat is refused for 10 minutes.
  - Every attempt is stored in `wa_replies` and written to the audit log.
- **Private WhatsApp chats**: a person who writes to a connected number and is not a lead is stored until you decide (see [WHATSAPP.md](WHATSAPP.md#new-people)). "Not a lead" deletes the messages after a day and keeps only the number and name, so the chat stays out. Undecided chats are deleted after 30 days. The switch per account turns this off. Texts, names and numbers are never written to the log.
- **Removed people** ("Not a lead"): the address, number, Instagram name or chat id is kept in `removed_people` so the person stays out; nothing leaves the server. "Bring back" deletes it. Each removal and return is in the audit log by lead number, without names or addresses.
- **WhatsApp campaign controls** (pause, daily cap, send window) are enforced by n8n calling the dashboard, not the other way round — see [WHATSAPP.md](WHATSAPP.md#the-send-gate) for exactly what that changed in the three send workflows and how to roll it back.
- **Suspension leads**: approving, holding back, taking over and the on/off switch change one row of one sheet tab, through one n8n webhook with the bridge key. n8n checks every change against the row first and the webhook cannot send a message. Every press is in the audit log by lead number. See [SUSPENSION.md](SUSPENSION.md).
- **Limits and alerts never change sending on their own.** A WhatsApp campaign's pause/cap/window is the one exception, and only once you set `INGEST_KEY` — see above. Email sending limits and alerts still never pause workflows, edit sheets or stop follow-ups.
- **Mailbox access is otherwise read-only.**
  - IMAP uses `EXAMINE` and `BODY.PEEK`.
  - The Hostinger Email API is read with GET. The only writes are sending a reply (the API also flags the answered message `\Answered`) and, if reading a body ever marks an unread message read, putting the unread flag back.
  - Messages are never moved or deleted. Read/unread and snooze in the inbox are dashboard-only.
  - Hostinger's `/text` endpoint marks messages read, so the dashboard never calls it. It reads the raw source instead and checks the flag afterwards; if restoring ever fails, unread messages are only loaded after a warning.
- **Email bodies are shown in a sandboxed iframe.** Scripts, forms and remote images are blocked, so opening a message cannot trigger a tracking pixel.

## Ready replies

The one line and the ready reply are written by an AI model that n8n calls with your own OpenAI account.

- **What is sent:** the last few messages of a lead that needs you, the business category and city, how long they waited, your sign-off name and the text under Set-up → Ready replies. Nothing is sent for anyone else, and nothing at all when the AI is switched off.
- **What is taken out first:** phone numbers, email addresses, links, the business name and the contact's name, wherever the app knows them. A name the app does not know can still be in the text. Voice notes and pictures are never sent.
- **What comes back is checked:** a reply with a price, percentage, link, email address or phone number that is neither in the chat nor in your own text is thrown away, and so is a promise of results. The app then shows its built-in reply.
- **It never sends.** The writer has no way to send a message. The text sits in the reply box until you press the button.
- **Limits:** 100 leads a day by itself, 200 including "Write another". When the AI fails it waits 10 minutes and shows built-in replies until it is back.

## Findings to act on

These were found while inspecting the existing setup. None of them was changed by this project.

1. **The repository is public.**
   - It holds no secrets. It does describe your campaigns, mailbox addresses and n8n workflow IDs.
   - Consider making it private. If you do, switch the compose `build:` to a pre-built image.
2. **The WAHA API key is written directly into three n8n workflows**, and it is visible in the WAHA project environment. The same three workflows now also carry the dashboard's `INGEST_KEY` inline (the "Check Send Allowed" node added 30 Sep 2026, see [WHATSAPP.md](WHATSAPP.md#the-send-gate)), for the same reason: n8n's MCP tools cannot create a Header Auth credential.
   - Move both to n8n credentials.
   - Rotate the WAHA key after the dashboard has its own copy; rotate `INGEST_KEY` (in both the dashboard's environment and the three workflows) if it is ever exposed.
3. **The "Outreach Metrics Read API" webhook in n8n has no authentication.** Add Header Auth or deactivate it.
4. **The Hostinger API token used for automation can read every Docker project's environment**, including other apps' payment keys and passwords. Treat that token as a master key, and rotate it if it has been shared.
5. **The SEO dispatcher's HTTP node uses "never error".** An API error can be written back to the sheet as "Sent". The dashboard counts a send as accepted only when the recorded response shows success.
