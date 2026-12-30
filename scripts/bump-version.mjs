// Bump sequencial de versao do Merlin Driver.
// Sem argumento: incrementa o patch a partir do version atual do package.json (1.2.3 -> 1.2.4 -> 1.2.5...).
// Com argumento (ex.: "node scripts/bump-version.mjs 2.0.0"): define exatamente essa versao como a
// nova base; os proximos bumps sem argumento continuam a contagem a partir dela (2.0.0 -> 2.0.1...).
// Com o mesmo numero ja vigente, apenas completa/repara os arquivos (idempotente).
// Atualiza package.json, package-lock.json (somente a versao do app), telegram.ts (appVersion),
// o exemplo de instalador em core.ts e as referencias mecanicas no README. O texto de
// "Novidades da vX" do README e manual, por release.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const SEMVER = /^\d+\.\d+\.\d+$/;

function readRel(rel) {
  return readFileSync(join(repo, rel), 'utf8');
}

function writeRel(rel, text) {
  writeFileSync(join(repo, rel), text, 'utf8');
}

// Aplica a primeira ocorrencia de `regex`; erro somente se o padrao nao existir no arquivo.
function replaceOnce(rel, label, regex, make) {
  const before = readRel(rel);
  if (!regex.test(before)) {
    console.error(`ERRO: nao encontrei ${label} em ${rel}.`);
    process.exit(1);
  }
  regex.lastIndex = 0;
  // Funcao de substituicao recebe o array de captura completo (match, grupo1, offset, string).
  const replacement = typeof make === 'function' ? (...cb) => make(cb) : make;
  writeRel(rel, before.replace(regex, replacement));
}

function nextPatch(version) {
  const [major, minor, patch] = version.split('.').map((n) => Number(n));
  return `${major}.${minor}.${patch + 1}`;
}

// Versao atual: package.json e a fonte da verdade.
const pkg = JSON.parse(readRel('package.json'));
const current = String(pkg.version || '');
if (!SEMVER.test(current)) {
  console.error(`ERRO: package.json tem version invalida: "${current}".`);
  process.exit(1);
}

const arg = (process.argv[2] || '').trim();
let target;
let mode;
if (arg) {
  if (!SEMVER.test(arg)) {
    console.error(`ERRO: versao definida invalida: "${arg}". Use o formato MAJOR.MINOR.PATCH (ex.: 2.0.0).`);
    process.exit(1);
  }
  target = arg;
  mode = arg === current ? 'versao ja vigente (completando arquivos)' : 'versao definida pelo usuario (nova base)';
} else {
  target = nextPatch(current);
  mode = 'proximo numero da sequencia (patch + 1)';
}

// 1) package.json: somente o primeiro "version" (o do app).
replaceOnce('package.json', 'a versao do app', /"version"\s*:\s*"[^"]+"/, `"version": "${target}"`);

// 2) package-lock.json: version global (1a ocorrencia) e a do pacote raiz, no bloco `"": { ... }`.
replaceOnce('package-lock.json', 'a versao global', /"version"\s*:\s*"[^"]+"/m, `"version": "${target}"`);
replaceOnce(
  'package-lock.json',
  'a versao do pacote raiz (merlin-driver)',
  /("":\s*\{\s*"name"\s*:\s*"merlin-driver",\s*"version"\s*:\s*)"[^"]+"/,
  (m) => `${m[1]}"${target}"`,
);

// 3) Versao anunciada ao Telegram no login.
replaceOnce('src/main/telegram.ts', 'o appVersion', /appVersion:\s*'[^']+'/, `appVersion: '${target}'`);

// 4) Exemplo(s) de nome de instalador esperado pelo seletor de publicacao (core.ts).
{
  const rel = 'src/main/core.ts';
  const before = readRel(rel);
  // Exclui o instalador fake 9.9.9 do modo dev mock (MERLIN_DEV_UPDATE), que precisa continuar 9.9.9.
  const re = /MerlinDriver-(?:Setup-)?(?!9\.9\.9\.)\d+\.\d+\.\d+\.(exe|msi|AppImage|deb)/g;
  if (!re.test(before)) {
    console.error(`ERRO: nao encontrei o exemplo de instalador em ${rel}.`);
    process.exit(1);
  }
  re.lastIndex = 0;
  writeRel(rel, before.replace(re, (m, ext) => m.includes('-Setup-') ? `MerlinDriver-Setup-${target}.${ext}` : `MerlinDriver-${target}.${ext}`));
}

// 5) README: referencias mecanicas da versao antiga para a nova (texto de novidades e manual).
{
  const rel = 'README.md';
  let text = readRel(rel);
  // Casa qualquer versao nesses trechos mecanicos (nao so a atual), para o README nunca ficar para tras.
  const pairs = [
    [/MerlinDriver-Setup-\d+\.\d+\.\d+\.exe/g, `MerlinDriver-Setup-${target}.exe`],
    [/MerlinDriver-Setup-\d+\.\d+\.\d+\.msi/g, `MerlinDriver-Setup-${target}.msi`],
    [/MerlinDriver-\d+\.\d+\.\d+\.AppImage/g, `MerlinDriver-${target}.AppImage`],
    [/MerlinDriver-\d+\.\d+\.\d+\.deb/g, `MerlinDriver-${target}.deb`],
    [/release\/atualizacao-\d+\.\d+\.\d+\//g, `release/atualizacao-${target}/`],
    [/"ver":"\d+\.\d+\.\d+"/g, `"ver":"${target}"`],
    [/\*\*Escopo da v\d+\.\d+\.\d+:\*\*/g, `**Escopo da v${target}:**`],
    [/Merlin Driver (\d+\.\d+\.\d+)(\*\*)? pelo instalador/g, `Merlin Driver ${target}$2 pelo instalador`],
  ];
  for (const [from, to] of pairs) text = text.replace(from, to);
  writeRel(rel, text);
}

console.log(`Versao anterior: ${current}`);
console.log(`Nova versao:     ${target} (${mode})`);
console.log(`Proxima da vez:  ${nextPatch(target)} (rode "node scripts/bump-version.mjs" de novo, sem argumento)`);
console.log('Arquivos atualizados: package.json, package-lock.json, src/main/telegram.ts, src/main/core.ts, README.md (referencias)');
