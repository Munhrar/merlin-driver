// Teste do painel web local e da escolha de letra da unidade virtual (sem Electron/Telegram).
// Compila src/main/webpanel.ts e src/main/drive.ts com esbuild e exercita o servidor HTTP
// com dependencias falsas: autenticacao por token, lista/busca, Range (streaming),
// download, renomear/lixeira/restaurar/excluir e pickFreeLetter.
// Uso: node scripts/test-webpanel.mjs
import { build } from 'esbuild';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const outDir = mkdtempSync(join(tmpdir(), 'merlin-webpanel-test-'));

await build({
  entryPoints: [join(repo, 'src/main/webpanel.ts'), join(repo, 'src/main/drive.ts')],
  outdir: outDir,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  logLevel: 'silent',
});

const { WebPanel, parseRange } = await import(pathToFileURL(join(outDir, 'webpanel.js')).href);
const { pickFreeLetter } = await import(pathToFileURL(join(outDir, 'drive.js')).href);

let failures = 0;
function check(label, cond) {
  if (cond) console.log('ok   -', label);
  else {
    failures++;
    console.error('FALHA-', label);
  }
}

// ----- pickFreeLetter: primeira letra livre, sem A/B/C, preferida salva reusada -----
check('letra: sem uso -> D', pickFreeLetter(new Set(['C'])) === 'D');
check('letra: D/E ocupadas -> F', pickFreeLetter(new Set(['C', 'D', 'E'])) === 'F');
check('letra: salva livre e reusada', pickFreeLetter(new Set(['C', 'D']), 'M') === 'M');
check('letra: salva ocupada -> primeira livre', pickFreeLetter(new Set(['C', 'D', 'M']), 'M') === 'E');
check('letra: nunca A/B/C', pickFreeLetter(new Set(), 'A') === 'D' && pickFreeLetter(new Set(), 'C') === 'D');
check(
  'letra: tudo ocupado -> null',
  pickFreeLetter(new Set('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''))) === null,
);

// ----- parseRange -----
check('range: bytes=2-5', JSON.stringify(parseRange('bytes=2-5', 10)) === '{"start":2,"end":5}');
check('range: bytes=8-', JSON.stringify(parseRange('bytes=8-', 10)) === '{"start":8,"end":9}');
check('range: bytes=-3', JSON.stringify(parseRange('bytes=-3', 10)) === '{"start":7,"end":9}');
check('range: fora do tamanho -> invalid', parseRange('bytes=10-20', 10) === 'invalid');
check('range: ausente -> null', parseRange(undefined, 10) === null);

// ----- servidor do painel -----
const content = Buffer.from('0123456789'.repeat(100)); // 1000 bytes
let files = [
  { id: 'f1', path: 'Vídeos/filme.mp4', name: 'filme.mp4', folder: 'Vídeos', size: content.length, mtime: 1, trashed: false },
  { id: 'f2', path: 'Lixeira/velho.txt', name: 'velho.txt', folder: 'Lixeira', size: 5, mtime: 1, trashed: true },
];
const calls = [];
const panel = new WebPanel({
  version: '0.0.0-test',
  listFiles: () => files,
  streamRange: async (id, start, end, onChunk) => {
    const slice = content.subarray(start, end + 1);
    for (let o = 0; o < slice.length; o += 128) {
      if (!(await onChunk(slice.subarray(o, o + 128)))) return;
    }
  },
  rename: async (path, newName) => {
    calls.push(['rename', path, newName]);
    return { ok: true, path: path.replace(/[^/]+$/, newName) };
  },
  trash: async (path) => {
    calls.push(['trash', path]);
    return { ok: true, path: 'Lixeira/' + path.split('/').pop() };
  },
  restore: async (path) => {
    calls.push(['restore', path]);
    return { ok: true, path: 'Documentos/velho.txt' };
  },
  deletePermanent: async (path) => {
    calls.push(['delete', path]);
    files = files.filter((f) => f.path !== path);
    return { ok: true };
  },
});

const token = 'token-de-teste-1234567890';
const status = await panel.start({ port: 0, lan: false, token });
check('painel sobe em 127.0.0.1 com porta efemera', status.running && status.port > 0 && status.url.startsWith('http://127.0.0.1:'));
const base = status.url.replace(/\/$/, '');
const auth = { 'x-merlin-token': token };

let res = await fetch(base + '/');
check('pagina do painel responde 200 com identidade Merlin', res.status === 200 && (await res.text()).includes('Merlin'));
res = await fetch(base + '/api/files');
check('API sem token -> 401', res.status === 401);
res = await fetch(base + '/api/files', { headers: { 'x-merlin-token': 'errado' } });
check('API com token errado -> 401', res.status === 401);
res = await fetch(base + '/api/files', { headers: auth });
const list = await res.json();
check('API lista arquivos com token', res.status === 200 && list.files.length === 2);
res = await fetch(base + '/api/files?q=filme', { headers: auth });
check('busca filtra por nome', (await res.json()).files.length === 1);

res = await fetch(base + '/api/stream?id=f1', { headers: { ...auth, range: 'bytes=100-199' } });
const slice = Buffer.from(await res.arrayBuffer());
check(
  'streaming com Range -> 206 e bytes certos',
  res.status === 206 &&
    res.headers.get('content-range') === 'bytes 100-199/1000' &&
    slice.equals(content.subarray(100, 200)),
);
res = await fetch(base + '/api/stream?id=f1', { headers: { ...auth, range: 'bytes=2000-' } });
check('range insatisfazivel -> 416', res.status === 416);
res = await fetch(base + '/api/download?id=f1&token=' + token);
check(
  'download completo com token na URL e attachment',
  res.status === 200 &&
    (res.headers.get('content-disposition') || '').includes('attachment') &&
    Buffer.from(await res.arrayBuffer()).equals(content),
);
res = await fetch(base + '/api/download?id=inexistente', { headers: auth });
check('arquivo inexistente -> 404', res.status === 404);

for (const [route, body] of [
  ['/api/rename', { path: 'Vídeos/filme.mp4', newName: 'filme-novo.mp4' }],
  ['/api/trash', { path: 'Vídeos/filme-novo.mp4' }],
  ['/api/restore', { path: 'Lixeira/velho.txt' }],
  ['/api/delete', { path: 'Lixeira/velho.txt' }],
]) {
  res = await fetch(base + route, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  check('POST ' + route + ' ok', res.status === 200 && (await res.json()).ok === true);
}
check('acoes chegaram as dependencias na ordem', calls.map((c) => c[0]).join(',') === 'rename,trash,restore,delete');
res = await fetch(base + '/api/delete', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ path: 'x' }),
});
check('POST sem token -> 401', res.status === 401);

await panel.stop();
check('painel para', !panel.running);

if (failures) {
  console.error(`\n${failures} falha(s)`);
  process.exit(1);
}
console.log('\nTodos os testes do painel web e da letra da unidade passaram.');
