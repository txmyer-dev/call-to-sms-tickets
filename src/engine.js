// Call-to-SMS ticket engine (n8n Code node, "Run once for all items").
// Every webhook feeds this one node; the route is the last segment of the
// webhook URL that fired. Tickets live in workflow static data, which n8n
// persists only for production (active) executions.

// Config: $env when n8n allows it, else values baked in by build.mjs.
const BAKED = __CTS_BAKED__;
const env = (k, d = '') => { try { const v = $env[k]; if (v != null && v !== '') return v; } catch {} return BAKED[k] ?? d; };
const CONFIG = {
  business: env('CTS_BUSINESS_NAME', 'our team'),
  prefix: env('CTS_TICKET_PREFIX', 'T-'),
  baseUrl: env('CTS_BASE_URL', 'http://localhost:5678/webhook').replace(/\/$/, ''),
  fallbackNumber: env('CTS_FALLBACK_NUMBER'),   // "press 1" rings this; never the forwarded main line
  adminKey: env('CTS_ADMIN_KEY', 'dev-admin-key'),
  live: env('CTS_LIVE') === 'true',             // false = texts go to the outbox, nothing is sent
  lookup: env('CTS_LOOKUP') === 'true',         // Twilio Lookup line type (live only)
  ntfyUrl: env('CTS_NTFY_URL'),                 // staff alerts, e.g. https://ntfy.sh/my-topic
};

const DEMO_HTML = __CTS_DEMO_HTML__;

const LABELS = {
  open: 'Open',
  assigned: 'Assigned to a technician',
  scheduled: 'Scheduled',
  resolved: 'Resolved',
};
const CLOSED = new Set(['resolved']);

const req = $input.first().json;
const route = String(req.webhookUrl || '').split('?')[0].split('/').filter(Boolean).pop();
const body = req.body || {};
const query = req.query || {};
const s = $getWorkflowStaticData('global');
s.seq ??= 1000;
s.tickets ??= {};
s.optOut ??= {};
s.outbox ??= [];

const now = () => new Date().toISOString();
const outbound = [];
const alerts = [];

const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const token = () => Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 8)).join('');
const spoken = (t) => String(t.n).split('').join(', ');
const link = (t) => `${CONFIG.baseUrl}/cts/t?k=${t.token}`;

const openTicketFor = (phone) => Object.values(s.tickets)
  .filter((t) => t.phone === phone && !CLOSED.has(t.status))
  .sort((a, b) => b.n - a.n)[0];
const latestTicketFor = (phone) => Object.values(s.tickets)
  .filter((t) => t.phone === phone)
  .sort((a, b) => b.n - a.n)[0];

function log(t, kind, text, extra = {}) {
  t.events.push({ at: now(), kind, text, ...extra });
  t.updatedAt = now();
}

function createTicket(phone, source, firstNote) {
  s.seq += 1;
  const t = {
    id: `${CONFIG.prefix}${s.seq}`, n: s.seq, phone, token: token(),
    status: 'open', source, createdAt: now(), updatedAt: now(), events: [],
  };
  log(t, 'opened', firstNote);
  s.tickets[t.id] = t;
  alerts.push({ title: `New ticket ${t.id}`, message: `${phone} (${source}): ${firstNote}`, url: link(t) });
  return t;
}

function text(to, msg) {
  if (s.optOut[to]) return;
  outbound.push({ to, body: msg });
}

const twiml = (inner) => ({ status: 200, contentType: 'text/xml', body: `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>` });
const json = (status, obj) => ({ status, contentType: 'application/json', body: JSON.stringify(obj, null, 2) });
const isAdmin = () => (query.key || body.key || (req.headers || {})['x-cts-key']) === CONFIG.adminKey
  && !(CONFIG.live && CONFIG.adminKey === 'dev-admin-key');

async function lineType(phone) {
  if (body.LineType) return body.LineType;   // test override
  if (!(CONFIG.live && CONFIG.lookup)) return 'mobile';
  try {
    const r = await this.helpers.httpRequest({
      url: `https://lookups.twilio.com/v2/PhoneNumbers/${encodeURIComponent(phone)}?Fields=line_type_intelligence`,
      auth: { username: env('TWILIO_ACCOUNT_SID'), password: env('TWILIO_AUTH_TOKEN') },
      json: true,
    });
    const type = r?.line_type_intelligence?.type;
    return type === 'landline' || type === 'fixedVoip' ? 'landline' : 'mobile';
  } catch {
    return 'mobile';
  }
}

