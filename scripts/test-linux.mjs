// Teste da etapa Linux (sem Electron/Telegram): plataforma, manifesto AppImage,
// script de substituicao do AppImage (executado de verdade num diretorio temporario),
// autostart XDG e validacao da pasta raiz.
// Uso: node scripts/test-linux.mjs
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const outDir = mkdtempSync(join(tmpdir(), 'merlin-linux-test-'));

await build({
  entryPoints: [join(repo, 'src/main/update.ts'), join(repo, 'src/main/platform.ts')],
  outdir: outDir,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  logLevel: 'silent',
});

const upd = await import(pathToFileURL(join(outDir, 'update.js')).href);
const plat = await import(pathToFileURL(join(outDir, 'platform.js')).href);

let failures = 0;
function check(label, cond) {
  if (cond) console.log('ok   -', label);
  else { failures++; console.error('FALHA-', label); }
}

// nomes de instalador por sistema
check('nome AppImage reconhecido', upd.parseInstallerName('MerlinDriver-1.3.2.AppImage')?.kind === 'appimage');
check('nome .deb reconhecido', upd.parseInstallerName('MerlinDriver-1.3.2.deb')?.kind === 'deb');
check('nome Windows continua', upd.parseInstallerName('MerlinDriver-Setup-1.3.2.exe')?.kind === 'nsis');
check('area linux separada', upd.updateFilePath('1.3.2', 'MerlinDriver-1.3.2.AppImage', 'linux') === '.updates/linux/1.3.2/MerlinDriver-1.3.2.AppImage');

// manifesto linux valido; manifesto linux com arquivo windows e recusado
const sha = 'a'.repeat(64);
const man = upd.parseUpdateManifest({
  v: 1, k: 'u', app: 'linux', ver: '1.3.2', at: 1, notes: '',
  files: [{ kind: 'appimage', fid: '0123456789abcdef', name: 'MerlinDriver-1.3.2.AppImage', size: 10, sha256: sha }],
});
check('manifesto linux aceito', !!man && man.app === 'linux');
check('manifesto linux com .exe recusado', !upd.parseUpdateManifest({
  v: 1, k: 'u', app: 'linux', ver: '1.3.2', at: 1, notes: '',
  files: [{ kind: 'nsis', fid: '0123456789abcdef', name: 'MerlinDriver-Setup-1.3.2.exe', size: 10, sha256: sha }],
}));
check('manifesto windows continua aceito', !!upd.parseUpdateManifest({
  v: 1, k: 'u', app: 'windows', ver: '1.3.2', at: 1, notes: '',
  files: [{ kind: 'nsis', fid: '0123456789abcdef', name: 'MerlinDriver-Setup-1.3.2.exe', size: 10, sha256: sha }],
}));

// temporario seguro posix
const userData = '/home/daniel/.config/Merlin Driver';
check('temporario linux em updates/ ok', upd.isSafeTempInstallerPath(userData + '/updates/MerlinDriver-1.3.2.AppImage', userData));
check('temporario linux fora recusado', !upd.isSafeTempInstallerPath('/tmp/MerlinDriver-1.3.2.AppImage', userData));
check('temporario windows continua ok', upd.isSafeTempInstallerPath('C:\\Users\\D\\AppData\\Roaming\\Merlin Driver\\updates\\MerlinDriver-Setup-1.3.2.exe', 'C:\\Users\\D\\AppData\\Roaming\\Merlin Driver'));

// plataforma
check('APPIMAGE detectado', plat.currentAppImagePath({ APPIMAGE: '/home/d/Merlin.AppImage' }) === '/home/d/Merlin.AppImage');
check('sem APPIMAGE = null', plat.currentAppImagePath({}) === null);
check('pasta raiz linux valida', plat.validateLinuxRootPath('/home/daniel/Merlin Driver').ok);
check('pasta de sistema recusada', !plat.validateLinuxRootPath('/etc/merlin').ok);
check('caminho relativo recusado', !plat.validateLinuxRootPath('Merlin Driver').ok);
const desktop = plat.buildAutostartDesktop('/home/daniel/Apps/Merlin Driver.AppImage', '/home/daniel/.config/Merlin Driver/icon.png');
check('autostart XDG com --background', desktop.includes('--background') && desktop.includes('[Desktop Entry]'));

// script de substituicao: executa de verdade com AppImages falsos
const base = mkdtempSync(join(tmpdir(), 'merlin-appimage-'));
const cfg = join(base, '.config', 'Merlin Driver');
const updates = join(cfg, 'updates');
mkdirSync(updates, { recursive: true });
writeFileSync(join(cfg, 'session.bin'), 'login-salvo');
writeFileSync(join(cfg, 'settings.json'), '{}');
const root = join(base, 'Merlin Driver');
mkdirSync(root, { recursive: true });
writeFileSync(join(root, 'arquivo.txt'), 'conteudo');
const current = join(base, 'MerlinDriver.AppImage');
writeFileSync(current, '#!/bin/sh\necho velha\n', { mode: 0o755 });
const installer = join(updates, 'MerlinDriver-1.3.2.AppImage');
writeFileSync(installer, '#!/bin/sh\necho nova > "' + join(base, 'reabriu.txt') + '"\n');
const script = upd.buildLinuxAppImageScript({
  installer, version: '1.3.2', currentAppImage: current, pid: 999999,
  userDataDir: cfg, rootPath: root, background: false,
});
check('script nao toca session.bin', !script.includes('session.bin'));
execFileSync('/bin/sh', ['-c', script], { timeout: 30000 });
// a reabertura e em segundo plano (nohup): espera o marcador
for (let i = 0; i < 50 && !existsSync(join(base, 'reabriu.txt')); i++) {
  execFileSync('/bin/sh', ['-c', 'sleep 0.1']);
}
check('AppImage antigo substituido pela nova', readFileSync(current, 'utf8').includes('echo nova'));
check('novo AppImage executavel', (statSync(current).mode & 0o111) !== 0);
check('download temporario apagado', !existsSync(installer));
check('login salvo preservado', readFileSync(join(cfg, 'session.bin'), 'utf8') === 'login-salvo');
check('pasta sincronizada preservada', readFileSync(join(root, 'arquivo.txt'), 'utf8') === 'conteudo');
check('resultado gravado ok', JSON.parse(readFileSync(join(updates, 'update-result.json'), 'utf8')).ok === true);
check('reabriu a nova versao', existsSync(join(base, 'reabriu.txt')));

// recusas de seguranca
let threw = false;
try {
  upd.buildLinuxAppImageScript({ installer: '/tmp/x.AppImage', version: '1.3.2', currentAppImage: current, pid: 1, userDataDir: cfg, rootPath: root, background: false });
} catch { threw = true; }
check('instalador fora de updates/ recusado', threw);
threw = false;
try {
  upd.buildLinuxAppImageScript({ installer, version: '1.3.2', currentAppImage: join(cfg, 'Merlin.AppImage'), pid: 1, userDataDir: cfg, rootPath: root, background: false });
} catch { threw = true; }
check('AppImage dentro dos dados do usuario recusado', threw);

if (failures) { console.error(`\n${failures} falha(s)`); process.exit(1); }
console.log('\ntest-linux: tudo ok');
