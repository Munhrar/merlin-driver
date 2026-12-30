// Testes dos provedores externos (Google Drive) com fetch mockado.
// Compila os TS de src/main/providers com esbuild para /tmp e roda sem Electron.
// Uso: node scripts/test-providers.mjs

import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const outDir = mkdtempSync(join(tmpdir(), 'merlin-providers-test-'));

await build({
  entryPoints: [
    join(repo, 'src/main/providers/registry.ts'),
    join(repo, 'src/main/providers/oauth.ts'),
  ],
  outdir: outDir,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  logLevel: 'silent',
});

const registry = await import(pathToFileURL(join(outDir, 'registry.mjs')).href);
const oauth = await import(pathToFileURL(join(outDir, 'oauth.mjs')).href);
const { createProviders, createProvider, registerProvider, PROVIDER_CATALOG } = registry;

// ---------------------------------------------------------------------------
// Mini framework
// ---------------------------------------------------------------------------

let passed = 0;
let failed = 0;
function check(name, cond, extra = '') {
  if (cond) {
    passed++;
    console.log(`  ok - ${name}`);
  } else {
    failed++;
    console.log(`  FALHOU - ${name} ${extra}`);
  }
}
async function section(name, fn) {
  console.log(`\n== ${name}`);
  try {
    await fn();
  } catch (err) {
    failed++;
    console.log(`  FALHOU - excecao: ${err?.stack ?? err}`);
  }
}
async function expectReject(name, promise, pattern) {
  try {
    await promise;
    check(name, false, '(nao lancou erro)');
  } catch (err) {
    check(name, pattern.test(String(err?.message ?? err)), `(erro: ${err?.message})`);
  }
}

function memoryTokenStore() {
  const map = new Map();
  return {
    load: (id) => map.get(id) ?? null,
    save: (id, t) => map.set(id, { ...t }),
    clear: (id) => map.delete(id),
    _map: map,
  };
}

function jsonRes(obj, status = 200, headers = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}
function rangeSlice(content, rangeHeader) {
  const m = /bytes=(\d+)-(\d+)/.exec(rangeHeader ?? '');
  if (!m) return { status: 200, body: content };
  const start = Number(m[1]);
  const end = Math.min(Number(m[2]), content.length - 1);
  return {
    status: 206,
    body: content.subarray(start, end + 1),
    headers: { 'content-range': `bytes ${start}-${end}/${content.length}` },
  };
}
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

const workDir = mkdtempSync(join(tmpdir(), 'merlin-providers-files-'));
function makeFile(name, size, seed = 7) {
  const buf = Buffer.alloc(size);
  const pattern = Buffer.alloc(4096);
  for (let i = 0; i < pattern.length; i++) pattern[i] = (i * 31 + seed) % 251;
  for (let off = 0; off < size; off += pattern.length) {
    pattern.copy(buf, off, 0, Math.min(pattern.length, size - off));
  }
  const path = join(workDir, name);
  writeFileSync(path, buf);
  return { path, buf };
}

// Simula o navegador: le a URL de autorizacao e bate no redirect loopback.
function browserSimulator(capture) {
  return async (url) => {
    const u = new URL(url);
    capture.authUrl = u;
    const redirect = u.searchParams.get('redirect_uri');
    const state = u.searchParams.get('state');
    const res = await globalThis.fetch(
      `${redirect}?code=codigo-de-teste&state=${encodeURIComponent(state)}`,
    );
    capture.callbackStatus = res.status;
    await res.text();
  };
}

// ---------------------------------------------------------------------------
// Mock do Google Drive
// ---------------------------------------------------------------------------

