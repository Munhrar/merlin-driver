// Prepara arquivos que vao embutidos no instalador:
// - config.local.json -> build/config.json (api_id/api_hash)
// - confere se build/MerlinCf.exe e build/icon.ico existem
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const buildDir = join(repo, 'build');
mkdirSync(buildDir, { recursive: true });

const local = join(repo, 'config.local.json');
if (!existsSync(local)) {
  console.error('ERRO: config.local.json nao encontrado.');
  console.error('Crie config.local.json na raiz do projeto com {"api_id": 123456, "api_hash": "..."} (credenciais de https://my.telegram.org).');
  process.exit(1);
}
let cfg;
try {
  cfg = JSON.parse(readFileSync(local, 'utf8'));
} catch (e) {
  console.error('ERRO: config.local.json nao e um JSON valido: ' + e.message);
  process.exit(1);
}
const id = Number(cfg.api_id);
const hash = String(cfg.api_hash || '');
if (!Number.isInteger(id) || id <= 0 || !/^[0-9a-f]{20,64}$/i.test(hash)) {
  console.error('ERRO: config.local.json precisa de api_id numerico e api_hash hexadecimal (32 caracteres).');
  process.exit(1);
}
if (hash.length !== 32) {
  console.warn(`AVISO: api_hash tem ${hash.length} caracteres (o Telegram usa 32). O app sera empacotado, mas o login vai falhar com API_ID_INVALID ate corrigir config.local.json em https://my.telegram.org e gerar o instalador de novo.`);
}
const target = join(buildDir, 'config.json');
const out = { api_id: id, api_hash: hash };
for (const k of ['google_client_id', 'google_client_secret']) {
  if (typeof cfg[k] === 'string' && cfg[k]) out[k] = cfg[k];
}
writeFileSync(target, JSON.stringify(out, null, 2), 'utf8');
console.log(`config ok -> build/config.json (api_id ${String(id).slice(0, 2)}***, api_hash ${hash.length} chars)`);

const linuxOnly = process.argv.includes('--linux');
const helper = join(buildDir, 'MerlinCf.exe');
if (!linuxOnly && !existsSync(helper)) {
  console.log('MerlinCf.exe ausente; compilando...');
  const r = spawnSync(process.execPath, [join(repo, 'scripts', 'build-native.mjs')], { stdio: 'inherit' });
  if (r.status !== 0 || !existsSync(helper)) {
    console.error('ERRO: nao foi possivel compilar MerlinCf.exe');
    process.exit(1);
  }
}
if (linuxOnly) console.log('linux: MerlinCf.exe nao e usado (sem CfAPI); pulando helper Windows.');
else console.log(`helper ok -> build/MerlinCf.exe (${statSync(helper).size} bytes)`);

const brandIcon = join(repo, 'brand', 'merlin-driver-icon-512.png');
if (linuxOnly && existsSync(brandIcon) && !existsSync(join(buildDir, 'icon.png'))) {
  copyFileSync(brandIcon, join(buildDir, 'icon.png'));
}
if (!existsSync(brandIcon) || (!linuxOnly && !existsSync(join(buildDir, 'icon.ico'))) || !existsSync(join(buildDir, 'icon.png'))) {
  console.log('logo ausente; aplicando pacote de marca (merlin-drive-logo-pack.zip)...');
  const r = spawnSync(process.execPath, [join(repo, 'scripts', 'apply-logo.mjs')], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(1);
}
for (const icon of linuxOnly ? ['icon.png'] : ['icon.ico', 'icon.png']) {
  const p = join(buildDir, icon);
  if (!existsSync(p)) {
    console.error(`ERRO: ${icon} nao encontrado em build/ apos aplicar o logo.`);
    process.exit(1);
  }
}
