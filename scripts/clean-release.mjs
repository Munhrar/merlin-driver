// Limpeza segura da pasta release/ antes de gerar uma nova versao.
//
// Remove SOMENTE instaladores/artefatos de versoes ANTERIORES do Merlin Driver:
//   MerlinDriver-Setup-<versao>.exe / .msi (+ .blockmap)
//   MerlinDriver-<versao>.AppImage / .deb (+ .blockmap)
// Qualquer outro arquivo do usuario na pasta (e subpastas como win-unpacked/,
// linux-unpacked/, atualizacao-<versao>/) fica intacto. Artefatos da versao
// atual tambem ficam: o electron-builder sobrescreve os dele.
//
// Uso: node scripts/clean-release.mjs [pasta] [versaoAtual]
// Sem argumentos: pasta release/ do projeto e a versao do package.json.
// Rodado automaticamente no inicio dos scripts dist/dist:nsis/dist:msi/
// dist:linux/dist:linux:appimage.

import { existsSync, lstatSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ARTIFACT_RE =
  /^MerlinDriver-(?:Setup-)?(\d+\.\d+\.\d+)\.(?:exe|msi|AppImage|deb)(?:\.blockmap)?$/;

/** true se `name` e instalador/blockmap do Merlin de uma versao != atual. */
export function isOldInstallerArtifact(name, currentVersion) {
  const m = ARTIFACT_RE.exec(String(name || ''));
  return !!m && m[1] !== currentVersion;
}

/** Filtra, de uma lista de nomes, os artefatos antigos a remover. */
export function selectOldArtifacts(names, currentVersion) {
  return (names || []).filter((n) => isOldInstallerArtifact(n, currentVersion));
}

/**
 * Apaga os artefatos antigos de `dir` (so arquivos/symlinks na raiz da pasta,
 * nunca subpastas). Devolve a lista de nomes removidos.
 */
export function cleanRelease(dir, currentVersion) {
  if (!existsSync(dir)) return [];
  const removed = [];
  for (const name of selectOldArtifacts(readdirSync(dir), currentVersion)) {
    const full = join(dir, name);
    try {
      if (!lstatSync(full).isFile() && !lstatSync(full).isSymbolicLink()) continue;
      rmSync(full, { force: true });
      removed.push(name);
    } catch {
      // arquivo travado (ex.: instalador aberto): avisa e segue o build
      console.warn(`aviso: nao consegui apagar release/${name} (em uso?)`);
    }
  }
  return removed;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const here = dirname(fileURLToPath(import.meta.url));
  const repo = resolve(here, '..');
  const dir = process.argv[2] ? resolve(process.argv[2]) : join(repo, 'release');
  let version = process.argv[3] || '';
  if (!version) {
    try {
      version = String(JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).version || '');
    } catch {
      version = '';
    }
  }
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    console.error('ERRO: versao atual desconhecida; limpeza da release cancelada por seguranca.');
    process.exit(1);
  }
  const removed = cleanRelease(dir, version);
  for (const name of removed) console.log(`release: removido instalador antigo ${name}`);
  if (!removed.length) console.log('release: nenhum instalador antigo para remover.');
}