class GoogleMock {
  constructor() {
    this.items = new Map();
    this.seq = 0;
    this.changes = [];
    this.sessions = new Map();
    this.refreshCount = 0;
    this.failQuota429 = false;
    this.errorWithToken = false;
    this.lastTokenBody = null;
    this.fetch = this.fetch.bind(this);
  }
  newItem({ name, mimeType, parents = [], content = null }) {
    const id = `g${++this.seq}`;
    const item = {
      id, name, mimeType, parents, content,
      trashed: false, version: 1, modifiedTime: new Date().toISOString(),
    };
    this.items.set(id, item);
    return item;
  }
  itemJson(item) {
    return {
      id: item.id, name: item.name, mimeType: item.mimeType,
      size: String(item.content?.length ?? 0),
      modifiedTime: item.modifiedTime,
      md5Checksum: `md5-${item.id}-${item.version}`,
      sha256Checksum: item.content ? sha256(item.content) : undefined,
      version: String(item.version), trashed: item.trashed, parents: item.parents,
    };
  }
  record(id, removed = false) {
    this.changes.push({ fileId: id, removed });
  }
  authOk(init) {
    const auth = init.headers?.authorization ?? '';
    return auth === 'Bearer g-access-1' || auth === 'Bearer g-access-2';
  }
  async fetch(url, init = {}) {
    const u = new URL(url);
    const method = init.method ?? 'GET';

    if (u.hostname === 'oauth2.googleapis.com') {
      const body = new URLSearchParams(init.body);
      this.lastTokenBody = body;
      if (body.get('grant_type') === 'authorization_code') {
        if (!body.get('code') || (body.get('code_verifier') ?? '').length < 43) {
          return jsonRes({ error: 'invalid_request' }, 400);
        }
        return jsonRes({ access_token: 'g-access-1', refresh_token: 'g-refresh', expires_in: 3600 });
      }
      if (body.get('grant_type') === 'refresh_token') {
        this.refreshCount++;
        return jsonRes({ access_token: 'g-access-2', expires_in: 3600 });
      }
      return jsonRes({ error: 'unsupported_grant_type' }, 400);
    }
    if (u.hostname === 'openidconnect.googleapis.com') {
      return jsonRes({ email: 'daniel@example.com', name: 'Daniel' });
    }
    if (u.hostname === 'upload.example') {
      const sid = u.pathname.split('/').pop();
      const session = this.sessions.get(sid);
      const m = /bytes (\d+)-(\d+)\/(\d+)/.exec(init.headers['content-range']);
      const start = Number(m[1]); const end = Number(m[2]); const total = Number(m[3]);
      session.chunks.set(start, Buffer.from(init.body));
      if (end + 1 < total) {
        return new Response(null, { status: 308, headers: { range: `bytes=0-${end}` } });
      }
      const content = Buffer.concat(
        [...session.chunks.entries()].sort((a, b) => a[0] - b[0]).map(([, b]) => b),
      );
      let item;
      if (session.existingId) {
        item = this.items.get(session.existingId);
        item.content = content; item.version++;
        item.modifiedTime = new Date().toISOString();
      } else {
        item = this.newItem({
          name: session.metadata.name, mimeType: session.metadata.mimeType,
          parents: session.metadata.parents ?? [], content,
        });
      }
      this.record(item.id);
      return jsonRes(this.itemJson(item));
    }

    if (!this.authOk(init)) return jsonRes({ error: { message: 'unauthorized' } }, 401);

    if (u.pathname === '/drive/v3/about') {
      if (this.failQuota429) {
        this.failQuota429 = false;
        return jsonRes({ error: { message: 'rate limited' } }, 429, { 'retry-after': '0' });
      }
      if (this.errorWithToken) {
        this.errorWithToken = false;
        return jsonRes({ error: { message: 'falha com Bearer segredo-que-nao-vaza' } }, 400);
      }
      return jsonRes({ storageQuota: { usage: '12345', limit: '100000000' } });
    }
    if (u.pathname === '/drive/v3/changes/startPageToken') {
      return jsonRes({ startPageToken: `tok-${this.changes.length}` });
    }
    if (u.pathname === '/drive/v3/changes') {
      const m = /^tok-(\d+)$/.exec(u.searchParams.get('pageToken') ?? '');
      if (!m || Number(m[1]) > this.changes.length) {
        return jsonRes({ error: { message: 'invalid page token' } }, 400);
      }
      const slice = this.changes.slice(Number(m[1]));
      return jsonRes({
        newStartPageToken: `tok-${this.changes.length}`,
        changes: slice.map((c) => {
          const item = this.items.get(c.fileId);
          return c.removed || !item
            ? { fileId: c.fileId, removed: true }
            : { fileId: c.fileId, removed: false, file: this.itemJson(item) };
        }),
      });
    }

    const isUpload = u.pathname.startsWith('/upload/drive/v3/files');
    if (isUpload) {
      const existingId = u.pathname.split('/')[5] || null;
      const type = u.searchParams.get('uploadType');
      if (type === 'resumable') {
        const sid = `s${++this.seq}`;
        this.sessions.set(sid, {
          metadata: JSON.parse(init.body), existingId, chunks: new Map(),
        });
        return new Response(null, {
          status: 200, headers: { location: `https://upload.example/g/${sid}` },
        });
      }
      // multipart
      const boundary = /boundary=(.+)$/.exec(init.headers['content-type'])[1];
      const body = Buffer.from(init.body);
      const metaStart = body.indexOf('\r\n\r\n') + 4;
      const metaEnd = body.indexOf(`\r\n--${boundary}`, metaStart);
      const metadata = JSON.parse(body.subarray(metaStart, metaEnd).toString());
      const mediaStart = body.indexOf('\r\n\r\n', metaEnd) + 4;
      const mediaEnd = body.lastIndexOf(`\r\n--${boundary}--`);
      const content = body.subarray(mediaStart, mediaEnd);
      let item;
      if (existingId) {
        item = this.items.get(existingId);
        item.content = Buffer.from(content); item.version++;
        item.modifiedTime = new Date().toISOString();
      } else {
        item = this.newItem({
          name: metadata.name, mimeType: metadata.mimeType,
          parents: metadata.parents ?? [], content: Buffer.from(content),
        });
      }
      this.record(item.id);
      return jsonRes(this.itemJson(item));
    }

    if (u.pathname === '/drive/v3/files' && method === 'GET') {
      const q = u.searchParams.get('q') ?? '';
      const nameM = /name = '((?:\\.|[^'])*)'/.exec(q);
      const parentM = /'((?:\\.|[^'])*)' in parents/.exec(q);
      const unescape = (s) => s.replace(/\\(.)/g, '$1');
      let files = [...this.items.values()];
      if (q.includes('trashed = false')) files = files.filter((i) => !i.trashed);
      if (nameM) files = files.filter((i) => i.name === unescape(nameM[1]));
      if (parentM) files = files.filter((i) => i.parents.includes(unescape(parentM[1])));
      if (q.includes("mimeType = 'application/vnd.google-apps.folder'")) {
        files = files.filter((i) => i.mimeType === 'application/vnd.google-apps.folder');
      }
      if (q.includes("mimeType != 'application/vnd.google-apps.folder'")) {
        files = files.filter((i) => i.mimeType !== 'application/vnd.google-apps.folder');
      }
      return jsonRes({ files: files.map((i) => this.itemJson(i)) });
    }
    if (u.pathname === '/drive/v3/files' && method === 'POST') {
      const metadata = JSON.parse(init.body);
      const item = this.newItem({
        name: metadata.name, mimeType: metadata.mimeType, parents: metadata.parents ?? [],
      });
      return jsonRes({ id: item.id });
    }

    const fileM = /^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
    if (fileM) {
      const item = this.items.get(fileM[1]);
      if (!item) return jsonRes({ error: { message: 'not found' } }, 404);
      if (method === 'GET' && u.searchParams.get('alt') === 'media') {
        const r = rangeSlice(item.content ?? Buffer.alloc(0), init.headers?.range);
        return new Response(r.body, { status: r.status, headers: r.headers ?? {} });
      }
      if (method === 'GET') return jsonRes(this.itemJson(item));
      if (method === 'PATCH') {
        const patch = JSON.parse(init.body);
        if (patch.name !== undefined) item.name = patch.name;
        if (patch.trashed !== undefined) item.trashed = patch.trashed;
        const add = u.searchParams.get('addParents');
        const remove = u.searchParams.get('removeParents');
        if (remove) item.parents = item.parents.filter((p) => !remove.split(',').includes(p));
        if (add && !item.parents.includes(add)) item.parents.push(add);
        item.version++;
        item.modifiedTime = new Date().toISOString();
        this.record(item.id);
        return jsonRes(this.itemJson(item));
      }
      if (method === 'DELETE') {
        this.items.delete(item.id);
        this.record(item.id, true);
        return new Response(null, { status: 204 });
      }
    }
    return jsonRes({ error: { message: `rota nao mockada: ${method} ${url}` } }, 500);
  }
}

