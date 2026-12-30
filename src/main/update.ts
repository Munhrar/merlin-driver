// Atualizacoes pelo proprio armazenamento do Telegram.
// O instalador mora em uma area reservada do canal (.updates/windows/<versao>/) e fica fora
// da lista de arquivos. Um manifesto JSON (mensagem de texto k:"u") descreve a versao publicada;
// a verificacao le apenas os metadados ja baixados na sincronizacao, sem baixar o instalador
// enquanto nao houver versao mais nova.
import { basename } from 'node:path';

export const UPDATE_AREA = '.updates/windows';

export type InstallerKind = 'nsis' | 'msi';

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
  app: 'windows';
  ver: string;
  at: number;
  notes: string;
  files: UpdateFileEntry[];
}

const RE_VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const RE_SHA = /^[0-9a-f]{64}$/i;
const RE_FID = /^[0-9a-f]{16}$/i;
const RE_INSTALLER = /^MerlinDriver-Setup-(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\.(exe|msi)$/i;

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

export function parseInstallerName(fileName: string): { version: string; kind: InstallerKind; name: string } | null {
  const name = basename(String(fileName || '').replace(/\\/g, '/'));
  const m = RE_INSTALLER.exec(name);
  if (!m) return null;
  return { version: m[1], kind: m[2].toLowerCase() === 'msi' ? 'msi' : 'nsis', name };
}

// Valida e normaliza o objeto JSON do manifesto (mensagem de texto no canal).
export function parseUpdateManifest(obj: any): UpdateManifest | null {
  if (!obj || typeof obj !== 'object') return null;
  if (Number(obj.v) !== 1 || obj.k !== 'u' || obj.app !== 'windows') return null;
  const ver = String(obj.ver || '');
  if (!isValidVersion(ver)) return null;
  const at = Number(obj.at);
  const notes = typeof obj.notes === 'string' ? obj.notes.slice(0, 300) : '';
  if (!Array.isArray(obj.files) || !obj.files.length) return null;
  const files: UpdateFileEntry[] = [];
  const seen = new Set<InstallerKind>();
  for (const raw of obj.files) {
    if (!raw || typeof raw !== 'object') return null;
    const kind = raw.kind === 'nsis' || raw.kind === 'msi' ? raw.kind : null;
    if (!kind || seen.has(kind)) return null;
    const fid = String(raw.fid || '');
    const name = String(raw.name || '');
    const size = Number(raw.size);
    const sha256 = String(raw.sha256 || '');
    if (!RE_FID.test(fid)) return null;
    if (!name || name !== basename(name) || !RE_INSTALLER.test(name)) return null;
    if (!Number.isInteger(size) || size <= 0) return null;
    if (!RE_SHA.test(sha256)) return null;
    const parsed = parseInstallerName(name);
    if (!parsed || parsed.version !== ver) return null;
    if ((parsed.kind === 'msi') !== (kind === 'msi')) return null;
    seen.add(kind);
    files.push({ kind, fid: fid.toLowerCase(), name, size, sha256: sha256.toLowerCase() });
  }
  return {
    v: 1,
    k: 'u',
    app: 'windows',
    ver,
    at: Number.isFinite(at) ? Math.floor(at) : 0,
    notes,
    files,
  };
}

export function updateFilePath(version: string, fileName: string): string {
  return `${UPDATE_AREA}/${version}/${basename(fileName)}`;
}
