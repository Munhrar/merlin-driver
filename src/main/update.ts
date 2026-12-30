// Atualizacoes pelo proprio armazenamento do Telegram.
// O instalador mora em uma area reservada do canal (.updates/windows/<versao>/) e fica fora
// da lista de arquivos. Um manifesto JSON (mensagem de texto k:"u") descreve a versao publicada;
// a verificacao le apenas os metadados ja baixados na sincronizacao, sem baixar o instalador
// enquanto nao houver versao mais nova.
import { basename } from 'node:path';

export const UPDATE_AREA = '.updates/windows';
export type UpdateApp = 'windows' | 'linux';
export function updateAreaFor(app: UpdateApp): string {
  return `.updates/${app}`;
}

export type InstallerKind = 'nsis' | 'msi' | 'appimage' | 'deb';

export interface UpdateFileEntry {
  kind: InstallerKind;
  fid: string;
  name: string;
  size: number;
  sha256: string;
}

export interface UpdateManifest {
  v: 1;
  k: 'u';
  app: UpdateApp;
  ver: string;
  at: number;
  notes: string;
  files: UpdateFileEntry[];
}

const RE_VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const RE_SHA = /^[0-9a-f]{64}$/i;
const RE_FID = /^[0-9a-f]{16}$/i;
const RE_INSTALLER_WIN = /^MerlinDriver-Setup-(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\.(exe|msi)$/i;
const RE_INSTALLER_LINUX = /^MerlinDriver-(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\.(AppImage|deb)$/;

export function isInternalPath(rel: string): boolean {
  const first = String(rel || '').replace(/\\/g, '/').split('/')[0] || '';
  return first.startsWith('.');
}

export function isValidVersion(ver: string): boolean {
  return RE_VERSION.test(String(ver || ''));
}

// Compara versoes semanticas simples (major.minor.patch[-pre][+build]).
// Retorna > 0 se a > b, < 0 se a < b, 0 se iguais.
export function compareVersions(a: string, b: string): number {
  const parse = (v: string): { nums: number[]; pre: string } => {
    const clean = String(v || '').trim().replace(/^v/i, '');
    const plus = clean.indexOf('+');
    const noBuild = plus >= 0 ? clean.slice(0, plus) : clean;
    const dash = noBuild.indexOf('-');
    const core = dash >= 0 ? noBuild.slice(0, dash) : noBuild;
    const pre = dash >= 0 ? noBuild.slice(dash + 1) : '';
    const nums = core.split('.').map((x) => {
      const n = Number.parseInt(x, 10);
      return Number.isFinite(n) ? n : 0;
    });
    while (nums.length < 3) nums.push(0);
    return { nums, pre };
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.nums.length, pb.nums.length); i++) {
    const x = pa.nums[i] || 0;
    const y = pb.nums[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  // sem pre-release > com pre-release (1.0.0 > 1.0.0-beta)
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && !pb.pre) return -1;
  if (pa.pre !== pb.pre) return pa.pre < pb.pre ? -1 : 1;
  return 0;
}

export function parseInstallerName(fileName: string): { version: string; kind: InstallerKind; name: string; app: UpdateApp } | null {
  const name = basename(String(fileName || '').replace(/\\/g, '/'));
  const win = RE_INSTALLER_WIN.exec(name);
  if (win) return { version: win[1], kind: win[2].toLowerCase() === 'msi' ? 'msi' : 'nsis', name, app: 'windows' };
  const lin = RE_INSTALLER_LINUX.exec(name);
  if (lin) return { version: lin[1], kind: lin[2] === 'deb' ? 'deb' : 'appimage', name, app: 'linux' };
  return null;
}

// Valida e normaliza o objeto JSON do manifesto (mensagem de texto no canal).
export function parseUpdateManifest(obj: any): UpdateManifest | null {
  if (!obj || typeof obj !== 'object') return null;
  if (Number(obj.v) !== 1 || obj.k !== 'u' || (obj.app !== 'windows' && obj.app !== 'linux')) return null;
  const app = obj.app as UpdateApp;
  const ver = String(obj.ver || '');
  if (!isValidVersion(ver)) return null;
  const at = Number(obj.at);
  const notes = typeof obj.notes === 'string' ? obj.notes.slice(0, 300) : '';
  if (!Array.isArray(obj.files) || !obj.files.length) return null;
  const files: UpdateFileEntry[] = [];
  const seen = new Set<InstallerKind>();
  for (const raw of obj.files) {
    if (!raw || typeof raw !== 'object') return null;
    const kind = raw.kind === 'nsis' || raw.kind === 'msi' || raw.kind === 'appimage' || raw.kind === 'deb' ? raw.kind : null;
    if (!kind || seen.has(kind)) return null;
    const fid = String(raw.fid || '');
    const name = String(raw.name || '');
    const size = Number(raw.size);
    const sha256 = String(raw.sha256 || '');
    if (!RE_FID.test(fid)) return null;
    if (!name || name !== basename(name)) return null;
    if (!Number.isInteger(size) || size <= 0) return null;
    if (!RE_SHA.test(sha256)) return null;
    const parsed = parseInstallerName(name);
    if (!parsed || parsed.version !== ver || parsed.app !== app) return null;
    if (parsed.kind !== kind) return null;
    seen.add(kind);
    files.push({ kind, fid: fid.toLowerCase(), name, size, sha256: sha256.toLowerCase() });
  }
  return {
    v: 1,
    k: 'u',
    app,
    ver,
    at: Number.isFinite(at) ? Math.floor(at) : 0,
    notes,
    files,
  };
}

export function updateFilePath(version: string, fileName: string, app: UpdateApp = 'windows'): string {
  return `${updateAreaFor(app)}/${version}/${basename(fileName)}`;
}

// ---------- autoatualizacao silenciosa: decisao pura (testavel) ----------
export type AutoUpdateAction = 'install' | 'download' | 'defer' | 'wait' | 'disabled' | 'none';
export interface AutoUpdateInput {
  enabled: boolean;
  loggedIn: boolean;
  packaged: boolean;
  available: boolean;
  ready: boolean;
  busyTransfer: boolean;
  phase: string;
  postponedUntil: number;
  failedVersion: string;
  failedAt: number;
  version: string;
  now: number;
}
export function decideAutoUpdate(i: AutoUpdateInput): { action: AutoUpdateAction; reason: string } {
  if (!i.enabled) return { action: 'disabled', reason: 'Autoatualização desligada.' };
  if (!i.available || !i.version) return { action: 'none', reason: 'Sem versão nova.' };
  if (!i.loggedIn) return { action: 'wait', reason: 'Aguardando login no Telegram.' };
  if (!i.packaged) return { action: 'wait', reason: 'Instalação automática só no app instalado.' };
  if (i.phase === 'downloading' || i.phase === 'verifying' || i.phase === 'installing' || i.phase === 'waiting-close') {
    return { action: 'wait', reason: 'Atualização já em andamento.' };
  }
  if (i.postponedUntil > i.now) return { action: 'defer', reason: 'Instalação adiada pelo usuário.' };
  // anti-loop: se o instalador desta versao ja falhou, nao tenta de novo sozinho por 24h
  if (i.failedVersion && i.failedVersion === i.version && i.now - i.failedAt < 24 * 3600 * 1000) {
    return { action: 'defer', reason: 'A instalação desta versão falhou; nova tentativa automática em 24h ou manual no painel.' };
  }
  if (!i.ready) return { action: 'download', reason: 'Baixar em segundo plano.' };
  if (i.busyTransfer) return { action: 'defer', reason: 'Aguardando a transferência atual terminar.' };
  return { action: 'install', reason: 'Pronto para instalar.' };
}

// ---------- protecao de dados do usuario ----------
// A limpeza da versao antiga NUNCA pode tocar %APPDATA% (session.bin/settings.json/index.db)
// nem a pasta de placeholders. So o instalador temporario dentro de <userData>/updates
// pode ser apagado pelo atualizador.
export function normalizeWinPath(p: string): string {
  return String(p || '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
}
export function isPathInside(child: string, parent: string): boolean {
  const c = normalizeWinPath(child);
  const par = normalizeWinPath(parent);
  return !!c && !!par && (c === par || c.startsWith(par + '\\'));
}
export function isProtectedUserPath(p: string, userDataDir: string, rootPath: string | null): boolean {
  if (isPathInside(p, userDataDir)) return true;
  if (rootPath && isPathInside(p, rootPath)) return true;
  const base = basename(String(p || '').replace(/\\/g, '/')).toLowerCase();
  return base === 'session.bin' || base === 'settings.json' || base === 'index.db';
}
export function isSafeTempInstallerPath(p: string, userDataDir: string): boolean {
  if (!parseInstallerName(p)) return false;
  const raw = String(p || '');
  if (raw.startsWith('/')) {
    // Linux: <userData>/updates/<arquivo>, sem sair da pasta temporaria
    const parent = raw.replace(/\/[^/]*$/, '');
    const updatesDir = String(userDataDir || '').replace(/\/+$/, '') + '/updates';
    return parent === updatesDir;
  }
  const updatesDir = normalizeWinPath(userDataDir) + '\\updates';
  const parent = normalizeWinPath(raw.replace(/[/\\][^/\\]*$/, ''));
  return parent === updatesDir;
}

function psQuote(s: string): string {
  return "'" + String(s).replace(/'/g, "''") + "'";
}

export interface InstallerLaunchOptions {
  installer: string;
  kind: InstallerKind;
  version: string;
  appExe: string;
  pid: number;
  userDataDir: string;
  rootPath: string | null;
  background: boolean;
}

// Script PowerShell oculto que, depois que o app fechar:
// 1) espera o processo principal e, se ele nao fechar, encerra SOMENTE processos do
//    proprio Merlin (executavel do app e MerlinCf.exe da mesma instalacao);
// 2) roda o instalador em silencio (NSIS /S ou MSI /qn) — o upgrade substitui e remove
//    a versao anterior (NSIS desinstala a antiga; MSI faz major upgrade pelo mesmo appId);
// 3) so em caso de sucesso remove uma instalacao duplicada do outro formato (NSIS x MSI)
//    se ela estiver em pasta DIFERENTE da nova e fora das areas protegidas;
// 4) apaga o instalador temporario, grava update-result.json e reabre a nova versao.
// Em falha: nao desinstala nada, apaga o temporario, grava o erro e reabre a versao atual.
// Nunca apaga %APPDATA% (login/settings/indice) nem a pasta de placeholders.
export function buildWindowsInstallerScript(o: InstallerLaunchOptions): string {
  if (!isSafeTempInstallerPath(o.installer, o.userDataDir)) {
    throw new Error('Instalador fora da pasta temporaria de atualizacoes; recusando executar.');
  }
  const lines = [
    `$ErrorActionPreference = 'SilentlyContinue'`,
    `$installer = ${psQuote(o.installer)}`,
    `$kind = ${psQuote(o.kind)}`,
    `$version = ${psQuote(o.version)}`,
    `$appExe = ${psQuote(o.appExe)}`,
    `$userData = ${psQuote(o.userDataDir)}`,
    `$rootPath = ${psQuote(o.rootPath || '')}`,
    `$background = $${o.background ? 'true' : 'false'}`,
    `$resultFile = Join-Path $userData 'updates\\update-result.json'`,
    `function Norm([string]$p) { if (-not $p) { return '' }; return $p.Replace('/', '\\').TrimEnd('\\').ToLowerInvariant() }`,
    `function Inside([string]$child, [string]$parent) { $c = Norm $child; $par = Norm $parent; return ($c -and $par -and ($c -eq $par -or $c.StartsWith($par + '\\'))) }`,
    `function Protected([string]$p) { return ((Inside $p $userData) -or ($rootPath -and (Inside $p $rootPath))) }`,
    `function Write-Result([bool]$ok, [int]$code, [string]$msg) { try { @{ ok = $ok; version = $version; kind = $kind; exitCode = $code; message = $msg; at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() } | ConvertTo-Json -Compress | Set-Content -LiteralPath $resultFile -Encoding UTF8 } catch {} }`,
    `function Get-Entries { @(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'Merlin Driver*' }) }`,
    `function Entry-Kind($e) { if ($e.WindowsInstaller -eq 1 -or ([string]$e.UninstallString) -match 'msiexec') { return 'msi' }; return 'nsis' }`,
    `$before = Get-Entries`,
    // espera o app fechar sozinho (fechamento gracioso ja foi pedido pelo processo principal)
    `try { $me = Get-Process -Id ${Math.floor(o.pid)} -ErrorAction SilentlyContinue; if ($me) { $me.WaitForExit(20000) | Out-Null } } catch {}`,
    // se ainda estiver rodando, encerra somente processos do proprio Merlin desta instalacao
    `$appDir = Split-Path -Parent $appExe`,
    `$ownExes = @((Norm $appExe), (Norm (Join-Path $appDir 'resources\\MerlinCf.exe')), (Norm (Join-Path $appDir 'MerlinCf.exe')))`,
    `try { Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -and ($ownExes -contains (Norm $_.ExecutablePath)) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } } catch {}`,
    `Start-Sleep -Milliseconds 600`,
    `$exitCode = -1`,
    `try {`,
    `  if ($kind -eq 'msi') { $p = Start-Process -FilePath 'msiexec.exe' -ArgumentList ('/i "' + $installer + '" /qn /norestart') -PassThru -Wait }`,
    `  else { $p = Start-Process -FilePath $installer -ArgumentList '/S' -PassThru -Wait }`,
    `  $exitCode = [int]$p.ExitCode`,
    `} catch { $exitCode = -1 }`,
    `$success = ($exitCode -eq 0 -or $exitCode -eq 3010 -or $exitCode -eq 1641)`,
    `if ($success) {`,
    `  if (-not (Test-Path -LiteralPath $appExe)) {`,
    `    $cand = Get-Entries | Where-Object { $_.InstallLocation } | ForEach-Object { Join-Path $_.InstallLocation 'Merlin Driver.exe' } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1`,
    `    if ($cand) { $appExe = $cand; $appDir = Split-Path -Parent $appExe }`,
    `  }`,
    // remove duplicada do outro formato somente em pasta diferente e nao protegida
    `  foreach ($e in $before) {`,
    `    try {`,
    `      if ((Entry-Kind $e) -eq $kind) { continue }`,
    `      $loc = [string]$e.InstallLocation`,
    `      if (-not $loc) { continue }`,
    `      if ((Norm $loc) -eq (Norm $appDir)) { continue }`,
    `      if ((Inside $loc $appDir) -or (Inside $appDir $loc)) { continue }`,
    `      if (Protected $loc) { continue }`,
    `      if ((Entry-Kind $e) -eq 'msi') {`,
    `        $guid = $null`,
    `        if ([string]$e.PSChildName -match '\\{[0-9A-Fa-f-]{36}\\}') { $guid = $Matches[0] }`,
    `        elseif ([string]$e.UninstallString -match '\\{[0-9A-Fa-f-]{36}\\}') { $guid = $Matches[0] }`,
    `        if ($guid) { Start-Process -FilePath 'msiexec.exe' -ArgumentList ('/x ' + $guid + ' /qn /norestart') -Wait -WindowStyle Hidden }`,
    `      } else {`,
    `        $cmd = [string]$e.QuietUninstallString; if (-not $cmd) { $cmd = [string]$e.UninstallString }`,
    `        $exe = $null`,
    `        if ($cmd -match '^"([^"]+)"') { $exe = $Matches[1] } elseif ($cmd -match '^(\\S+\\.exe)') { $exe = $Matches[1] }`,
    `        if ($exe -and (Test-Path -LiteralPath $exe) -and (-not (Protected $exe))) { Start-Process -FilePath $exe -ArgumentList '/S' -Wait -WindowStyle Hidden }`,
    `      }`,
    `    } catch {}`,
    `  }`,
    // recria atalhos caso a remocao da duplicada tenha apagado os de mesmo nome
    `  try {`,
    `    if (Test-Path -LiteralPath $appExe) {`,
    `      $shell = New-Object -ComObject WScript.Shell`,
    `      foreach ($lnk in @((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Merlin Driver.lnk'), (Join-Path ([Environment]::GetFolderPath('Programs')) 'Merlin Driver.lnk'))) {`,
    `        $sc = $shell.CreateShortcut($lnk); $sc.TargetPath = $appExe; $sc.WorkingDirectory = $appDir; $sc.Save()`,
    `      }`,
    `    }`,
    `  } catch {}`,
    `  Write-Result $true $exitCode 'Atualizacao instalada; versao anterior substituida.'`,
    `} else {`,
    `  Write-Result $false $exitCode 'O instalador falhou; a versao atual foi mantida.'`,
    `}`,
    // apaga somente o instalador temporario dentro de <userData>\\updates
    `try { if ((Norm (Split-Path -Parent $installer)) -eq (Norm (Join-Path $userData 'updates'))) { Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue } } catch {}`,
    `Start-Sleep -Milliseconds 400`,
    `if (Test-Path -LiteralPath $appExe) {`,
    `  if ($background) { Start-Process -FilePath $appExe -ArgumentList '--background' } else { Start-Process -FilePath $appExe }`,
    `}`,
  ];
  return lines.join('; ');
}

// ---------- atualizacao no Linux (AppImage) ----------
function shQuote(s: string): string {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

export interface AppImageLaunchOptions {
  installer: string; // novo AppImage baixado em <userData>/updates (ja conferido por SHA-256)
  version: string;
  currentAppImage: string; // caminho do AppImage em execucao (env APPIMAGE)
  pid: number;
  userDataDir: string; // ~/.config/Merlin Driver (login/settings/indice: nunca tocar)
  rootPath: string | null; // pasta sincronizada: nunca tocar
  background: boolean;
}

// Script sh que, depois que o app fechar:
// 1) espera o processo principal sair (fechamento gracioso ja pedido) e, se travar,
//    encerra SOMENTE esse PID;
// 2) copia o novo AppImage para um temporario NA MESMA pasta do atual, marca executavel
//    e faz rename por cima do antigo (substituicao atomica: a velha e apagada, sem
//    janela em que nao exista programa);
// 3) apaga o download temporario, grava update-result.json e reabre a nova versao.
// Se a pasta do AppImage nao for gravavel (ex.: instalado em /opt sem permissao),
// nada e substituido: grava o erro, reabre a versao atual e o app avisa o usuario.
// Nunca toca ~/.config/Merlin Driver (session.bin/settings.json/index.db) nem a
// pasta sincronizada.
export function buildLinuxAppImageScript(o: AppImageLaunchOptions): string {
  if (!isSafeTempInstallerPath(o.installer, o.userDataDir)) {
    throw new Error('AppImage novo fora da pasta temporaria de atualizacoes; recusando executar.');
  }
  const cur = String(o.currentAppImage || '');
  if (!cur.startsWith('/') || cur === '/' || !/\.AppImage$/i.test(cur)) {
    throw new Error('O Merlin nao esta rodando como AppImage; atualizacao automatica indisponivel.');
  }
  const userData = String(o.userDataDir || '').replace(/\/+$/, '');
  const root = String(o.rootPath || '').replace(/\/+$/, '');
  const inside = (child: string, parent: string) => !!parent && (child === parent || child.startsWith(parent + '/'));
  if (inside(cur, userData) || inside(cur, root)) {
    throw new Error('AppImage atual dentro da area de dados do usuario; recusando substituir.');
  }
  const lines = [
    '#!/bin/sh',
    `installer=${shQuote(o.installer)}`,
    `version=${shQuote(o.version)}`,
    `current=${shQuote(cur)}`,
    `userData=${shQuote(userData)}`,
    `resultFile="$userData/updates/update-result.json"`,
    `write_result() { printf '{"ok":%s,"version":"%s","kind":"appimage","exitCode":%s,"message":"%s","at":%s}' "$1" "$version" "$2" "$3" "$(date +%s)000" > "$resultFile" 2>/dev/null; }`,
    // espera o app fechar sozinho (ate ~20s); se travar, encerra somente o PID dele
    `i=0; while kill -0 ${Math.floor(o.pid)} 2>/dev/null && [ $i -lt 40 ]; do sleep 0.5; i=$((i+1)); done`,
    `if kill -0 ${Math.floor(o.pid)} 2>/dev/null; then kill ${Math.floor(o.pid)} 2>/dev/null; sleep 2; kill -9 ${Math.floor(o.pid)} 2>/dev/null; fi`,
    `ok=0; code=1; msg='Nao foi possivel substituir o AppImage; a versao atual foi mantida.'`,
    `dir=$(dirname "$current")`,
    `tmp="$dir/.merlin-update-$$.AppImage"`,
    `if [ -w "$dir" ] && [ -f "$installer" ]; then`,
    `  if cp "$installer" "$tmp" && chmod +x "$tmp" && mv -f "$tmp" "$current"; then`,
    `    ok=1; code=0; msg='Atualizacao instalada; AppImage anterior substituido.'`,
    `  else rm -f "$tmp"; fi`,
    `fi`,
    // apaga somente o download temporario dentro de <userData>/updates
    `case "$installer" in "$userData/updates/"*) rm -f "$installer" ;; esac`,
    `if [ $ok -eq 1 ]; then write_result true 0 "$msg"; else write_result false 1 "$msg"; fi`,
    `sleep 0.4`,
    o.background
      ? `nohup "$current" --background >/dev/null 2>&1 &`
      : `nohup "$current" >/dev/null 2>&1 &`,
  ];
  return lines.join('\n') + '\n';
}
