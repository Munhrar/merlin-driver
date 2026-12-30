// Unidade virtual do Merlin Driver no Windows Explorer.
// Usa `subst` na primeira letra livre do Windows (a letra escolhida e persistida nas
// configuracoes e reusada enquanto estiver livre; se estiver ocupada, outra letra livre
// e escolhida e registro/persistencia/UI sao atualizados). Rotula a unidade via DriveIcons
// e registra a remontagem no logon (HKCU Run) para a unidade continuar aparecendo no Explorer.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export interface VirtualDriveInfo {
  letter: string;
  root: string;
  label: string;
  mounted: boolean;
  persistent: boolean;
  error?: string;
}

const LABEL = 'Merlin Driver';
const RUN_VALUE = 'MerlinDriverDrive';
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
// O Explorer do Windows 10 ignora DriveIcons\DefaultLabel para unidades SUBST (mostra o rotulo
// do volume real, ex. "512Gb (X:)"). O nome exibido em "Este Computador" vem de _LabelFromReg
// em MountPoints2\<letra>; o DriveIcons continua sendo gravado para icone/rotulo em versoes que usam.
const DRIVE_ICONS_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\DriveIcons';
const MOUNT_POINTS_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\MountPoints2';

export function normPath(p: string): string {
  return resolve(String(p || '')).replace(/[\\/]+$/, '').toLowerCase();
}

function run(file: string, args: string[], timeout = 15000): string {
  return execFileSync(file, args, { encoding: 'utf8', windowsHide: true, timeout }).trim();
}

// Le os mapeamentos ativos do `subst`. Usa PowerShell com UTF-8 para preservar acentos no caminho.
export function listSubst(): Map<string, string> {
  const out = new Map<string, string>();
  if (process.platform !== 'win32') return out;
  try {
    const ps = "$OutputEncoding=[Console]::OutputEncoding=[Text.Encoding]::UTF8; subst";
    const text = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
    for (const line of text.split(/\r?\n/)) {
      const m = /^([A-Za-z]):\\: =>\s+(.+?)\s*$/.exec(line);
      if (m) out.set(m[1].toUpperCase(), m[2]);
    }
  } catch {
    // sem mapeamentos ou PowerShell indisponivel
  }
  return out;
}

function usedDriveLetters(): Set<string> {
  const used = new Set<string>();
  try {
    const ps = "[System.IO.DriveInfo]::GetDrives() | ForEach-Object { $_.Name.Substring(0,1).ToUpper() }";
    const text = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
    for (const token of text.split(/\s+/)) {
      const ch = token.trim().toUpperCase();
      if (/^[A-Z]$/.test(ch)) used.add(ch);
    }
  } catch {
    for (const ch of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
      try {
        if (existsSync(`${ch}:\\`)) used.add(ch);
      } catch {
        // ignora
      }
    }
  }
  return used;
}

function regAdd(key: string, valueName: string | null, data: string): void {
  const args = ['add', key, ...(valueName === null ? ['/ve'] : ['/v', valueName]), '/t', 'REG_SZ', '/d', data, '/f'];
  run('reg.exe', args);
}

function regDelete(key: string, valueName: string | null): void {
  try {
    const args = ['delete', key, ...(valueName === null ? [] : ['/v', valueName]), '/f'];
    run('reg.exe', args);
  } catch {
    // ja nao existe
  }
}

function substExe(): string {
  const root = process.env.SystemRoot || 'C:\\Windows';
  return `${root}\\System32\\subst.exe`;
}

function notifyShell(letter: string): void {
  try {
    const root = `${letter.toUpperCase()}:\\`;
    const ps = [
      "$sig='[DllImport(\"shell32.dll\", CharSet=CharSet.Unicode)] public static extern void SHChangeNotify(int eventId, uint flags, string item1, string item2);'",
      "$t=Add-Type -MemberDefinition $sig -Name ShNotify -Namespace MerlinDrive -PassThru",
      `$t::SHChangeNotify(0x00002000, 0x0005, '${root}', $null)`, // SHCNE_UPDATEITEM
      `$t::SHChangeNotify(0x00001000, 0x0005, '${root}', $null)`, // SHCNE_UPDATEDIR
      `$t::SHChangeNotify(0x08000000, 0, $null, $null)`, // SHCNE_ASSOCCHANGED (atualiza "Este Computador")
    ].join('; ');
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
  } catch {
    // notificacao e melhor esforco; o Explorer le o registro ao abrir uma janela nova
  }
}

function setDriveBranding(letter: string, iconPath?: string): void {
  const up = letter.toUpperCase();
  const base = `${DRIVE_ICONS_KEY}\\${up}`;
  try {
    regAdd(`${base}\\DefaultLabel`, null, LABEL);
    if (iconPath && existsSync(iconPath)) regAdd(`${base}\\DefaultIcon`, null, `"${iconPath}",0`);
  } catch {
    // rotulo e cosmetico; a unidade continua montada
  }
  try {
    // nome exibido em "Este Computador" para unidades SUBST (ex.: "Merlin Driver (X:)")
    regAdd(`${MOUNT_POINTS_KEY}\\${up}`, '_LabelFromReg', LABEL);
  } catch {
    // sem o valor o Explorer mostra o rotulo do volume real
  }
}

