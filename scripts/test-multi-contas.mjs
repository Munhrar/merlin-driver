// Testes do multi-contas (v1.4.0) com fakes, sem conta real:
// unicidade (provider,path), colisao com sufixo, roteamento pela pasta-raiz
// sem cruzar conta, migracao do indice v1.3.4 com backup idempotente,
// desconectar so a conta certa, FLOOD_WAIT isolado, Drive extra e Freya.
// Uso: node scripts/test-multi-contas.mjs
import { build } from 'esbuild';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const outDir = mkdtempSync(join(repo, '.multi-test-')); // dentro do repo p/ resolver teleproto
await build({
  entryPoints: [
    join(repo, 'src/main/accounts.ts'),
    join(repo, 'src/main/db.ts'),
    join(repo, 'src/main/telegram-account.ts'),
    join(repo, 'src/main/freya-nuvem-merlin.ts'),
    join(repo, 'src/main/providers/registry.ts'),
  ],
  outdir: outDir, outExtension: { '.js': '.cjs' }, bundle: true,
  platform: 'node', format: 'cjs', target: 'node22', logLevel: 'silent',
  external: ['teleproto'],
});
const { createRequire } = await import('node:module');
const req = createRequire(import.meta.url);
const accounts = req(join(outDir, 'accounts.cjs'));
const { IndexDb } = req(join(outDir, 'db.cjs'));
const { TelegramAccount } = req(join(outDir, 'telegram-account.cjs'));
const freya = req(join(outDir, 'freya-nuvem-merlin.cjs'));
const registry = req(join(outDir, 'providers/registry.cjs'));