// ---------------------------------------------------------------------------
// PKCE
// ---------------------------------------------------------------------------

await section('PKCE helpers', async () => {
  const verifier = oauth.generateCodeVerifier();
  check('verifier com 43+ caracteres', verifier.length >= 43, `(${verifier.length})`);
  check('verifier so usa charset da RFC 7636', /^[A-Za-z0-9\-._~]+$/.test(verifier));
  // S256 = base64url(sha256(verifier)), conferido por caminho independente.
  const knownVerifier = 'dBjftJeZ4CVP-mB92KXuhbUIL1p1r_wW1gFWFOEjXk';
  check(
    'challenge S256 = base64url(sha256(verifier))',
    oauth.computeCodeChallenge(knownVerifier) ===
      createHash('sha256').update(knownVerifier, 'ascii').digest('base64url'),
  );
  const pair = oauth.createPkcePair();
  check('createPkcePair consistente', pair.method === 'S256' &&
    pair.challenge === oauth.computeCodeChallenge(pair.verifier));
  check('state aleatorio', oauth.generateState() !== oauth.generateState());
});

// ---------------------------------------------------------------------------
// Google Drive
// ---------------------------------------------------------------------------

const fullConfig = {
  googleClientId: 'gid', googleClientSecret: 'gsecret',
};

