// Teste da autoatualizacao silenciosa (sem Electron/Telegram/Windows).
// Compila src/main/update.ts com esbuild e exercita a decisao de atualizar/adiar,
// as protecoes de dados do usuario e o script PowerShell do launcher.
// Uso: node scripts/test-update.mjs
import { build } from 'esbuild';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const outDir = mkdtempSync(join(tmpdir(), 'merlin-update-test-'));

await build({
  entryPoints: [join(repo, 'src/main/update.ts')],
  outdir: outDir,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  logLevel: 'silent',
});

const {
  decideAutoUpdate, isProtectedUserPath, isSafeTempInstallerPath, buildWindowsInstallerScript,
} = await import(pathToFileURL(join(outDir, 'update.js')).href);

let failures = 0;
function check(label, cond) {
  if (cond) console.log('ok   -', label);
  else {
    failures++;
    console.error('FALHA-', label);
  }
}

const base = {
  enabled: true, loggedIn: true, packaged: true, available: true, ready: false,
  busyTransfer: false, phase: 'idle', postponedUntil: 0,
  failedVersion: '', failedAt: 0, version: '1.3.1', now: 1_000_000_000,
};
check('decisao: versao nova -> baixar em segundo plano', decideAutoUpdate(base).action === 'download');
check('decisao: baixado e livre -> instalar', decideAutoUpdate({ ...base, ready: true }).action === 'install');
check('decisao: transferencia ativa -> adiar instalacao', decideAutoUpdate({ ...base, ready: true, busyTransfer: true }).action === 'defer');
check('decisao: desligada -> nao faz nada', decideAutoUpdate({ ...base, enabled: false }).action === 'disabled');
check('decisao: sem versao nova -> nada', decideAutoUpdate({ ...base, available: false }).action === 'none');
check('decisao: adiado pelo usuario -> defer', decideAutoUpdate({ ...base, ready: true, postponedUntil: base.now + 60000 }).action === 'defer');
check(
  'decisao: falha recente da mesma versao -> anti-loop 24h',
  decideAutoUpdate({ ...base, ready: true, failedVersion: '1.3.1', failedAt: base.now - 1000 }).action === 'defer',
);
check(
  'decisao: falha antiga (>24h) -> tenta de novo',
  decideAutoUpdate({ ...base, ready: true, failedVersion: '1.3.1', failedAt: base.now - 25 * 3600 * 1000 }).action === 'install',
);
check('decisao: ja baixando -> espera', decideAutoUpdate({ ...base, phase: 'downloading' }).action === 'wait');
check('decisao: aguardando fechamento -> espera', decideAutoUpdate({ ...base, ready: true, phase: 'waiting-close' }).action === 'wait');

const userData = 'C:\\Users\\Daniel\\AppData\\Roaming\\Merlin Driver';
const root = 'F:\\Merlin Driver';
check('protecao: session.bin protegido', isProtectedUserPath(userData + '\\session.bin', userData, root));
check('protecao: settings.json protegido', isProtectedUserPath(userData + '\\settings.json', userData, root));
check('protecao: index.db protegido', isProtectedUserPath(userData + '\\index.db', userData, root));
check('protecao: pasta de placeholders protegida', isProtectedUserPath(root + '\\Fotos\\a.jpg', userData, root));
check('protecao: pasta de instalacao nao e dado do usuario', !isProtectedUserPath('C:\\Users\\Daniel\\AppData\\Local\\Programs\\Merlin Driver\\Merlin Driver.exe', userData, root));
check('temporario: instalador em updates/ e seguro', isSafeTempInstallerPath(userData + '\\updates\\MerlinDriver-Setup-1.3.1.exe', userData));
check('temporario: fora de updates/ e recusado', !isSafeTempInstallerPath('C:\\Temp\\MerlinDriver-Setup-1.3.1.exe', userData));
check('temporario: nome fora do padrao e recusado', !isSafeTempInstallerPath(userData + '\\updates\\outro.exe', userData));

const script = buildWindowsInstallerScript({
  installer: userData + '\\updates\\MerlinDriver-Setup-1.3.1.exe',
  kind: 'nsis',
  version: '1.3.1',
  appExe: 'C:\\Users\\Daniel\\AppData\\Local\\Programs\\Merlin Driver\\Merlin Driver.exe',
  pid: 4242,
  userDataDir: userData,
  rootPath: root,
  background: true,
});
check('script: espera o fechamento gracioso do PID', script.includes('WaitForExit(20000)'));
check('script: forca somente processos do proprio Merlin', script.includes('MerlinCf.exe') && script.includes('ownExes'));
check('script: NSIS silencioso /S', script.includes("'/S'"));
check('script: sucesso exige exit code 0/3010/1641', script.includes('$exitCode -eq 0') && script.includes('3010'));
check('script: grava update-result.json', script.includes('update-result.json'));
check('script: reabre em segundo plano', script.includes("'--background'"));
check('script: duplicada so em pasta diferente e nao protegida', script.includes('Protected $loc') && script.includes('Inside $loc $appDir'));
check('script: nunca apaga session/settings/index', !/Remove-Item[^;]*(session\.bin|settings\.json|index\.db)/.test(script));
check('script: so apaga o instalador temporario', script.includes("Join-Path $userData 'updates'") && !script.includes('Remove-Item -Recurse'));

const msiScript = buildWindowsInstallerScript({
  installer: userData + '\\updates\\MerlinDriver-Setup-1.3.1.msi',
  kind: 'msi',
  version: '1.3.1',
  appExe: 'C:\\Users\\Daniel\\AppData\\Local\\Programs\\Merlin Driver\\Merlin Driver.exe',
  pid: 4242,
  userDataDir: userData,
  rootPath: root,
  background: false,
});
check('script MSI: /qn /norestart', msiScript.includes('/qn /norestart'));

let threw = false;
try {
  buildWindowsInstallerScript({
    installer: 'C:\\Temp\\MerlinDriver-Setup-1.3.1.exe', kind: 'nsis', version: '1.3.1',
    appExe: 'C:\\App\\Merlin Driver.exe', pid: 1, userDataDir: userData, rootPath: root, background: false,
  });
} catch {
  threw = true;
}
check('script: recusa instalador fora da pasta temporaria', threw);

const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
check('pacote: NSIS nao apaga dados do usuario ao desinstalar', pkg.build.nsis.deleteAppDataOnUninstall === false);
check('pacote: instalador nao reabre copia duplicada', pkg.build.nsis.runAfterFinish === false && pkg.build.msi.runAfterFinish === false);

if (failures) {
  console.error(`\n${failures} falha(s)`);
  process.exit(1);
}
console.log('\nTodos os testes da autoatualizacao passaram.');