function pressOne() {
  if (!CONFIG.fallbackNumber) return '';
  return `<Gather numDigits="1" timeout="5" action="${esc(CONFIG.baseUrl)}/cts/press" method="POST"><Say>To talk to someone now, press 1.</Say></Gather>`;
}

function statusPage(t) {
  const rows = t.events.slice().reverse().map((e) =>
    `<li><time>${esc(new Date(e.at).toLocaleString('en-US'))}</time><b>${esc(e.kind)}</b><span>${esc(e.text)}</span>${
      (e.media || []).map((m) => `<a href="${esc(m)}">photo</a>`).join(' ')}</li>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ticket ${esc(t.id)}</title><style>
body{font:16px/1.5 system-ui,sans-serif;margin:0;background:#f6f7f9;color:#1c1f24}
main{max-width:560px;margin:0 auto;padding:24px 16px}
.card{background:#fff;border-radius:12px;padding:20px;box-shadow:0 1px 3px #0001;margin-bottom:16px}
h1{margin:0 0 4px;font-size:22px}.st{display:inline-block;padding:2px 10px;border-radius:99px;background:#e7f0ff;color:#1747a6;font-weight:600}
ul{list-style:none;padding:0;margin:0}li{padding:10px 0;border-top:1px solid #eee;display:grid;gap:2px}
time{color:#6b7280;font-size:13px}p{color:#4b5563}
</style></head><body><main><div class="card"><h1>Ticket ${esc(t.id)}</h1>
<span class="st">${esc(LABELS[t.status] || t.status)}</span>
<p>Reply to our text with details or photos and they'll be added here.</p></div>
<div class="card"><ul>${rows}</ul></div></main></body></html>`;
}

async function handle() {
  switch (route) {
    // Twilio Voice webhook: the forwarded call lands here.
    case 'voice': {
      const phone = body.From;
      if (!phone) return twiml('<Say>Sorry, we could not read your number.</Say><Hangup/>');
      const type = await lineType.call(this, phone);
      let t = openTicketFor(phone);
      const existing = Boolean(t);
      if (t) log(t, 'call', 'Called again');
      else t = createTicket(phone, 'call', 'Opened from a phone call');

      const say = [];
      if (type === 'landline') {
        say.push(existing
          ? `Thanks for calling ${CONFIG.business}. Your ticket number ${spoken(t)} is still open.`
          : `Thanks for calling ${CONFIG.business}. We've opened a ticket for you. Your ticket number is ${spoken(t)}.`);
        say.push(`Again, that's ${spoken(t)}.`);
      } else {
        text(phone, existing
          ? `${CONFIG.business}: your ticket ${t.id} is still open (${LABELS[t.status]}). Track it: ${link(t)}. Reply here to add details or photos.`
          : `${CONFIG.business}: ticket ${t.id} opened. Reply to this text with details or photos. Track it: ${link(t)}`);
        say.push(existing
          ? `Thanks for calling ${CONFIG.business}. Your ticket number ${spoken(t)} is still open. We've texted you the link again.`
          : `Thanks for calling ${CONFIG.business}. We've opened ticket number ${spoken(t)} and texted you a link to track it. Reply to that text with details or photos.`);
      }
      return twiml(`<Say>${esc(say.join(' '))}</Say>${pressOne()}<Say>Goodbye.</Say><Hangup/>`);
    }

    // Gather callback from the voice menu.
    case 'press': {
      if (body.Digits === '1' && CONFIG.fallbackNumber) {
        return twiml(`<Say>Connecting you now.</Say><Dial>${esc(CONFIG.fallbackNumber)}</Dial>`);
      }
      return twiml('<Say>Goodbye.</Say><Hangup/>');
    }

    // Twilio Messaging webhook: replies to our texts.
    case 'sms': {
      const phone = body.From;
      const msg = String(body.Body || '').trim();
      const cmd = msg.toUpperCase();
      const media = Array.from({ length: Number(body.NumMedia || 0) }, (_, i) => body[`MediaUrl${i}`]).filter(Boolean);

      if (['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT'].includes(cmd)) {
        s.optOut[phone] = now();
        return twiml('');   // the carrier/Twilio sends the opt-out confirmation
      }
      if (cmd === 'START' || cmd === 'UNSTOP') {
        delete s.optOut[phone];
        return twiml('');
      }
      if (cmd === 'REOPEN') {
        const t = latestTicketFor(phone);
        if (!t) return twiml(`<Message>We couldn't find a ticket for this number. Reply with what's going on and we'll open one.</Message>`);
        if (!CLOSED.has(t.status)) return twiml(`<Message>Ticket ${esc(t.id)} is already open: ${esc(link(t))}</Message>`);
        t.status = 'open';
        log(t, 'reopened', 'Customer reopened by text');
        alerts.push({ title: `Ticket ${t.id} reopened`, message: phone, url: link(t) });
        return twiml(`<Message>Ticket ${esc(t.id)} reopened. Reply with what's still wrong: ${esc(link(t))}</Message>`);
      }
      if (cmd === 'STATUS') {
        const t = latestTicketFor(phone);
        return twiml(t
          ? `<Message>Ticket ${esc(t.id)}: ${esc(LABELS[t.status])}. ${esc(link(t))}</Message>`
          : `<Message>No ticket found for this number. Reply with what's going on and we'll open one.</Message>`);
      }

      let t = openTicketFor(phone);
      if (!t) {
        t = createTicket(phone, 'text', msg || '(photo)');
        if (media.length) t.events[0].media = media;
        return twiml(`<Message>Thanks. Ticket ${esc(t.id)} opened. Track it: ${esc(link(t))}</Message>`);
      }
      log(t, 'note', msg || '(photo)', media.length ? { media } : {});
      alerts.push({ title: `Note on ${t.id}`, message: msg || `${media.length} photo(s)`, url: link(t) });
      return twiml(`<Message>Added to ticket ${esc(t.id)}${media.length ? ` (${media.length} photo${media.length > 1 ? 's' : ''})` : ''}.</Message>`);
    }

    // Public status page: the unguessable token is the only key.
    case 't': {
      const t = Object.values(s.tickets).find((x) => x.token === query.k);
      if (!t) return { status: 404, contentType: 'text/html', body: '<!doctype html><title>Not found</title><p>Ticket not found.</p>' };
      return { status: 200, contentType: 'text/html', body: statusPage(t) };
    }

    // Staff: change status and/or add a note; the customer is texted.
    case 'update': {
      if (!isAdmin()) return json(401, { error: 'bad key' });
      const t = s.tickets[body.ticket];
      if (!t) return json(404, { error: `no ticket ${body.ticket}` });
      if (body.status && !LABELS[body.status]) return json(400, { error: `status must be one of ${Object.keys(LABELS).join(', ')}` });
      if (body.status) t.status = body.status;
      log(t, body.status || 'note', [body.status && LABELS[body.status], body.note].filter(Boolean).join(': ') || 'Updated');
      const tail = t.status === 'resolved' ? ' Reply REOPEN if it is not fixed.' : '';
      text(t.phone, `${CONFIG.business}: ticket ${t.id} update: ${LABELS[t.status]}.${body.note ? ` ${body.note}` : ''}${tail} ${link(t)}`);
      return json(200, { ok: true, ticket: t });
    }

    // Staff: everything, for the prototype.
    case 'list': {
      if (!isAdmin()) return json(401, { error: 'bad key' });
      return json(200, { live: CONFIG.live, tickets: Object.values(s.tickets), optOut: s.optOut, outbox: s.outbox.slice(-50) });
    }

    // Click-through demo: simulates the phone, the texts and the staff desk.
    case 'demo': {
      if (!isAdmin()) return { status: 401, contentType: 'text/html', body: '<p>Add ?key=…</p>' };
      return { status: 200, contentType: 'text/html', body: DEMO_HTML
        .replaceAll('__BASE__', `${CONFIG.baseUrl}/cts`).replaceAll('__KEY__', esc(query.key || ''))
        .replaceAll('__BIZ__', esc(CONFIG.business)) };
    }

    default:
      return json(404, { error: `unknown route ${route}` });
  }
}

const res = await handle.call(this);
return [{ json: { ...res, outbound, alerts, live: CONFIG.live, ntfyUrl: CONFIG.ntfyUrl } }];
