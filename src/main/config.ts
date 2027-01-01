import { app, safeStorage } from 'electron';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { AccountEntry } from './accounts';
import { dirname, join, resolve } from 'node:path';
import { IS_LINUX, IS_WINDOWS } from './platform';

export interface ApiConfig {
  api_id: number;
  api_hash: string;
  // Credenciais OAuth dos provedores externos (opcionais; sem elas o provedor
  // aparece como "não configurado" e o resto do app funciona igual).
  google_client_id?: string;
  google_client_secret?: string;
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
  // provedor padrao para importacoes/envio automatico e excecoes por categoria
  defaultProvider: string;
  categoryProviders: Record<string, string>;
  // contas simultaneas (multi-contas): principal telegram/google-drive no
  // layout legado + contas extras telegram-2/google-drive-2 com pasta propria
  accounts: AccountEntry[];
  // Freya na nuvem (desligada por padrao; so liga com aviso aceito)
  freyaNuvem: { ligada: boolean; avisoAceito: boolean; instalacao: string };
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
  defaultProvider: 'telegram',
  categoryProviders: {},
  accounts: [],
  freyaNuvem: { ligada: false, avisoAceito: false, instalacao: '' },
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

// Sessao por conta: principal mantem session.bin (sem novo login); contas
// extras usam provider-<id>.bin, mesmo cofre/formato.
export function accountSessionFile(id: string): string {
  if (id === 'telegram') return sessionFile();
  const safe = id.replace(/[^a-z0-9-]/gi, '-');
  return join(userDataDir(), `provider-${safe}.bin`);
}

function parseAccounts(raw: unknown): AccountEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: AccountEntry[] = [];
  for (const a of raw) {
    if (!a || typeof a.id !== 'string' || (a.kind !== 'telegram' && a.kind !== 'google-drive')) continue;
    const chan = (c: any) => (c && typeof c.id === 'string' ? { id: c.id, accessHash: String(c.accessHash || ''), title: String(c.title || '') } : null);
    out.push({
      id: a.id, kind: a.kind,
      label: typeof a.label === 'string' ? a.label : '',
      folder: typeof a.folder === 'string' ? a.folder : '',
      channel: chan(a.channel), indexChannel: chan(a.indexChannel),
    });
  }
  return out;
}

export function loadSettings(): Settings {
  try {
    const rawText = readFileSync(settingsFile(), 'utf8');
    const raw = JSON.parse(rawText);
    // Migracao multi-contas (v1.3.4 -> v1.4.0): backup ANTES de qualquer
    // gravacao no formato novo; idempotente (backup so e criado uma vez).
    if (!Array.isArray(raw.accounts)) {
      const bak = settingsFile() + '.bak-1.3.4';
      if (!existsSync(bak)) { try { copyFileSync(settingsFile(), bak); } catch { /* melhor esforco */ } }
    }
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
      defaultProvider: typeof raw.defaultProvider === 'string' && raw.defaultProvider ? raw.defaultProvider : 'telegram',
      categoryProviders:
        raw.categoryProviders && typeof raw.categoryProviders === 'object'
          ? Object.fromEntries(Object.entries(raw.categoryProviders).filter(([, v]) => typeof v === 'string'))
          : {},
      accounts: parseAccounts(raw.accounts),
      freyaNuvem: {
        ligada: raw.freyaNuvem?.ligada === true,
        avisoAceito: raw.freyaNuvem?.avisoAceito === true,
        instalacao: typeof raw.freyaNuvem?.instalacao === 'string' ? raw.freyaNuvem.instalacao : '',
      },
    };
  } catch {
    return { ...DEFAULT_SETTINGS, disabledFolders: [], pinned: [], categoryProviders: {}, accounts: [], freyaNuvem: { ligada: false, avisoAceito: false, instalacao: '' } };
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
      if (Number.isFinite(id) && id > 0 && hash.length > 0) {
        return {
          api_id: id,
          api_hash: hash,
          google_client_id: typeof raw.google_client_id === 'string' ? raw.google_client_id : undefined,
          google_client_secret: typeof raw.google_client_secret === 'string' ? raw.google_client_secret : undefined,
        };
      }
    } catch {
      // tenta o proximo
    }
  }
  throw new Error('config.json com api_id/api_hash nao encontrado.');
}

