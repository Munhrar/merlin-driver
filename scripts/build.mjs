// Build do app Electron: main, preload e renderer (esbuild) + copia estaticos.
import { build } from 'esbuild';
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const dist = join(repo, 'dist');

// O logo vem do pacote de marca (merlin-drive-logo-pack.zip -> brand/). Se ainda nao foi
// extraido, roda o apply-logo antes de montar o bundle.
const brandIcon = join(repo, 'brand', 'merlin-driver-icon-256.png');
const brandWordmark = join(repo, 'brand', 'merlin-driver-logo-dark.png');
if (!existsSync(brandIcon) && existsSync(join(repo, 'merlin-drive-logo-pack.zip'))) {
  const r = spawnSync(process.execPath, [join(repo, 'scripts', 'apply-logo.mjs')], { stdio: 'inherit' });
  if (r.status !== 0) {
    console.error('ERRO: nao foi possivel aplicar o pacote de logo.');
    process.exit(1);
  }
}
if (!existsSync(brandIcon)) {
  console.error('ERRO: brand/merlin-driver-icon-256.png ausente. Rode "node scripts/apply-logo.mjs".');
  process.exit(1);
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, 'renderer'), { recursive: true });

const common = { logLevel: 'info', sourcemap: false, minify: false };

await build({
  ...common,
  entryPoints: [join(repo, 'src/main/main.ts')],
  outfile: join(dist, 'main.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron', 'teleproto', 'qrcode'],
});

await build({
  ...common,
  entryPoints: [join(repo, 'src/preload/preload.ts')],
  outfile: join(dist, 'preload.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
});

await build({
  ...common,
  entryPoints: [join(repo, 'src/renderer/app.ts')],
  outfile: join(dist, 'renderer/app.js'),
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'chrome130',
});

copyFileSync(join(repo, 'src/renderer/index.html'), join(dist, 'renderer/index.html'));
copyFileSync(join(repo, 'src/renderer/styles.css'), join(dist, 'renderer/styles.css'));
copyFileSync(brandIcon, join(dist, 'renderer/logo-mark.png'));
copyFileSync(brandWordmark, join(dist, 'renderer/logo-wordmark.png'));

console.log('build ok -> dist/');
