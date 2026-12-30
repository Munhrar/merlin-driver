// Teste isolado do MerlinCf.exe (sem Electron): cria placeholders, hidrata via provider,
// serve os bytes de uma "nuvem" falsa por FETCH, mede OnDiskDataSize e testa PIN/HYDRATE/DELETE.
// Uso: node scripts/test-helper.mjs
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const helper = join(repo, 'build', 'MerlinCf.exe');
const root = join(tmpdir(), 'merlin-helper-test-root');
const cloud = join(tmpdir(), 'merlin-helper-cloud');

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeCloud() {
  mkdirSync(cloud, { recursive: true });
  const files = {
    'Docs/nota.bin': 5 * 1024 * 1024,
    'raiz.bin': 300000,
  };
  for (const [rel, size] of Object.entries(files)) {
    const p = join(cloud, rel);
    mkdirSync(dirname(p), { recursive: true });
    const buf = Buffer.alloc(size);
    for (let i = 0; i < size; i++) buf[i] = (i * 31 + 7) & 0xff;
    writeFileSync(p, buf);
  }
}

async function main() {
  if (!existsSync(helper)) throw new Error('compile antes: npm run build:native');
  if (existsSync(root)) {
    // limpa apenas se nao houver sync root registrado; tenta remover
    rmSync(root, { recursive: true, force: true });
  }
  mkdirSync(root, { recursive: true });
  makeCloud();

  const child = spawn(helper, ['--root', root], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  child.stderr.on('data', (d) => process.stderr.write('[helper stderr] ' + d));
  child.on('exit', (code, sig) => console.log(`[helper exit] code=${code} sig=${sig}`));

  let nextId = 1;
  const pending = new Map();
  const log = [];

  function send(line) {
    if (!child.stdin.destroyed) child.stdin.write(line + '\n');
  }
  function cmd(line) {
    const id = nextId++;
    return new Promise((resolveP, rejectP) => {
      pending.set(id, { resolveP, rejectP });
      const parts = line.split(' ');
      parts.splice(1, 0, String(id));
      send(parts.join(' '));
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          rejectP(new Error('timeout cmd ' + line));
        }
      }, 60000);
    });
  }

  async function serveFetch(fid, rel, off, len) {
    const src = join(cloud, rel);
    if (!existsSync(src)) {
      send(`FAIL ${fid} ${b64('sem arquivo na nuvem: ' + rel)}`);
      return;
    }
    const buf = readFileSync(src);
    const end = Math.min(buf.length, off + len);
    const CH = 128 * 1024;
    for (let p = off; p < end; p += CH) {
      send(`DATA ${fid} ${buf.subarray(p, Math.min(end, p + CH)).toString('base64')}`);
    }
    send(`END ${fid}`);
  }

  const ready = new Promise((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error('helper nao emitiu READY')), 15000);
    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      if (line.startsWith('LOG ') || line.startsWith('FETCH ') || line.startsWith('PROGRESS ') ||
          line.startsWith('FETCHED ') || line.startsWith('CANCEL ') || line.startsWith('READY') || line.startsWith('FATAL')) {
        console.log('[helper]', line.startsWith('LOG ') ? Buffer.from(line.slice(4), 'base64').toString('utf8') : line);
      }
      if (line.startsWith('READY')) {
        clearTimeout(timer);
        resolveReady(line);
        return;
      }
      if (line.startsWith('FATAL')) {
        clearTimeout(timer);
        rejectReady(new Error('FATAL: ' + Buffer.from(line.split(' ')[1] || '', 'base64').toString('utf8')));
        return;
      }
      if (line.startsWith('FETCH ')) {
        const [, id, relB64, offS, lenS] = line.split(' ');
        serveFetch(Number(id), Buffer.from(relB64, 'base64').toString('utf8'), Number(offS), Number(lenS)).catch((e) => {
          console.error('serveFetch erro', e);
          send(`FAIL ${id} ${b64(String(e.message || e))}`);
        });
      }
      if (line.startsWith('OK ')) {
        const [, id, ...rest] = line.split(' ');
        const p = pending.get(Number(id));
        if (p) { pending.delete(Number(id)); p.resolveP(rest); }
      }
      if (line.startsWith('ERR ')) {
        const [, id, msgB64] = line.split(' ');
        const p = pending.get(Number(id));
        if (p) {
          pending.delete(Number(id));
          p.rejectP(new Error(Buffer.from(msgB64 || '', 'base64').toString('utf8')));
        }
      }
    });
  });

  await ready;
  console.log('READY ok');

  const now = Math.floor(Date.now() / 1000);
  const items = [
    { rel: 'Docs', size: 0, dir: 1 },
    { rel: 'Docs/nota.bin', size: 5 * 1024 * 1024, dir: 0 },
    { rel: 'raiz.bin', size: 300000, dir: 0 },
  ];
  const createId = nextId++;
  const createPromise = new Promise((res, rej) => {
    pending.set(createId, { resolveP: res, rejectP: rej });
    setTimeout(() => { if (pending.has(createId)) { pending.delete(createId); rej(new Error('timeout create')); } }, 30000);
  });
  send(`CREATE ${createId} ${items.length}`);
  for (const it of items) send(`${b64(it.rel)} ${it.size} ${it.dir} ${now}`);
  console.log('create:', await createPromise);

  const stat = async (rel) => (await cmd(`STAT ${b64(rel)}`)).map(Number);
  console.log('stat Docs/nota.bin (esperado ondisk 0):', await stat('Docs/nota.bin'));
  console.log('stat raiz.bin (esperado ondisk 0):', await stat('raiz.bin'));

  console.log('--- lendo raiz.bin (300000 bytes, hidratacao completa) ---');
  const data = await readFile(join(root, 'raiz.bin'));
  const expect = readFileSync(join(cloud, 'raiz.bin'));
  console.log('raiz.bin lido:', data.length, 'sha igual:', sha(data) === sha(expect));
  console.log('stat raiz.bin depois:', await stat('raiz.bin'));

  console.log('--- PIN em Docs/nota.bin ---');
  console.log('pin:', await cmd(`PIN ${b64('Docs/nota.bin')} 1`).catch((e) => 'ERR ' + e.message));
  console.log('stat Docs/nota.bin:', await stat('Docs/nota.bin'));

  console.log('--- HYDRATE em Docs/nota.bin ---');
  const timer = setInterval(async () => {
    try { console.log('  stat durante hydrate:', await stat('Docs/nota.bin')); } catch {}
  }, 700);
  try {
    const r = await cmd(`HYDRATE ${b64('Docs/nota.bin')}`);
    console.log('hydrate:', r);
  } catch (e) {
    console.log('hydrate erro:', e.message);
  }
  // espera hidratar ate 5 MiB
  let st;
  for (let i = 0; i < 30; i++) {
    st = await stat('Docs/nota.bin');
    if (st[0] >= 5 * 1024 * 1024) break;
    await sleep(300);
  }
  clearInterval(timer);
  console.log('stat final Docs/nota.bin:', st);
  const nota = await readFile(join(root, 'Docs', 'nota.bin'));
  console.log('nota lida:', nota.length, 'conteudo ok:', Buffer.compare(nota, readFileSync(join(cloud, 'Docs/nota.bin'))) === 0);

  console.log('--- DEHYDRATE Docs/nota.bin (fixado: plataforma deve recusar) ---');
  try {
    console.log('dehydrate fixado:', await cmd(`DEHYDRATE ${b64('Docs/nota.bin')}`));
  } catch (e) {
    console.log('dehydrate fixado recusado (esperado):', e.message);
  }
  console.log('unpin:', await cmd(`PIN ${b64('Docs/nota.bin')} 2`));
  console.log('dehydrate:', await cmd(`DEHYDRATE ${b64('Docs/nota.bin')}`));
  console.log('stat depois:', await stat('Docs/nota.bin'));

  console.log('--- DELETE raiz.bin ---');
  console.log('delete:', await cmd(`DELETE ${b64('raiz.bin')}`));
  console.log('existe raiz.bin?', existsSync(join(root, 'raiz.bin')));

  send('QUIT');
  await sleep(500);
  try { child.kill(); } catch {}
}

main().catch((e) => {
  console.error('FALHOU:', e);
  process.exit(1);
});

