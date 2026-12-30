import { app, safeStorage } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export interface ApiConfig {
  api_id: number;
  api_hash: string;
}

export interface ChannelRef {
  id: string;
  accessHash: string;
  title: string;
}

export interface Settings {
  rootPath: string | null;
  channel: ChannelRef | null;
  indexChannel: ChannelRef | null;
  disabledFolders: string[];
  pinned: string[];
  // letra da unidade virtual escolhida (primeira livre; reusada enquanto estiver livre)
  driveLetter: string | null;
  // painel web local
  webEnabled: boolean;
  webPort: number;
  webLan: boolean;
  webToken: string;
  // autoatualizacao silenciosa pelo canal (padrao ligado; so desliga se o usuario desligar)
  autoUpdate: boolean;
}

const DEFAULT_SETTINGS: Settings = {
  rootPath: null,
  channel: null,
  indexChannel: null,
  disabledFolders: [],
  pinned: [],
  driveLetter: null,
  webEnabled: false,
  webPort: 8973,
  webLan: false,
  webToken: '',
  autoUpdate: true,
};

export function userDataDir(): string {
  const dir = app.getPath('userData');
  mkdirSync(dir, { recursive: true });
  return dir;
}

function settingsFile(): string {
  return join(userDataDir(), 'settings.json');
}

function sessionFile(): string {
  return join(userDataDir(), 'session.bin');
}

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(readFileSync(settingsFile(), 'utf8'));
    return {
      rootPath: typeof raw.rootPath === 'string' ? raw.rootPath : null,
      channel: raw.channel && typeof raw.channel.id === 'string' ? raw.channel : null,
      indexChannel: raw.indexChannel && typeof raw.indexChannel.id === 'string' ? raw.indexChannel : null,
      disabledFolders: Array.isArray(raw.disabledFolders) ? raw.disabledFolders.filter((s: unknown) => typeof s === 'string') : [],
      pinned: Array.isArray(raw.pinned) ? raw.pinned.filter((s: unknown) => typeof s === 'string') : [],
      driveLetter: typeof raw.driveLetter === 'string' && /^[A-Za-z]$/.test(raw.driveLetter) ? raw.driveLetter.toUpperCase() : null,
      webEnabled: raw.webEnabled === true,
      webPort: Number.isInteger(raw.webPort) && raw.webPort >= 1024 && raw.webPort <= 65535 ? raw.webPort : 8973,
      webLan: raw.webLan === true,
      webToken: typeof raw.webToken === 'string' ? raw.webToken : '',
      autoUpdate: raw.autoUpdate !== false,
    };
  } catch {
    return { ...DEFAULT_SETTINGS, disabledFolders: [], pinned: [] };
  }
}

export function saveSettings(s: Settings): void {
  const file = settingsFile();
  const tmp = file + '.tmp';
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(tmp, JSON.stringify(s, null, 2), 'utf8');
  renameSync(tmp, file);
}

export function loadApiConfig(): ApiConfig {
  const candidates = app.isPackaged
    ? [join(process.resourcesPath, 'config.json'), join(process.resourcesPath, 'app', 'config.json')]
    : [resolve(__dirname, '..', 'config.local.json'), join(process.cwd(), 'config.local.json')];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      const id = Number(raw.api_id);
      const hash = String(raw.api_hash || '');
      if (Number.isFinite(id) && id > 0 && hash.length > 0) return { api_id: id, api_hash: hash };
    } catch {
      // tenta o proximo
    }
  }
  throw new Error('config.json com api_id/api_hash nao encontrado.');
}

export function loadSession(): string {
  try {
    if (!existsSync(sessionFile())) return '';
    if (!safeStorage.isEncryptionAvailable()) return '';
    const b64 = readFileSync(sessionFile(), 'utf8').trim();
    if (!b64) return '';
    return safeStorage.decryptString(Buffer.from(b64, 'base64'));
  } catch {
    return '';
  }
}

export function saveSession(session: string): void {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Cofre do Windows (DPAPI) indisponivel; sessao nao pode ser salva com seguranca.');
  }
  const enc = safeStorage.encryptString(session);
  writeFileSync(sessionFile(), enc.toString('base64'), 'utf8');
}

export function clearSession(): void {
  try {
    writeFileSync(sessionFile(), '', 'utf8');
  } catch {
    // ignora
  }
}
