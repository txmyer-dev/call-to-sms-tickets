// Runs after the webhook has already been answered, so a slow or failing
// send never delays the caller. Never throws: a failure is recorded in the
// outbox instead, so the ticket changes from the Engine are still saved.

const env = (k, d = '') => { try { return $env[k] ?? d; } catch { return d; } };
const out = $('Engine').first().json;
const s = $getWorkflowStaticData('global');
s.outbox ??= [];

for (const m of out.outbound || []) {
  const entry = { at: new Date().toISOString(), to: m.to, body: m.body, sent: false };
  if (out.live) {
    try {
      const sid = env('TWILIO_ACCOUNT_SID');
      const form = new URLSearchParams({ To: m.to, Body: m.body });
      const svc = env('TWILIO_MESSAGING_SERVICE_SID');
      if (svc) form.set('MessagingServiceSid', svc); else form.set('From', env('TWILIO_FROM_NUMBER'));
      const r = await this.helpers.httpRequest({
        method: 'POST',
        url: `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
        auth: { username: sid, password: env('TWILIO_AUTH_TOKEN') },
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
        json: true,
      });
      entry.sent = true;
      entry.sid = r?.sid;
    } catch (e) {
      entry.error = String(e.message || e).slice(0, 300);
    }
  }
  s.outbox.push(entry);
}

if (out.ntfyUrl) {
  for (const a of out.alerts || []) {
    try {
      await this.helpers.httpRequest({
        method: 'POST', url: out.ntfyUrl, body: a.message,
        headers: { Title: a.title, Click: a.url, Tags: 'ticket' },
      });
    } catch { /* alerts are best-effort */ }
  }
}

s.outbox = s.outbox.slice(-200);
return [{ json: { sent: (out.outbound || []).length, alerts: (out.alerts || []).length } }];