let passed = 0, failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  ok - ${name}`); }
  else { failed++; console.log(`  FALHOU - ${name} ${extra}`); }
}

console.log('\n== ids, pastas e roteamento');
{
  const { nextAccountId, telegramFolder, driveFolder, accountForRel, stripAccountFolder, withAccountFolder, uniqueFolder } = accounts;
  check('proximo telegram e telegram-2', nextAccountId('telegram', ['telegram']) === 'telegram-2');
  check('proximo telegram-3', nextAccountId('telegram', ['telegram', 'telegram-2']) === 'telegram-3');
  check('proximo drive e google-drive-2 (id historico preservado)', nextAccountId('google-drive', ['google-drive']) === 'google-drive-2');
  check('pasta telegram com telefone completo, sem mascarar', telegramFolder('+5592999998888') === 'Arquivos do +5592999998888');
  check('pasta drive com e-mail completo, sem mascarar', driveFolder('alguem@exemplo.com') === 'Email alguem@exemplo.com');
  check('pasta repetida ganha sufixo', uniqueFolder('Email a@b.com', ['Email a@b.com']) === 'Email a@b.com (2)');
  const entries = [
    { id: 'telegram', kind: 'telegram', label: '+55111', folder: 'Arquivos do +55111' },
    { id: 'telegram-2', kind: 'telegram', label: '+55222', folder: 'Arquivos do +55222' },
    { id: 'google-drive-2', kind: 'google-drive', label: 'b@exemplo.com', folder: 'Email b@exemplo.com' },
  ];
  check('arquivo na pasta da conta 2 roteia para telegram-2',
    accountForRel('Arquivos do +55222/Fotos/x.jpg', entries)?.id === 'telegram-2');
  check('arquivo na pasta do Drive 2 roteia para google-drive-2',
    accountForRel('Email b@exemplo.com/Documentos/a.pdf', entries)?.id === 'google-drive-2');
  check('categoria da raiz nao e pasta de conta (legado/padrao)',
    accountForRel('Fotos/x.jpg', entries) === null);
  check('strip remove so a pasta da conta', stripAccountFolder('Email b@exemplo.com/Fotos/x.jpg', entries[2]) === 'Fotos/x.jpg');
  check('prefixo em conta extra', withAccountFolder('Fotos/x.jpg', entries[1]) === 'Arquivos do +55222/Fotos/x.jpg');
  check('principal sincronizada mantem layout legado', withAccountFolder('Fotos/x.jpg', entries[0]) === 'Fotos/x.jpg');
  check('prefixo idempotente', withAccountFolder('Arquivos do +55222/Fotos/x.jpg', entries[1]) === 'Arquivos do +55222/Fotos/x.jpg');
}

console.log('\n== indice: unicidade por conta, sufixo e desconectar so a certa');
{
  const dir = mkdtempSync(join(tmpdir(), 'merlin-db-'));
  const db = new IndexDb(join(dir, 'index.db'));
  db.upsertHead({ id: 'a1', path: 'Fotos/x.jpg', provider: 'telegram', size: 10, sha256: '', mtime: 1, parts: 1, headMsgId: 0 });
  const other = db.upsertHead({ id: 'telegram-2:b1', path: 'Fotos/x.jpg', provider: 'telegram-2', size: 20, sha256: '', mtime: 1, parts: 1, headMsgId: 0 });
  check('mesmo caminho em outra conta convive (sem sobrescrever)', other.path === 'Fotos/x.jpg' && db.getFileByPath('Fotos/x.jpg', 'telegram').id === 'a1');
  const clash = db.upsertHead({ id: 'a2', path: 'Fotos/x.jpg', provider: 'telegram', size: 30, sha256: '', mtime: 1, parts: 1, headMsgId: 0 });
  check('colisao na mesma conta ganha sufixo visivel', clash.path === 'Fotos/x (2).jpg', clash.path);
  check('original da mesma conta intacto', db.getFileByPath('Fotos/x.jpg', 'telegram').size === 10);
  const ext = db.upsertExternal({ provider: 'google-drive-2', remoteId: 'r1', path: 'Email b@exemplo.com/Fotos/x.jpg', size: 5, mtime: 1, rev: '1' });
  check('externo com id prefixado pela conta', db.getFileById('google-drive-2:r1')?.path === ext.path);
  const removed = db.removeProviderFiles('telegram-2');
  check('desconectar remove so os registros da conta', removed.length === 1 && !!db.getFileById('a1') && !db.getFileById('telegram-2:b1'));
  db.clearIndex('telegram');
  check('clearIndex de uma conta nao apaga a outra', !db.getFileById('a1') && !!db.getFileById('google-drive-2:r1'));
  db.close();
}

console.log('\n== migracao do indice v1.3.4: backup antes e idempotente');
{
  const { DatabaseSync } = await import('node:sqlite');
  const dir = mkdtempSync(join(tmpdir(), 'merlin-db-legacy-'));
  const file = join(dir, 'index.db');
  const legacy = new DatabaseSync(file);
  legacy.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE files (id TEXT PRIMARY KEY, path TEXT UNIQUE NOT NULL, size INTEGER NOT NULL,
      sha256 TEXT NOT NULL, mtime INTEGER NOT NULL, parts INTEGER NOT NULL,
      complete INTEGER NOT NULL DEFAULT 0, head_msg_id INTEGER NOT NULL DEFAULT 0,
      provider TEXT NOT NULL DEFAULT 'telegram', remote_id TEXT NOT NULL DEFAULT '',
      remote_rev TEXT NOT NULL DEFAULT '', trashed INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE parts (file_id TEXT NOT NULL, idx INTEGER NOT NULL, size INTEGER NOT NULL,
      sha256 TEXT NOT NULL, msg_id INTEGER NOT NULL, doc_id TEXT NOT NULL, access_hash TEXT NOT NULL,
      file_ref TEXT NOT NULL, dc_id INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'doc',
      thumb TEXT NOT NULL DEFAULT '', src TEXT NOT NULL DEFAULT 'main', PRIMARY KEY (file_id, idx));
    INSERT INTO files (id,path,size,sha256,mtime,parts,complete,provider) VALUES ('old1','Fotos/velha.jpg',99,'',1,1,1,'telegram');
    INSERT INTO meta (key,value) VALUES ('cursor','123');`);
  legacy.close();
  const db = new IndexDb(file);
  check('backup index.db.bak-1.3.4 criado antes da migracao', existsSync(file + '.bak-1.3.4'));
  check('registro antigo preservado como conta principal', db.getFileById('old1')?.provider === 'telegram' && db.getFileById('old1')?.size === 99);
  check('cursor da principal preservado', db.getMeta('cursor') === '123');
  const again = db.upsertHead({ id: 'telegram-2:n1', path: 'Fotos/velha.jpg', provider: 'telegram-2', size: 1, sha256: '', mtime: 1, parts: 1, headMsgId: 0 });
  check('apos migrar, mesmo caminho em outra conta entra', again.path === 'Fotos/velha.jpg');
  db.close();
  const db2 = new IndexDb(file); // segunda abertura: idempotente, sem erro nem perda
  check('migracao idempotente na reabertura', !!db2.getFileById('old1') && !!db2.getFileById('telegram-2:n1'));
  db2.close();
}