await section('Google Drive', async () => {
  const mock = new GoogleMock();
  const store = memoryTokenStore();
  const capture = {};

  const semCredencial = createProvider('google-drive', {}, store, async () => {}, mock.fetch);
  await expectReject('connect sem credenciais cita os campos que faltam',
    semCredencial.connect(), /googleClientId.*googleClientSecret.*config\.local\.json/s);
  const soId = createProvider('google-drive', { googleClientId: 'x' }, store, async () => {}, mock.fetch);
  await expectReject('connect sem segredo cita googleClientSecret',
    soId.connect(), /googleClientSecret/);

  const drive = createProvider('google-drive', fullConfig, store, browserSimulator(capture), mock.fetch);
  check('id/label', drive.id === 'google-drive' && drive.label === 'Google Drive');
  check('desconectado no inicio', !drive.isConnected() && drive.accountLabel() === '');

  await drive.connect();
  check('conectado apos connect', drive.isConnected());
  check('accountLabel via userinfo', drive.accountLabel() === 'daniel@example.com');
  check('escopo drive.file pedido',
    (capture.authUrl.searchParams.get('scope') ?? '').includes('drive.file'));
  check('PKCE S256 na URL de autorizacao',
    capture.authUrl.searchParams.get('code_challenge_method') === 'S256' &&
    (capture.authUrl.searchParams.get('code_challenge') ?? '').length >= 43);
  check('redirect loopback', (capture.authUrl.searchParams.get('redirect_uri') ?? '')
    .startsWith('http://127.0.0.1:'));
  check('access_type=offline (refresh token)',
    capture.authUrl.searchParams.get('access_type') === 'offline');

  // Token velho (401) -> refresh automatico e repete.
  store.save('google-drive', {
    accessToken: 'stale', refreshToken: 'g-refresh',
    expiresAt: Date.now() + 3600_000, accountLabel: 'daniel@example.com',
  });
  const quota = await drive.quota();
  check('quota', quota.used === 12345 && quota.total === 100000000);
  check('refresh automatico em 401', mock.refreshCount === 1 &&
    store.load('google-drive').accessToken === 'g-access-2' &&
    store.load('google-drive').refreshToken === 'g-refresh');

  mock.failQuota429 = true;
  const quota2 = await drive.quota();
  check('retry em 429 respeitando Retry-After', quota2.used === 12345);

  mock.errorWithToken = true;
  try {
    await drive.quota();
    check('erro nao vaza token', false, '(nao lancou)');
  } catch (err) {
    check('erro nao vaza token', !String(err.message).includes('segredo-que-nao-vaza'));
  }

  const cursor0 = (await drive.changesSince('')).cursor;
  check('changesSince("") devolve cursor sem arquivos', typeof cursor0 === 'string' && cursor0 !== '');

  const small = makeFile('g-pequeno.txt', 11, 3);
  writeFileSync(small.path, 'ola, merlin');
  const smallBuf = Buffer.from('ola, merlin');
  const progressSmall = [];
  const upSmall = await drive.upload(small.path, 'Fotos/pequeno.txt',
    (done, total) => progressSmall.push([done, total]));
  check('upload pequeno (multipart)', upSmall.path === 'Fotos/pequeno.txt' && upSmall.size === 11);
  check('progresso do upload pequeno termina no total',
    progressSmall.at(-1)?.[0] === 11 && progressSmall.at(-1)?.[1] === 11);

  const big = makeFile('g-grande.bin', 17 * 1024 * 1024 + 7, 9);
  const progressBig = [];
  const upBig = await drive.upload(big.path, 'Videos/grande.bin',
    (done, total) => progressBig.push([done, total]));
  check('upload grande (resumivel, chunks de 8 MiB)',
    upBig.size === big.buf.length && progressBig.length >= 4 &&
    progressBig.at(-1)[0] === big.buf.length);

  const listed = await drive.list();
  const byPath = new Map(listed.map((f) => [f.path, f]));
  check('list recursivo com paths relativos',
    byPath.has('Fotos/pequeno.txt') && byPath.has('Videos/grande.bin'));
  const listedSmall = byPath.get('Fotos/pequeno.txt');
  check('list traz rev, sha256 e mtime em segundos',
    !!listedSmall.rev && listedSmall.sha256 === sha256(smallBuf) &&
    listedSmall.mtime > 1_000_000_000 && listedSmall.mtime < 10_000_000_000);

  const pieces = [];
  const start = 8 * 1024 * 1024 - 10;
  await drive.downloadRange(upBig.remoteId, start, 100, (p) => { pieces.push(p); });
  check('downloadRange devolve o trecho exato',
    Buffer.concat(pieces).equals(big.buf.subarray(start, start + 100)));

  let chunks = 0;
  await drive.downloadRange(upBig.remoteId, 0, 1024 * 1024, () => { chunks++; return false; });
  check('downloadRange para quando onChunk retorna false', chunks === 1);

  await drive.rename(upSmall.remoteId, 'renomeado.txt', 'Fotos/pequeno.txt');
  const afterRename = await drive.list();
  check('rename', afterRename.some((f) => f.path === 'Fotos/renomeado.txt'));

  const changes1 = await drive.changesSince(cursor0);
  check('changesSince lista uploads/rename',
    changes1.files.some((f) => f.path === 'Videos/grande.bin') &&
    changes1.files.some((f) => f.path === 'Fotos/renomeado.txt'));

  await drive.trash(upSmall.remoteId);
  check('trash tira da listagem',
    !(await drive.list()).some((f) => f.remoteId === upSmall.remoteId));
  const changes2 = await drive.changesSince(changes1.cursor);
  check('changesSince reporta trashed como removido',
    changes2.deletedRemoteIds.includes(upSmall.remoteId));

  await drive.restore(upSmall.remoteId, 'Docs/renomeado.txt');
  check('restore volta para a pasta do relPath',
    (await drive.list()).some((f) => f.path === 'Docs/renomeado.txt'));

  await drive.deletePermanent(upSmall.remoteId);
  check('deletePermanent exclui de vez',
    !(await drive.list()).some((f) => f.remoteId === upSmall.remoteId) &&
    !mock.items.has(upSmall.remoteId));
  await drive.deletePermanent(upSmall.remoteId);
  check('deletePermanent repetido nao quebra (404 ok)', true);

  const invalidCursor = await drive.changesSince('cursor-invalido');
  check('cursor invalido cai para lista completa com cursor novo',
    invalidCursor.files.some((f) => f.path === 'Videos/grande.bin') &&
    invalidCursor.cursor !== 'cursor-invalido');

  await drive.disconnect();
  check('disconnect apaga so o token local',
    !drive.isConnected() && store.load('google-drive') === null &&
    mock.items.has(upBig.remoteId));
});