// Cofre do sistema: DPAPI no Windows; no Linux, o chaveiro da sessao grafica
// (GNOME Keyring/KWallet via safeStorage). Sem chaveiro (backend "basic_text" ou
// indisponivel), o Linux usa um fallback documentado: arquivo session.bin com
// permissao 0600 e conteudo apenas ofuscado (prefixo "plain:") — protege de outros
// usuarios da maquina, mas nao de quem ja tem acesso a conta. O Windows mantem o
// comportamento antigo (sem DPAPI, nao salva).
export function sessionStorageSecure(): boolean {
  try {
    if (!safeStorage.isEncryptionAvailable()) return false;
    if (IS_LINUX && safeStorage.getSelectedStorageBackend() === 'basic_text') return false;
    return true;
  } catch {
    return false;
  }
}

export function loadSession(file: string = sessionFile()): string {
  try {
    if (!existsSync(file)) return '';
    const raw = readFileSync(file, 'utf8').trim();
    if (!raw) return '';
    if (raw.startsWith('plain:')) {
      return Buffer.from(raw.slice('plain:'.length), 'base64').toString('utf8');
    }
    if (!safeStorage.isEncryptionAvailable()) return '';
    return safeStorage.decryptString(Buffer.from(raw, 'base64'));
  } catch {
    return '';
  }
}

export function saveSession(session: string, file: string = sessionFile()): void {
  if (sessionStorageSecure()) {
    const enc = safeStorage.encryptString(session);
    writeFileSync(file, enc.toString('base64'), { encoding: 'utf8', mode: 0o600 });
    if (IS_LINUX) try { chmodSync(file, 0o600); } catch { /* melhor esforco */ }
    return;
  }
  if (IS_WINDOWS) {
    throw new Error('Cofre do Windows (DPAPI) indisponivel; sessao nao pode ser salva com seguranca.');
  }
  // Linux sem chaveiro: fallback 0600 (ver comentario acima). Nunca perder o login
  // em silencio e melhor do que obrigar QR a cada abertura; a UI avisa a diferenca.
  writeFileSync(file, 'plain:' + Buffer.from(session, 'utf8').toString('base64'), { encoding: 'utf8', mode: 0o600 });
  try { chmodSync(file, 0o600); } catch { /* melhor esforco */ }
}

export function clearSession(file: string = sessionFile()): void {
  try {
    writeFileSync(file, '', 'utf8');
  } catch {
    // ignora
  }
}

// ---------- tokens OAuth dos provedores externos ----------
// Sempre cifrados com safeStorage (DPAPI no Windows, chaveiro no Linux). Sem
// cofre disponivel, NAO salva em texto puro: conectar falha com erro claro.
export interface ProviderTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  accountLabel?: string;
}

function providerTokenFile(id: string): string {
  const safe = id.replace(/[^a-z0-9-]/gi, '-');
  return join(userDataDir(), `provider-${safe}.bin`);
}

export function loadProviderTokens(id: string): ProviderTokens | null {
  try {
    const file = providerTokenFile(id);
    if (!existsSync(file) || !sessionStorageSecure()) return null;
    const raw = readFileSync(file, 'utf8').trim();
    if (!raw) return null;
    const parsed = JSON.parse(safeStorage.decryptString(Buffer.from(raw, 'base64')));
    if (!parsed || typeof parsed.accessToken !== 'string') return null;
    return parsed as ProviderTokens;
  } catch {
    return null;
  }
}

export function saveProviderTokens(id: string, tokens: ProviderTokens): void {
  if (!sessionStorageSecure()) {
    throw new Error('Cofre do sistema indisponível: o token do provedor não pode ser guardado com segurança neste computador.');
  }
  const enc = safeStorage.encryptString(JSON.stringify(tokens));
  const file = providerTokenFile(id);
  writeFileSync(file, enc.toString('base64'), { encoding: 'utf8', mode: 0o600 });
  if (IS_LINUX) try { chmodSync(file, 0o600); } catch { /* melhor esforco */ }
}

export function clearProviderTokens(id: string): void {
  try {
    rmSync(providerTokenFile(id), { force: true });
  } catch {
    // ignora
  }
}