function clearDriveBranding(letter: string): void {
  const up = letter.toUpperCase();
  regDelete(`${DRIVE_ICONS_KEY}\\${up}`, null);
  regDelete(`${MOUNT_POINTS_KEY}\\${up}`, '_LabelFromReg');
}

function setPersistence(letter: string, root: string): boolean {
  try {
    const cmd = `"${substExe()}" ${letter}: "${root}"`;
    regAdd(RUN_KEY, RUN_VALUE, cmd);
    return true;
  } catch {
    return false;
  }
}

function unmountLetter(letter: string): void {
  const up = letter.toUpperCase();
  try {
    run(substExe(), [`${up}:`, '/D']);
  } catch {
    // ignora
  }
  clearDriveBranding(up);
  notifyShell(up);
}

// Escolhe a letra da unidade virtual: a preferida (salva nas configuracoes) se estiver
// livre; senao a primeira letra livre de D: a Z: (A:/B: sao legados de disquete e C: e o
// sistema, nunca usados). Devolve null se nao houver letra livre.
export function pickFreeLetter(taken: Set<string>, preferred?: string | null): string | null {
  const used = new Set(Array.from(taken, (l) => String(l).toUpperCase()));
  const pref = String(preferred || '').toUpperCase();
  if (/^[D-Z]$/.test(pref) && !used.has(pref)) return pref;
  for (let c = 68; c <= 90; c++) {
    const l = String.fromCharCode(c);
    if (!used.has(l)) return l;
  }
  return null;
}

// Garante uma unidade virtual apontando para root. Se oldRoot for informado e a letra antiga
// apontava para ele, o mapeamento antigo e removido. Devolve o estado para a UI.
export function ensureVirtualDrive(root: string, opts?: { oldRoot?: string | null; preferred?: string; iconPath?: string }): VirtualDriveInfo {
  const target = resolve(root);
  const label = LABEL;
  const preferred = String(opts?.preferred || '').toUpperCase();
  if (process.platform !== 'win32') {
    return { letter: preferred, root: '', label, mounted: false, persistent: false, error: 'Unidade virtual disponível apenas no Windows.' };
  }
  try {
    const map = listSubst();
    const oldNorm = opts?.oldRoot ? normPath(opts.oldRoot) : '';
    const targetNorm = normPath(target);
    // remove mapeamento antigo que apontava para a pasta anterior
    let currentLetter: string | null = null;
    let currentPath: string | null = null;
    for (const [letter, path] of map) {
      if (normPath(path) === targetNorm) {
        currentLetter = letter;
        currentPath = path;
      } else if (oldNorm && normPath(path) === oldNorm) {
        unmountLetter(letter);
        map.delete(letter);
      }
    }
    if (currentLetter && currentPath) {
      // ja montado na pasta certa (inclusive o subst manual feito antes)
      if (preferred && preferred !== currentLetter) clearDriveBranding(preferred);
      setDriveBranding(currentLetter, opts?.iconPath);
      const persistent = setPersistence(currentLetter, target);
      notifyShell(currentLetter);
      return { letter: currentLetter, root: `${currentLetter}:\\`, label, mounted: true, persistent };
    }
    const used = new Set<string>(map.keys());
    for (const l of usedDriveLetters()) used.add(l);
    // letra salva se estiver livre; senao a primeira letra livre (D: a Z:)
    const letter = pickFreeLetter(used, preferred);
    if (!letter) {
      return { letter: preferred, root: '', label, mounted: false, persistent: false, error: 'Nenhuma letra de unidade livre para a unidade virtual.' };
    }
    if (preferred && preferred !== letter) clearDriveBranding(preferred);
    run(substExe(), [`${letter}:`, target]);
    const check = listSubst();
    if (!check.has(letter) || normPath(check.get(letter) || '') !== targetNorm) {
      return { letter, root: '', label, mounted: false, persistent: false, error: `Não foi possível montar a unidade ${letter}:.` };
    }
    setDriveBranding(letter, opts?.iconPath);
    const persistent = setPersistence(letter, target);
    notifyShell(letter);
    return { letter, root: `${letter}:\\`, label, mounted: true, persistent };
  } catch (e: any) {
    return { letter: preferred, root: '', label, mounted: false, persistent: false, error: String(e?.message || e || 'falha ao montar unidade virtual') };
  }
}

// Estado atual sem alterar nada (usado no modo dev).
export function inspectVirtualDrive(root: string, preferred = ''): VirtualDriveInfo {
  if (process.platform !== 'win32') {
    return { letter: '', root: root || '', label: LABEL, mounted: !!root, persistent: false };
  }
  const map = listSubst();
  const targetNorm = normPath(root);
  for (const [letter, path] of map) {
    if (normPath(path) === targetNorm) return { letter, root: `${letter}:\\`, label: LABEL, mounted: true, persistent: false };
  }
  return { letter: preferred.toUpperCase(), root: '', label: LABEL, mounted: false, persistent: false };
}

export function removeVirtualDrive(root: string): void {
  if (process.platform !== 'win32') return;
  const targetNorm = normPath(root);
  for (const [letter, path] of listSubst()) {
    if (normPath(path) === targetNorm) unmountLetter(letter);
  }
  regDelete(RUN_KEY, RUN_VALUE);
}
