// Testes de regressao de bugs que ja quebraram o app.
// Uso: node scripts/test-regressions.mjs
//
// 1) v1.3.3 janela escura/vazia: createProviders() devolve uma LISTA, mas o
//    nucleo guardava direto num campo Map e chamava providers.get() ->
//    TypeError no getState -> state:get rejeitava -> renderer nao exibia
//    nenhuma tela. O build (esbuild) nao faz typecheck, entao este teste
//    confere o padrao no core e o comportamento do registro.
// 2) Limpeza da release/: so instaladores/blockmaps de versoes anteriores.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { cleanRelease, isOldInstallerArtifact, selectOldArtifacts } from './clean-release.mjs';
import { buildReleaseNotes, extractNovidades, summarizeBullet } from './release-notes.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');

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

console.log('\n== Regressao v1.3.3: provedores lista x Map (janela vazia)');
{
  const core = readFileSync(join(repo, 'src/main/core.ts'), 'utf8');
  check(
    'core indexa createProviders num Map (new Map(...map([p.id, p])))',
    /this\.providers = new Map\(\s*createProviders\(/.test(core) &&
      /\.map\(\(p\) => \[p\.id, p\]/.test(core),
  );
  check(
    'core nao guarda a lista direto no campo Map',
    !/this\.providers = createProviders\(/.test(core),
  );

  const outDir = mkdtempSync(join(tmpdir(), 'merlin-regressions-'));
  await build({
    entryPoints: [join(repo, 'src/main/providers/registry.ts')],
    outdir: outDir,
    outExtension: { '.js': '.mjs' },
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    logLevel: 'silent',
  });
  const { createProviders } = await import(pathToFileURL(join(outDir, 'registry.mjs')).href);
  const store = { load: () => null, save: () => {}, clear: () => {} };
  const list = createProviders({}, store, async () => {});
  check('createProviders devolve lista', Array.isArray(list));
  const byId = new Map(list.map((p) => [p.id, p]));
  check('indexado por id, get(google-drive) funciona', byId.get('google-drive')?.id === 'google-drive');
  check('sem config do Google, provedor existe e esta desconectado',
    byId.get('google-drive')?.isConnected() === false);

  const app = readFileSync(join(repo, 'src/renderer/app.ts'), 'utf8');
  const index = readFileSync(join(repo, 'src/renderer/index.html'), 'utf8');
  check('renderer tem tela inicial visivel (boot-view)', index.includes('id="boot-view"'));
  check('refresh mostra erro com tentar de novo (nunca janela vazia)',
    app.includes('renderBootError') && app.includes('boot-retry'));
  check('renderer normaliza estado sem provedores (versao antiga)',
    app.includes('normalizeState'));
}

console.log('\n== Limpeza da release/ (instaladores antigos)');
{
  const cur = '1.3.4';
  const old = [
    'MerlinDriver-Setup-1.3.3.exe',
    'MerlinDriver-Setup-1.3.3.msi',
    'MerlinDriver-Setup-1.3.2.exe.blockmap',
    'MerlinDriver-1.3.3.AppImage',
    'MerlinDriver-1.3.3.deb',
    'MerlinDriver-1.3.3.AppImage.blockmap',
    'MerlinDriver-1.3.3.deb.blockmap',
  ];
  const keep = [
    'MerlinDriver-Setup-1.3.4.exe',
    'MerlinDriver-Setup-1.3.4.msi',
    'MerlinDriver-1.3.4.AppImage',
    'MerlinDriver-1.3.4.deb',
    'MerlinDriver-Setup-1.3.4.exe.blockmap',
    'builder-debug.yml',
    'latest.yml',
    'meu-arquivo.txt',
    'MerlinDriver-Setup.exe',
    'MerlinDriver-Setup-1.3.exe',
    'OutroApp-1.0.0.exe',
    'MerlinDriver-Setup-1.3.3.exe.bak',
    'atualizacao-1.3.3',
    'win-unpacked',
    'linux-unpacked',
  ];
  check('seleciona so artefatos de versoes anteriores',
    JSON.stringify(selectOldArtifacts([...old, ...keep], cur).sort()) ===
      JSON.stringify([...old].sort()));
  check('versao atual nao e antiga', !isOldInstallerArtifact('MerlinDriver-1.3.4.deb', cur));
  check('arquivo do usuario nao e artefato', !isOldInstallerArtifact('meu-arquivo.txt', cur));

  const dir = mkdtempSync(join(tmpdir(), 'merlin-release-'));
  for (const n of [...old, ...keep]) {
    if (n.includes('unpacked') || n.startsWith('atualizacao-')) {
      mkdirSync(join(dir, n));
      writeFileSync(join(dir, n, 'dentro.txt'), 'x');
    } else {
      writeFileSync(join(dir, n), 'x');
    }
  }
  // subpasta com nome de instalador antigo: nunca apagar pasta
  mkdirSync(join(dir, 'MerlinDriver-Setup-1.3.1.exe'));
  const removed = cleanRelease(dir, cur);
  check('cleanRelease remove os antigos', JSON.stringify(removed.sort()) === JSON.stringify([...old].sort()));
  check('cleanRelease mantem atual e arquivos do usuario',
    keep.every((n) => existsSync(join(dir, n))));
  check('cleanRelease nao apaga subpastas',
    existsSync(join(dir, 'MerlinDriver-Setup-1.3.1.exe')) &&
      existsSync(join(dir, 'win-unpacked', 'dentro.txt')));
  check('cleanRelease em pasta inexistente nao quebra',
    cleanRelease(join(dir, 'nao-existe'), cur).length === 0);
}

// 3) Notas da release automatica: extrai as novidades da versao do README.
{
  const readme = [
    '# Merlin Driver',
    '',
    '**Novidades da v1.3.4 — teste**',
    '',
    '- Item novo um.',
    '- Item novo dois.',
    '',
    '**Inclui a v1.3.3 — Google Drive**',
    '',
    '- Item antigo.',
    '',
    '## Recursos',
  ].join('\n');
  const nov = extractNovidades(readme, '1.3.4');
  check('notas: extrai novidades da versao', nov.includes('Item novo um.') && nov.includes('Item novo dois.'));
  check('notas: nao mistura versao anterior', !nov.includes('Item antigo.'));
  check('notas: versao ausente devolve vazio', extractNovidades(readme, '9.9.9') === '');
  const longo = '- **Correção importante:** a v1.3.3 podia abrir com a **janela totalmente escura/vazia** (só o fundo, sem conteúdo). A causa era interna e o detalhe técnico longo não cabe na prévia da release, então some daqui. Veja [o guia](docs/provedores.md).';
  const resumo = summarizeBullet(longo);
  check('notas: bullet resume na primeira frase', resumo.includes('janela totalmente escura/vazia') && !resumo.includes('causa era interna'));
  check('notas: bullet curto e sem link', resumo.length <= 155 && !resumo.includes('docs/provedores.md'));
  const semFrase = summarizeBullet(`- **Item** ${'palavra '.repeat(40)}fim.`);
  check('notas: bullet sem frase trunca com reticencias e fecha negrito',
    semFrase.endsWith('…') && semFrase.length <= 155 && (semFrase.match(/\*\*/g) || []).length % 2 === 0);
  const notes = buildReleaseNotes(readme, '1.3.4');
  check('notas: banner, titulo e 4 downloads',
    notes.includes('banner.png') &&
    notes.includes('## Merlin Driver 1.3.4') &&
    notes.includes('MerlinDriver-Setup-1.3.4.exe') &&
    notes.includes('MerlinDriver-Setup-1.3.4.msi') &&
    notes.includes('MerlinDriver-1.3.4.AppImage') &&
    notes.includes('MerlinDriver-1.3.4.deb'));
}

console.log(`\n${passed} passaram, ${failed} falharam`);
process.exit(failed ? 1 : 0);