// ---------------------------------------------------------------------------
// Registro
// ---------------------------------------------------------------------------

await section('Registro de provedores', async () => {
  check('catalogo tem telegram/google-drive',
    PROVIDER_CATALOG.map((e) => e.id).join(',') === 'telegram,google-drive');
  const googleEntry = PROVIDER_CATALOG.find((e) => e.id === 'google-drive');
  check('catalogo do Google cita os campos de config',
    googleEntry.configFields.join(',') === 'googleClientId,googleClientSecret' &&
    googleEntry.builtin === false);
  check('telegram e builtin no catalogo',
    PROVIDER_CATALOG.find((e) => e.id === 'telegram').builtin === true);

  const store = memoryTokenStore();
  const providers = createProviders(fullConfig, store, async () => {});
  check('createProviders instancia google-drive',
    providers.map((p) => p.id).join(',') === 'google-drive');
  check('createProviders(config, tokenStore) funciona sem openExternal',
    createProviders(fullConfig, store).length === 1);

  let threw = false;
  try {
    createProvider('nao-existe', fullConfig, store, async () => {});
  } catch {
    threw = true;
  }
  check('createProvider com id desconhecido lanca erro', threw);

  registerProvider('fake', () => ({
    id: 'fake', label: 'Fake',
    isConnected: () => false, accountLabel: () => '',
    connect: async () => {}, disconnect: async () => {},
    quota: async () => ({ used: 0, total: null }),
    list: async () => [], changesSince: async () => ({ cursor: '', files: [], deletedRemoteIds: [] }),
    upload: async () => { throw new Error('n/a'); },
    downloadRange: async () => {}, rename: async () => {}, trash: async () => {},
    restore: async () => {}, deletePermanent: async () => {},
  }));
  check('registerProvider abre o registro para novos provedores',
    createProviders(fullConfig, store, async () => {}).map((p) => p.id).join(',') ===
      'google-drive,fake');
});

console.log(`\n${passed} passaram, ${failed} falharam`);
process.exit(failed === 0 ? 0 : 1);