console.log('\n== FLOOD_WAIT isolado por conta');
{
  const deps = () => ({
    getChannel: () => null, setChannel: () => {}, getIndexChannel: () => null, setIndexChannel: () => {},
    getCursor: () => 0, setCursor: () => {}, getIdxCursor: () => 0, setIdxCursor: () => {},
    loadSession: () => '', saveSession: () => {}, clearSession: () => {},
  });
  const a = new TelegramAccount('telegram', deps());
  const b = new TelegramAccount('telegram-2', deps());
  let tries = 0;
  const order = [];
  const pa = a.call(async () => {
    tries++;
    if (tries === 1) throw Object.assign(new Error('FLOOD_WAIT_1'), { errorMessage: 'FLOOD_WAIT_1' });
    order.push('a');
    return 'a-ok';
  });
  const pb = b.call(async () => { order.push('b'); return 'b-ok'; });
  check('conta B nao espera o FLOOD_WAIT da conta A', (await pb) === 'b-ok' && order[0] === 'b');
  check('conta A tenta de novo apos a espera propria', (await pa) === 'a-ok' && tries === 2);
}

console.log('\n== Drive extra pelo registry (token por conta)');
{
  const store = new Map();
  const tokenStore = { load: (id) => store.get(id) ?? null, save: (id, t) => store.set(id, t), clear: (id) => store.delete(id) };
  const p2 = registry.createProvider('google-drive-2', { googleClientId: 'x' }, tokenStore, async () => {});
  check('google-drive-2 instancia com id proprio', p2.id === 'google-drive-2' && !p2.isConnected());
  let threw = false;
  try { registry.createProvider('desconhecido-9', {}, tokenStore, async () => {}); } catch { threw = true; }
  check('provedor desconhecido continua recusado', threw);
}

console.log('\n== Freya na nuvem: filtro, desligada sem rede, sucesso falso');
{
  check('URL publicada (sem TROCAR)', !freya.FREYA_NUVEM_URL.includes('TROCAR'));
  check('filtro remove telefone/e-mail e pasta de conta',
    freya.limparNomeArquivo('Arquivos do +55 92 99999-8888/Documentos/contrato.pdf') === 'contrato.pdf' &&
    freya.limparNomeArquivo('Email alguem@exemplo.com/Fotos/praia.jpg') === 'praia.jpg');
  let calls = 0;
  const off = freya.criarFreyaNuvemMerlin({ fetchFn: async () => { calls++; throw new Error('rede'); } });
  let rejected = false;
  try { await off.buscaArquivos('contrato', [{ nome: 'contrato.pdf' }]); } catch { rejected = true; }
  check('desligada por padrao: recusa sem tocar a rede', rejected && calls === 0);
  const pedidos = [];
  const on = freya.criarFreyaNuvemMerlin({
    url: 'https://servico-falso.invalid/freya',
    fetchFn: async (url, init) => { pedidos.push(JSON.parse(init.body)); return { ok: true, json: async () => ({ ok: true, resposta: 'Achei contrato.pdf' }) }; },
  });
  on.aceitarAvisoELigar();
  const resp = await on.buscaArquivos('contrato de alguem@exemplo.com', [
    { nome: 'Arquivos do +5592999998888/Documentos/contrato.pdf', categoria: 'Documentos', data: '2026-11-20' },
  ]);
  check('busca responde e nao vaza telefone/e-mail', resp.includes('contrato') &&
    !pedidos[0].texto.includes('99999') && !pedidos[0].texto.includes('@exemplo.com') &&
    pedidos[0].app === 'merlin-driver' && pedidos[0].acao === 'busca-arquivos');
  on.desligar();
  check('desligavel', on.estado().ligada === false);
}

console.log('\n== guardas no nucleo (fonte)');
{
  const core = readFileSync(join(repo, 'src/main/core.ts'), 'utf8');
  check('manifesto de update so da conta principal', core.includes("if (acct.id !== 'telegram') continue;"));
  check('roteamento pela pasta da conta antes do padrao', core.indexOf('accountForRel(normalizeRel(rel)') < core.indexOf('categoryProviders[top]'));
  check('sessao extra em provider-<id>.bin via accountSessionFile', core.includes('accountSessionFile(id)'));
  const config = readFileSync(join(repo, 'src/main/config.ts'), 'utf8');
  check('backup de settings antes da migracao', config.includes("settingsFile() + '.bak-1.3.4'"));
  check('sem OneDrive reintroduzido', !/onedrive/i.test(core.replace(/OneDrive foi removido[^\n]*/g, '')) || core.includes('onedrive') === false);
}

try { (await import('node:fs')).rmSync(outDir, { recursive: true, force: true }); } catch {}
console.log(`\n${passed} passaram, ${failed} falharam`);
process.exit(failed ? 1 : 0);
