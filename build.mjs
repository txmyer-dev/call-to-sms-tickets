// Assembles workflow.json from src/*.js so the logic stays readable and diffable.
// Usage: node build.mjs            -> workflow.json (committed, nothing baked)
//        node build.mjs --deploy   -> workflow.deploy.json (gitignored, CTS_* env baked in)
import { readFileSync, writeFileSync } from 'node:fs';

const deploy = process.argv.includes('--deploy');
const read = (f) => readFileSync(new URL(`./src/${f}`, import.meta.url), 'utf8');
// Non-secret config only. Twilio secrets are never baked; they come from n8n's env.
const BAKED_KEYS = ['CTS_BUSINESS_NAME', 'CTS_BASE_URL', 'CTS_TICKET_PREFIX', 'CTS_ADMIN_KEY', 'CTS_FALLBACK_NUMBER', 'CTS_NTFY_URL'];
const baked = deploy ? Object.fromEntries(BAKED_KEYS.filter((k) => process.env[k]).map((k) => [k, process.env[k]])) : {};
const code = (f) => read(f)
  .replace('__CTS_BAKED__', JSON.stringify(baked))
  .replace('__CTS_DEMO_HTML__', JSON.stringify(read('demo.html')));

const routes = [
  ['voice', 'POST', 'Twilio voice webhook (forwarded calls)'],
  ['press', 'POST', 'Voice menu: press 1'],
  ['sms', 'POST', 'Twilio messaging webhook (replies)'],
  ['t', 'GET', 'Ticket status page'],
  ['update', 'POST', 'Staff: update ticket'],
  ['list', 'GET', 'Staff: list tickets'],
  ['demo', 'GET', 'Click-through demo page'],
];

const nodes = routes.map(([route, method, label], i) => ({
  id: `cts-wh-${route}`,
  name: label,
  type: 'n8n-nodes-base.webhook',
  typeVersion: 2,
  position: [0, i * 160],
  webhookId: `c75a0000-0000-4000-8000-00000000000${i}`,
  parameters: { httpMethod: method, path: `cts/${route}`, responseMode: 'responseNode', options: {} },
}));

nodes.push(
  {
    id: 'cts-engine', name: 'Engine', type: 'n8n-nodes-base.code', typeVersion: 2,
    position: [320, 400], parameters: { jsCode: code('engine.js') },
  },
  {
    id: 'cts-respond', name: 'Respond', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1,
    position: [560, 400],
    parameters: {
      respondWith: 'text',
      responseBody: '={{ $json.body }}',
      options: {
        responseCode: '={{ $json.status }}',
        responseHeaders: { entries: [{ name: 'Content-Type', value: '={{ $json.contentType }}' }] },
      },
    },
  },
  {
    id: 'cts-sender', name: 'Send texts + alerts', type: 'n8n-nodes-base.code', typeVersion: 2,
    position: [800, 400], parameters: { jsCode: code('sender.js') },
  },
);

const connections = Object.fromEntries(routes.map(([, , label]) =>
  [label, { main: [[{ node: 'Engine', type: 'main', index: 0 }]] }]));
connections.Engine = { main: [[{ node: 'Respond', type: 'main', index: 0 }]] };
connections.Respond = { main: [[{ node: 'Send texts + alerts', type: 'main', index: 0 }]] };

const workflow = {
  id: 'CallToSmsTickets1',
  name: 'Call-to-SMS tickets (prototype)',
  active: false,
  nodes,
  connections,
  settings: { executionOrder: 'v1', saveDataSuccessExecution: 'all' },
  pinData: {},
};

const outFile = deploy ? './workflow.deploy.json' : './workflow.json';
writeFileSync(new URL(outFile, import.meta.url), JSON.stringify(workflow, null, 2) + '\n');
console.log(`${outFile}: ${nodes.length} nodes${deploy ? `, baked: ${Object.keys(baked).join(', ')}` : ''}`);
