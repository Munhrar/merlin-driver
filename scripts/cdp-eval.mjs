// Executa JS na pagina do Merlin Driver em dev via Chrome DevTools Protocol.
// Uso: node scripts/cdp-eval.mjs "<expressao js>" [porta]
const expr = process.argv[2];
const port = Number(process.argv[3] || 9222);
if (!expr) {
  console.error('uso: node scripts/cdp-eval.mjs "<js>" [porta]');
  process.exit(2);
}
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
function send(method, params) {
  const mid = ++id;
  return new Promise((res) => {
    pending.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
}
const r = await send('Runtime.evaluate', {
  expression: `(async () => { ${expr} })()`,
  awaitPromise: true,
  returnByValue: true,
});
if (r.result?.exceptionDetails) {
  console.error('EXCEPTION:', r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
  process.exitCode = 1;
} else {
  const v = r.result?.result?.value;
  console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2));
}
ws.close();
