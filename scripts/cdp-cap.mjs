// Captura screenshot da pagina do Merlin Driver em dev via CDP.
// Uso: node scripts/cdp-cap.mjs <saida.png> [porta]
import { writeFileSync } from 'node:fs';
const out = process.argv[2] || 'shot.png';
const port = Number(process.argv[3] || 9222);
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = list.find((t) => t.type === 'page' && /index\.html/.test(t.url || '')) || list.find((t) => t.type === 'page');
if (!page) {
  console.error('pagina nao encontrada');
  process.exit(1);
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(String(ev.data));
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
});
await new Promise((res, rej) => {
  ws.addEventListener('open', res, { once: true });
  ws.addEventListener('error', rej, { once: true });
});
const mid = ++id;
const resp = await new Promise((res) => {
  pending.set(mid, res);
  ws.send(JSON.stringify({ id: mid, method: 'Page.captureScreenshot', params: { format: 'png' } }));
});
if (!resp.result?.data) {
  console.error('falha na captura', JSON.stringify(resp.error || resp));
  process.exit(1);
}
writeFileSync(out, Buffer.from(resp.result.data, 'base64'));
console.log('shot ->', out);
ws.close();
