// Layout limpo do canal: os arquivos ficam no canal principal sem legenda e sem mensagens de
// cabecalho; o caminho e derivado do nome do arquivo (Categoria/nome). Metadados de arquivos
// multiparte e atualizacoes ficam em um canal de indice separado (JSON k:"m" / manifesto k:"u").
import { categoryPathForFile } from './categorize';
import { isInternalPath } from './update';

export interface IndexPartRef {
  msgId: number;
  size: number;
}

// Registro de arquivo multiparte (ou instalador de atualizacao) no canal de indice.
export interface FileMetaRecord {
  v: 2;
  k: 'm';
  id: string;
  p: string;
  s: number;
  h: string;
  m: number;
  ch: 'main' | 'idx';
  d: [number, number][]; // [msgId, tamanhoDaParte]
}

export function parseLegacyMeta(text: string): { kind: 'part' | 'head' | 'manifest'; obj: any } | null {
  const t = String(text || '').trim();
  if (!t || t[0] !== '{') return null;
  let obj: any;
  try {
    obj = JSON.parse(t);
  } catch {
    return null;
  }
  if (!obj || obj.v !== 1) return null;
  if (obj.k === 'p') return { kind: 'part', obj };
  if (obj.k === 'h') return { kind: 'head', obj };
  if (obj.k === 'u') return { kind: 'manifest', obj };
  return null;
}

const RESERVED_WIN = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

// Remove caracteres proibidos no Windows e caminhos, preservando o nome original o maximo possivel.
export function sanitizeFileName(input: string, fallback = 'arquivo'): string {
  let s = String(input || '').replace(/\\/g, '/').split('/').pop() || '';
  s = s.replace(/[\x00-\x1f<>:"|?*]/g, '_').replace(/\s+/g, ' ').trim();
  s = s.replace(/[. ]+$/g, '');
  if (!s) s = fallback;
  if (RESERVED_WIN.test(s)) s = '_' + s;
  if (s.length > 180) {
    const dot = s.lastIndexOf('.');
    const ext = dot > 0 && s.length - dot <= 12 ? s.slice(dot) : '';
    s = s.slice(0, 180 - ext.length) + ext;
  }
  return s || fallback;
}

const MIME_EXT: Record<string, string> = {
  'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp',
  'image/bmp': '.bmp', 'image/heic': '.heic', 'image/heif': '.heif', 'image/avif': '.avif', 'image/svg+xml': '.svg',
  'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/x-matroska': '.mkv', 'video/webm': '.webm', 'video/x-msvideo': '.avi',
  'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/x-m4a': '.m4a', 'audio/ogg': '.ogg', 'audio/flac': '.flac', 'audio/wav': '.wav', 'audio/x-wav': '.wav',
  'application/pdf': '.pdf', 'application/zip': '.zip', 'application/x-rar-compressed': '.rar', 'application/x-7z-compressed': '.7z',
  'text/plain': '.txt', 'application/msword': '.doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-excel': '.xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.ms-powerpoint': '.ppt', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'application/vnd.android.package-archive': '.apk', 'application/x-msdownload': '.exe', 'application/x-msi': '.msi',
  'application/x-iso9660-image': '.iso', 'application/x-tar': '.tar', 'application/gzip': '.gz',
};

export function extForMime(mime: string): string {
  return MIME_EXT[String(mime || '').toLowerCase().split(';')[0].trim()] || '';
}

export function fallbackDocName(msgId: number, mime: string): string {
  return `arquivo-${msgId}${extForMime(mime) || '.bin'}`;
}

export function photoFileName(msgId: number, date: number): string {
  const d = new Date((date || Math.floor(Date.now() / 1000)) * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `foto-${stamp}-${msgId}.jpg`;
}

// Caminho derivado apenas do nome do arquivo (o tipo manda; pastas antigas somem).
export function deriveRelPath(fileName: string, fallback: string): string {
  return categoryPathForFile(sanitizeFileName(fileName, fallback));
}

export function makeFileMetaRecord(input: {
  id: string; path: string; size: number; sha256: string; mtime: number; channel: 'main' | 'idx'; parts: IndexPartRef[];
}): FileMetaRecord {
  return {
    v: 2,
    k: 'm',
    id: input.id,
    p: input.path,
    s: input.size,
    h: input.sha256,
    m: input.mtime,
    ch: input.channel,
    d: input.parts.map((p) => [p.msgId, p.size] as [number, number]),
  };
}

export function parseFileMetaRecord(raw: any): FileMetaRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  if (Number(raw.v) !== 2 || raw.k !== 'm') return null;
  const id = String(raw.id || '');
  const p = String(raw.p || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const s = Number(raw.s);
  const h = String(raw.h || '');
  const m = Number(raw.m || 0);
  const ch = raw.ch === 'idx' ? 'idx' : 'main';
  if (!id || !p || !Number.isFinite(s) || s <= 0) return null;
  if (!Array.isArray(raw.d) || !raw.d.length) return null;
  const parts: IndexPartRef[] = [];
  for (const item of raw.d) {
    if (!Array.isArray(item) || item.length < 2) return null;
    const msgId = Number(item[0]);
    const size = Number(item[1]);
    if (!Number.isInteger(msgId) || msgId <= 0 || !Number.isFinite(size) || size <= 0) return null;
    parts.push({ msgId, size });
  }
  if (parts.reduce((a, x) => a + x.size, 0) !== s) return null;
  return { v: 2, k: 'm', id, p, s, h, m: Math.floor(m), ch, d: parts.map((x) => [x.msgId, x.size]) };
}

// true para caminhos antigos internos (atualizacoes da v1.1); nao devem aparecer como arquivos.
export function isLegacyInternalPath(rel: string): boolean {
  return isInternalPath(rel);
}
