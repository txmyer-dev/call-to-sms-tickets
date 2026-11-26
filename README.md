# Call-to-SMS tickets (n8n prototype)

A customer calls with an issue → gets a ticket number and a status link by text → replies (words or photos) attach to the ticket → staff updates text them back.

Built for small service businesses (trades, repair shops, property managers) where a missed or rushed call turns into a lost job. The customer gets a ticket number and a link right away; the owner gets a tidy list instead of a pile of voicemails.

Idea credit: a call-to-SMS responder walkthrough by Jerald Jerkins.

**Status: working prototype, dry run only.** The end-to-end test suite passes against a local n8n; nothing here sends real texts until you set `CTS_LIVE=true`.

## How a call flows

```
business line --(carrier call forwarding)--> Twilio number --> POST /cts/voice
  mobile:   open/reuse ticket, text "Ticket T-1001 opened… [link]", say the number, offer "press 1"
  landline: open/reuse ticket, read the number aloud twice, no text
replies to the text --> POST /cts/sms     notes + photos, REOPEN, STATUS, STOP/START
customer link      --> GET  /cts/t?k=…   mobile status page (token is the only key)
staff              --> POST /cts/update  {ticket, status, note} → customer is texted
staff              --> GET  /cts/list    all tickets + outbox (prototype admin view)
```

Statuses: `open`, `assigned`, `scheduled`, `resolved` (resolved texts offer `REOPEN`).
A repeat caller with an open ticket gets the same ticket again, not a new one.

## Files

| File | What |
|---|---|
| `src/engine.js` | All routing and ticket logic (one n8n Code node) |
| `src/sender.js` | Sends Twilio texts + ntfy alerts *after* the webhook has answered; never throws |
| `build.mjs` | Assembles `workflow.json` from `src/` (`node build.mjs`) |
| `workflow.json` | Importable n8n workflow (generated; don't hand-edit) |
| `test.sh` | End-to-end test with simulated Twilio posts (dry run) |
| `run-local.sh` | Starts a throwaway local n8n with the workflow imported and published |

## Run it locally

```bash
bash run-local.sh      # first run installs nothing; n8n lives in runtime/
bash test.sh           # in another shell
```

## Configuration (env vars on the n8n process)

| Var | Default | Notes |
|---|---|---|
| `CTS_LIVE` | `false` | `false` = texts are written to the outbox, nothing is sent |
| `CTS_BASE_URL` | `http://localhost:5678/webhook` | public webhook base, used in links |
| `CTS_BUSINESS_NAME` | `our team` | spoken and texted |
| `CTS_TICKET_PREFIX` | `T-` | e.g. `ACME-` |
| `CTS_FALLBACK_NUMBER` | — | "press 1" rings this. **Never the forwarded main line** (it loops) |
| `CTS_ADMIN_KEY` | `dev-admin-key` | admin routes refuse the default when live |
| `CTS_LOOKUP` | `false` | Twilio Lookup line type (≈1¢/call) to tell mobile from landline |
| `CTS_NTFY_URL` | — | staff alerts on new tickets/notes, e.g. `https://ntfy.sh/<topic>` |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | — | live sends + lookup |
| `TWILIO_MESSAGING_SERVICE_SID` or `TWILIO_FROM_NUMBER` | — | sender |

n8n 2.x blocks `$env` in Code nodes by default: set `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` (the local runner does), or every value falls back to its default (dry run).

## Going live (not done)

1. Twilio number; set its **Voice** webhook → `<base>/cts/voice` and **Messaging** webhook → `<base>/cts/sms` (POST).
2. **A2P 10DLC** brand + campaign registration before US texts deliver reliably. Start this first.
3. Business forwards its line to the Twilio number (Comcast portal: forward all, or busy/no-answer).
4. Set `CTS_LIVE=true`, real `CTS_ADMIN_KEY`, `CTS_BASE_URL`, `CTS_FALLBACK_NUMBER`.

## Known prototype limits

- Tickets live in n8n workflow static data: fine for a demo, not for production (no concurrency safety, no history). Production needs a real database table.
- No `X-Twilio-Signature` validation yet. Anyone who knows the URLs can post fake calls.
- Status-page tokens use `Math.random` (the n8n sandbox has no `crypto`); fine for a demo, not for production.
- Texts come from the Twilio number, not the business's own number (needs hosted SMS to change).

## License

MIT
