// Nucleo do Merlin Driver: login Telegram, indice SQLite, importacao, sincronizacao de metadados,
// placeholders CfAPI e streaming sob demanda para o MerlinCf.exe.
import { app, dialog, shell, type BrowserWindow } from 'electron';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, readdirSync, statSync, watch, type FSWatcher, type Stats } from 'node:fs';
import fsp from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import QRCode from 'qrcode';
import { CfBridge, type FetchRequest, type PlaceholderItem, type PlaceholderStat } from './cf';
import {
  accountSessionFile, clearProviderTokens, clearSession, loadApiConfig, loadProviderTokens, loadSession, loadSettings,
  saveProviderTokens, saveSession, saveSettings, sessionStorageSecure, userDataDir,
  type ApiConfig, type Settings,
} from './config';
import { createProvider, createProviders, PROVIDER_CATALOG } from './providers/registry';
import {
  accountForRel, folderForAccount, isDriveId, isMainAccount, isTelegramId, kindOfId, nextAccountId,
  prefixedFileId, stripAccountFolder, uniqueFolder, withAccountFolder,
  type AccountEntry,
} from './accounts';
import type { ProviderQuota, StorageProvider } from './providers/types';
import { IndexDb, type FileRow, type PartRow } from './db';
import {
  CHANNEL_TITLE, humanError, partMax, TelegramService,
  type HistoryMessage, type HistoryPartDoc, type UserInfo,
} from './telegram';
import { TelegramAccount, type AuthSnapshot } from './telegram-account';
import {
  AVISO_PRIVACIDADE_FREYA_MERLIN, criarFreyaNuvemMerlin, type FreyaNuvemMerlin,
} from './freya-nuvem-merlin';
import { CATEGORY_ORDER, categoryForFile, categoryPathForFile, categoryRank, isCategoryName } from './categorize';
import {
  compareVersions, decideAutoUpdate, isInternalPath, parseInstallerName, parseUpdateManifest, updateFilePath,
  type InstallerKind, type UpdateApp, type UpdateFileEntry, type UpdateManifest,
} from './update';
import { IS_LINUX, IS_WINDOWS, PLATFORM, currentAppImagePath, validateLinuxRootPath } from './platform';
import {
  deriveRelPath, fallbackDocName, makeFileMetaRecord, parseFileMetaRecord, parseLegacyMeta,
  sanitizeFileName, type FileMetaRecord,
} from './channel';
import { ensureVirtualDrive, inspectVirtualDrive, type VirtualDriveInfo } from './drive';
import { WebPanel, type WebFile, type WebPanelStatus } from './webpanel';
import {
  canonicalCategoryName, isIgnoredLocalDir, isIgnoredLocalName, mapLocalFilePath, mergeLocalFolderNames, normalizeDiskRel,
} from './local';

export type CoreEvent =
  | { type: 'auth:qr'; url: string; expires: number; dataUrl: string }
  | { type: 'auth:status'; phase: string; message: string }
  | { type: 'auth:password-required'; hint: string; scope: 'qr' | 'phone' }
  | { type: 'auth:code-required'; viaApp: boolean }
  | { type: 'auth:error'; message: string; scope?: string }
  | { type: 'auth:reset' }
  | { type: 'auth:success'; user: UserInfo }
  | { type: 'state' }
  | { type: 'log'; message: string }
  | { type: 'toast'; kind: 'info' | 'ok' | 'error'; message: string }
  | { type: 'upload'; rel: string; label: string; purpose: 'import' | 'update'; phase: 'hash' | 'upload' | 'done' | 'error'; done: number; total: number; index: number; count: number; message?: string };

export type { AuthSnapshot } from './telegram-account';

export interface FileView {
  id: string;
  path: string;
  name: string;
  size: number;
  mtime: number;
  onDisk: number;
  state: 'cloud' | 'local' | 'partial' | 'downloading' | 'pinned' | 'missing';
  pinned: boolean;
  selected: boolean;
  topFolder: string;
  provider: string;
  providerLabel: string;
  downloading: { done: number; total: number } | null;
}

export interface ProviderView {
  id: string;
  label: string;
  kind: string;
  folder: string;
  isMain: boolean;
  configured: boolean;
  connected: boolean;
  accountLabel: string;
  usedBytes: number | null;
  totalBytes: number | null;
  error: string;
  isDefault: boolean;
}

export interface FolderView {
  name: string;
  selected: boolean;
  files: number;
  bytes: number;
  localBytes: number;
  pinned: number;
  isCategory: boolean;
  // pasta criada pelo usuario no Explorer que ainda nao tem arquivos sincronizados
  localOnly: boolean;
}

export interface UploadSnapshot {
  rel: string;
  label: string;
  purpose: 'import' | 'update';
  phase: 'hash' | 'upload' | 'done' | 'error';
  done: number;
  total: number;
  index: number;
  count: number;
  message?: string;
}

export type UpdatePhase = 'idle' | 'downloading' | 'verifying' | 'ready' | 'deferred' | 'waiting-close' | 'installing' | 'error';

export interface UpdateView {
  current: string;
  hasManifest: boolean;
  latest: string | null;
  available: boolean;
  notes: string;
  publishedAt: number;
  kind: InstallerKind | null;
  size: number;
  phase: UpdatePhase;
  progressDone: number;
  progressTotal: number;
  error: string;
  autoUpdate: boolean;
  autoStatus: string;
  closeCountdownEndsAt: number;
}

export interface PreparedUpdate {
  version: string;
  file: string;
  kind: InstallerKind;
  sha256: string;
}

export interface UiState {
  version: string;
  platform: 'windows' | 'linux' | 'other';
  sessionSecure: boolean;
  apiConfigured: boolean;
  apiError: string;
  loggedIn: boolean;
  user: UserInfo | null;
  rootPath: string | null;
  defaultRootSuggestion: string;
  channel: { id: string; title: string } | null;
  helperReady: boolean;
  helperError: string;
  syncing: boolean;
  syncingManual: boolean;
  syncError: string;
  files: FileView[];
  folders: FolderView[];
  stats: { files: number; totalBytes: number; localBytes: number; pinned: number; downloading: number; selectedBytes: number };
  auth: AuthSnapshot;
  uploading: boolean;
  upload: UploadSnapshot | null;
  update: UpdateView;
  drive: VirtualDriveInfo | null;
  web: WebPanelStatus & { token: string };
  providers: ProviderView[];
  authAccountId: string;
  freya: { ligada: boolean; avisoAceito: boolean; aviso: string };
  defaultProvider: string;
  categoryProviders: Record<string, string>;
}

interface ActiveFetch {
  fid: number;
  rel: string;
  fileId: string;
  offset: number;
  length: number;
  done: number;
  total: number;
  cancelled: boolean;
}

export const TRASH_FOLDER = 'Lixeira';
const WINDOW = 512 * 1024;
const SEND_CHUNK = 128 * 1024;

export function topFolderOf(rel: string): string {
  const i = rel.indexOf('/');
  return i >= 0 ? rel.slice(0, i) : '';
}

export function normalizeRel(input: string): string {
  const parts = String(input || '')
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => s.length > 0 && s !== '.' && s !== '..');
  return parts.join('/');
}

function safeJoin(root: string, rel: string): string | null {
  const norm = normalizeRel(rel);
  if (!norm) return null;
  const full = resolve(root, ...norm.split('/'));
  const rootResolved = resolve(root);
  if (full !== rootResolved && !full.startsWith(rootResolved + sep)) return null;
  return full;
}

function sha256Range(file: string, start: number, length: number, onProgress?: (done: number) => void): Promise<string> {
  return new Promise((resolveP, rejectP) => {
    if (length <= 0) {
      rejectP(new Error('intervalo vazio para hash'));
      return;
    }
    const h = createHash('sha256');
    let done = 0;
    let lastTick = 0;
    const s = createReadStream(file, { start, end: start + length - 1 });
    s.on('data', (chunk: Buffer | string) => {
      const b = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      h.update(b);
      done += b.length;
      const now = Date.now();
      if (onProgress && now - lastTick >= 120) {
        lastTick = now;
        onProgress(done);
      }
    });
    s.on('error', rejectP);
    s.on('end', () => {
      if (onProgress) onProgress(done);
      resolveP(h.digest('hex'));
    });
  });
}

async function walkFiles(dir: string, prefix = ''): Promise<Array<{ abs: string; rel: string }>> {
  const out: Array<{ abs: string; rel: string }> = [];
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const e of entries) {
    const abs = join(dir, e.name);
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) {
      out.push(...(await walkFiles(abs, rel)));
    } else if (e.isFile()) {
      out.push({ abs, rel });
    }
  }
  return out;
}

export async function validateRootFolder(dir: string): Promise<{ ok: boolean; message?: string }> {
  if (IS_LINUX) {
    const v = validateLinuxRootPath(dir);
    if (!v.ok) return v;
    // precisa conseguir criar/escrever: sobe ate o primeiro ancestral existente
    let cur = resolve(dir);
    for (;;) {
      try {
        const st = await fsp.stat(cur);
        if (!st.isDirectory()) return { ok: false, message: `${cur} não é uma pasta.` };
        await fsp.access(cur, 2); // W_OK
        return { ok: true };
      } catch (e: any) {
        if (e?.code === 'ENOENT') {
          const parent = dirname(cur);
          if (parent === cur) return { ok: false, message: 'Pasta inválida.' };
          cur = parent;
          continue;
        }
        return { ok: false, message: `Sem permissão de escrita em ${cur}. Escolha uma pasta na sua área de usuário.` };
      }
    }
  }
  if (!dir || dir.startsWith('\\\\') || dir.startsWith('//')) {
    return { ok: false, message: 'Escolha uma pasta em um disco local (ex.: C:\\, F:\\, G:\\). Caminhos de rede não são suportados.' };
  }
  if (!/^[A-Za-z]:[\\/]/.test(dir)) {
    return { ok: false, message: 'Escolha uma pasta em um disco local com letra de unidade (ex.: F:\\Merlin Driver).' };
  }
  const letter = dir[0].toUpperCase();
  const ps = `try { $v = Get-Volume -DriveLetter ${letter} -ErrorAction Stop; @{ fs = [string]$v.FileSystem; dt = [string]$v.DriveType; label = [string]$v.FileSystemLabel } | ConvertTo-Json -Compress } catch { @{ error = $_.Exception.Message } | ConvertTo-Json -Compress }`;
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 20000,
    }).trim();
    const info = JSON.parse(out);
    if (info.error) return { ok: false, message: `Volume ${letter}: não encontrado (${info.error}).` };
    const fs = String(info.fs || '').toUpperCase();
    if (fs !== 'NTFS') {
      return { ok: false, message: `O volume ${letter}: é ${fs || 'desconhecido'}. O Merlin Driver exige NTFS.` };
    }
    const dt = String(info.dt || '');
    if (!(dt === 'Fixed' || dt === '2')) {
      return { ok: false, message: `O volume ${letter}: é ${dt || 'desconhecido'}. Use um disco local fixo.` };
    }
    return { ok: true };
  } catch (e: any) {
    return { ok: false, message: `Não foi possível validar o volume ${letter}: ${e.message || e}` };
  }
}

export class MerlinCore {
  readonly db: IndexDb;
  settings: Settings;
  api: ApiConfig | null = null;
  apiError = '';
  // contas Telegram simultaneas (multi-contas): principal "telegram" no
  // layout legado + extras "telegram-2"... cada uma com servico, canais,
  // cursores, sessao e FLOOD_WAIT proprios. `account` = principal.
  private telegramAccounts = new Map<string, TelegramAccount>();
  private authTargetId = 'telegram';
  get account(): TelegramAccount { return this.telegramAccounts.get('telegram')!; }
  cf = new CfBridge();
  get tg(): TelegramService | null { return this.account.service; }
  set tg(v: TelegramService | null) { this.account.service = v; }
  get loggedIn(): boolean { return this.account.loggedIn; }
  set loggedIn(v: boolean) { this.account.loggedIn = v; }
  get user(): UserInfo | null { return this.account.user; }
  set user(v: UserInfo | null) { this.account.user = v; }
  helperReady = false;
  helperError = '';
  syncing = false;
  syncingManual = false;
  syncError = '';
  private stopping = false;
  private syncPromise: Promise<void> | null = null;
  private syncQueued = false;
  private syncQueuedManual = false;
  private activeFetches = new Map<number, ActiveFetch>();
  private needsRecreate = new Set<string>();
  private emitFn: (evt: CoreEvent) => void = () => undefined;
  private getWindow: () => BrowserWindow | null = () => null;
  private stateTimer: NodeJS.Timeout | null = null;

  // auth (estado na conta)
  private get authAbort(): AbortController | null { return this.account.authAbort; }
  private set authAbort(v: AbortController | null) { this.account.authAbort = v; }
  private get authFlow(): 'qr' | 'phone' | 'none' { return this.account.authFlow; }
  private set authFlow(v: 'qr' | 'phone' | 'none') { this.account.authFlow = v; }
  private get pendingPwResolve(): ((pwd: string) => void) | null { return this.account.pendingPwResolve; }
  private set pendingPwResolve(v: ((pwd: string) => void) | null) { this.account.pendingPwResolve = v; }
  private get auth(): AuthSnapshot { return this.account.auth; }
  private set auth(v: AuthSnapshot) { this.account.auth = v; }

  // importacao
  private uploading = false;
  private upload: UploadSnapshot | null = null;
  // atualizacoes (instalador publicado no proprio canal)
  private updateRun: { phase: UpdatePhase; done: number; total: number; error: string; version: string } = {
    phase: 'idle', done: 0, total: 0, error: '', version: '',
  };
  private installKindCache: InstallerKind | null | undefined = undefined;
  private autoTimer: NodeJS.Timeout | null = null;
  private autoRetryTimer: NodeJS.Timeout | null = null;
  private autoReady: PreparedUpdate | null = null;
  private autoPostponedUntil = 0;
  private autoFailedVersion = '';
  private autoFailedAt = 0;
  private autoBusyReason = '';
  private closeCountdownEndsAt = 0;
  private onAutoUpdateReady: ((u: PreparedUpdate) => Promise<void>) | null = null;
  // modo de desenvolvimento (MERLIN_DEV_MOCK=1): testa UI/placeholders sem Telegram
  private devMock = process.env.MERLIN_DEV_MOCK === '1';

  // fila de hidratacao (manter neste dispositivo)
  private hydrateQueue: string[] = [];
  private linuxDownloads = new Map<string, { done: number; total: number }>();
  private hydrateActive = 0;
  // unidade virtual no Explorer e sincronizacao periodica (arquivos enviados pelo Telegram)
  private driveInfo: VirtualDriveInfo | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private get indexRecordMsgs(): Map<string, number> { return this.account.indexRecordMsgs; }
  private get manifestMsgId(): number { return this.account.manifestMsgId; }
  private set manifestMsgId(v: number) { this.account.manifestMsgId = v; }
  private get indexLookupDone(): boolean { return this.account.indexLookupDone; }
  private set indexLookupDone(v: boolean) { this.account.indexLookupDone = v; }
  private get mainDocsCache(): Map<number, HistoryPartDoc> { return this.account.mainDocsCache; }
  private get indexDocsCache(): Map<number, HistoryPartDoc> { return this.account.indexDocsCache; }
  // observador da pasta local: arquivos/pastas criados pelo Explorer sobem automaticamente
  private localWatchTimer: NodeJS.Timeout | null = null;
  private localFsWatcher: FSWatcher | null = null;
  private localFsDebounce: NodeJS.Timeout | null = null;
  private localScanning = false;
  private localPending = new Map<string, { size: number; mtimeMs: number; since: number }>();
  private localFailedUntil = new Map<string, number>();
  private localDone = new Map<string, string>(); // diskRel lower -> "size:mtime" ja enviado
  private webPanel: WebPanel | null = null;
  private lastLocalDirsSig = '';
  // provedores externos (Google Drive e futuros via registry)
  private providers = new Map<string, StorageProvider>();
  private freyaClient: FreyaNuvemMerlin | null = null;
  private providerQuota = new Map<string, ProviderQuota>();
  private providerErrors = new Map<string, string>();
  private lastProviderSyncAt = 0;

  constructor() {
    this.settings = loadSettings();
    this.db = new IndexDb(join(userDataDir(), 'index.db'));
    // Contas: principal com mesmos settings/cursores/sessao de antes;
    // extras com canais na entrada da conta, cursores cursor:<id> e
    // sessao provider-<id>.bin. Nada muda para quem tem uma conta so.
    this.ensureAccountEntries();
    for (const entry of this.settings.accounts.filter((a) => a.kind === 'telegram')) {
      this.telegramAccounts.set(entry.id, this.makeTelegramAccount(entry));
    }
    if (!this.telegramAccounts.has('telegram')) {
      const entry = this.ensureEntry('telegram');
      this.telegramAccounts.set('telegram', this.makeTelegramAccount(entry));
    }
    // provedores Drive extras ja conhecidos (google-drive-2...)
    // (instanciados abaixo, junto do principal, via registry)
    try {
      this.api = loadApiConfig();
    } catch (e: any) {
      this.apiError = String(e.message || e);
    }
    try {
      // createProviders devolve uma LISTA; o nucleo indexa por id num Map.
      // (Na v1.3.3 a lista era guardada direto no campo Map: providers.get nao
      // existia, getState lancava e a janela abria escura/vazia.)
      this.providers = new Map(
        createProviders(
          {
            googleClientId: this.api?.google_client_id,
            googleClientSecret: this.api?.google_client_secret,
          },
          {
            load: (id) => loadProviderTokens(id),
            save: (id, t) => saveProviderTokens(id, t),
            clear: (id) => clearProviderTokens(id),
          },
          async (url) => { await shell.openExternal(url); },
        ).map((p) => [p.id, p] as const),
      );
      for (const entry of this.settings.accounts.filter((a) => a.kind === 'google-drive' && a.id !== 'google-drive')) {
        if (this.providers.has(entry.id)) continue;
        try {
          this.providers.set(entry.id, createProvider(entry.id, {
            googleClientId: this.api?.google_client_id,
            googleClientSecret: this.api?.google_client_secret,
          }, {
            load: (id) => loadProviderTokens(id),
            save: (id, t) => saveProviderTokens(id, t),
            clear: (id) => clearProviderTokens(id),
          }, async (url) => { await shell.openExternal(url); }));
        } catch (e: any) {
          this.providerErrors.set(entry.id, `Conta indisponível nesta abertura: ${String(e?.message || e)}`);
        }
      }
    } catch (e: any) {
      // Provedor externo quebrado nao pode derrubar o app: segue so com Telegram
      // e o erro aparece como aviso no cartao de provedores.
      this.providers = new Map();
      this.providerErrors.set('google-drive', `Provedor indisponível nesta abertura: ${String(e?.message || e)}`);
    }
    this.wireCf();
    this.webPanel = new WebPanel({
      version: app.getVersion(),
      logoPath: join(__dirname, 'renderer', 'logo-mark.png'),
      listFiles: () => this.webListFiles(),
      streamRange: (id, start, end, onChunk) => this.webStreamRange(id, start, end, onChunk),
      rename: (rel, newName) => this.renameFile(rel, newName),
      trash: (rel) => this.trashFile(rel),
      restore: (rel) => this.restoreFile(rel),
      deletePermanent: (rel) => this.deleteFilePermanent(rel),
    });
  }

  // ---------- contas simultaneas ----------
  private ensureAccountEntries(): void {
    const has = (id: string) => this.settings.accounts.some((a) => a.id === id);
    if (!has('telegram')) this.settings.accounts.unshift({ id: 'telegram', kind: 'telegram', label: '', folder: '', channel: null, indexChannel: null });
    if (!has('google-drive')) this.settings.accounts.push({ id: 'google-drive', kind: 'google-drive', label: '', folder: '', channel: null, indexChannel: null });
  }
  private ensureEntry(id: string): AccountEntry {
    this.ensureAccountEntries();
    let e = this.settings.accounts.find((a) => a.id === id);
    if (!e) {
      const kind = kindOfId(id) || 'telegram';
      e = { id, kind, label: '', folder: '', channel: null, indexChannel: null };
      this.settings.accounts.push(e);
    }
    return e;
  }
  private entryOf(id: string): AccountEntry | null {
    return this.settings.accounts.find((a) => a.id === id) || null;
  }
  private makeTelegramAccount(entry: AccountEntry): TelegramAccount {
    const id = entry.id;
    const main = id === 'telegram';
    return new TelegramAccount(id, {
      getChannel: () => (main ? this.settings.channel : this.entryOf(id)?.channel || null),
      setChannel: (ref) => { if (main) this.settings.channel = ref; else this.ensureEntry(id).channel = ref; },
      getIndexChannel: () => (main ? this.settings.indexChannel : this.entryOf(id)?.indexChannel || null),
      setIndexChannel: (ref) => { if (main) this.settings.indexChannel = ref; else this.ensureEntry(id).indexChannel = ref; },
      getCursor: () => Number(this.db.getMeta(main ? 'cursor' : `cursor:${id}`) || '0') || 0,
      setCursor: (v) => this.db.setMeta(main ? 'cursor' : `cursor:${id}`, String(v)),
      getIdxCursor: () => Number(this.db.getMeta(main ? 'idxCursor' : `idxCursor:${id}`) || '0') || 0,
      setIdxCursor: (v) => this.db.setMeta(main ? 'idxCursor' : `idxCursor:${id}`, String(v)),
      loadSession: () => loadSession(accountSessionFile(id)),
      saveSession: (sess) => saveSession(sess, accountSessionFile(id)),
      clearSession: () => clearSession(accountSessionFile(id)),
    });
  }
  private telegramAccount(id: string): TelegramAccount {
    let acct = this.telegramAccounts.get(id);
    if (!acct) {
      acct = this.makeTelegramAccount(this.ensureEntry(id));
      this.telegramAccounts.set(id, acct);
    }
    return acct;
  }
  private anyTelegramConnected(): boolean {
    for (const a of this.telegramAccounts.values()) if (a.loggedIn) return true;
    return false;
  }
  private anyConnected(): boolean {
    return this.anyTelegramConnected() || this.anyExternalConnected();
  }
  // Rotulo/pasta da conta apos login/conexao: pasta "Arquivos do <telefone>"
  // ou "Email <endereco>", unica entre contas, criada na raiz escolhida.
  private async registerAccountFolder(id: string, label: string): Promise<void> {
    const entry = this.ensureEntry(id);
    if (label) entry.label = label;
    if (entry.label && !entry.folder) {
      const taken = this.settings.accounts.filter((a) => a.id !== id).map((a) => a.folder).filter(Boolean);
      entry.folder = uniqueFolder(folderForAccount(entry.kind, entry.label), taken);
    }
    saveSettings(this.settings);
    if (entry.folder && this.settings.rootPath) {
      await fsp.mkdir(join(this.settings.rootPath, entry.folder), { recursive: true }).catch(() => undefined);
    }
  }
  // Nova conta Telegram (botao na tela; login QR/telefone em seguida).
  addTelegramAccount(): { ok: boolean; id?: string; message?: string } {
    const id = nextAccountId('telegram', this.settings.accounts.map((a) => a.id));
    const entry = this.ensureEntry(id);
    entry.label = ''; entry.folder = ''; entry.channel = null; entry.indexChannel = null;
    this.telegramAccount(id);
    this.authTargetId = id;
    saveSettings(this.settings);
    this.emit({ type: 'state' });
    return { ok: true, id };
  }
  // Nova conta Google Drive: cria o provedor e abre a autorizacao no navegador.
  async addDriveAccount(): Promise<{ ok: boolean; id?: string; message?: string }> {
    const id = nextAccountId('google-drive', this.settings.accounts.map((a) => a.id));
    this.ensureEntry(id);
    saveSettings(this.settings);
    const res = await this.connectProvider(id);
    if (!res.ok) {
      // nao deixa conta fantasma se a autorizacao falhar/cancelar
      this.settings.accounts = this.settings.accounts.filter((a) => a.id !== id);
      this.providers.delete(id);
      saveSettings(this.settings);
      this.emit({ type: 'state' });
      return { ok: false, message: res.message };
    }
    return { ok: true, id };
  }
  // Desconecta/exclui SO a conta escolhida: sessao/token, canais, registros
  // locais e placeholders dela. Arquivos remotos e as outras contas ficam.
  async disconnectAccount(id: string): Promise<{ ok: boolean; message?: string }> {
    try {
      const entry = this.entryOf(id);
      const paths = this.db.removeProviderFiles(id);
      for (const rel of paths) {
        if (this.settings.pinned.includes(rel)) this.settings.pinned = this.settings.pinned.filter((x) => x !== rel);
        if (IS_WINDOWS && this.cf.ready) await this.cf.remove(rel).catch(() => undefined);
        else if (this.settings.rootPath) { const full = safeJoin(this.settings.rootPath, rel); if (full) await fsp.unlink(full).catch(() => undefined); }
      }
      if (isTelegramId(id)) {
        const acct = this.telegramAccount(id);
        if (acct.authAbort) acct.authAbort.abort();
        if (acct.service) { await acct.service.logout().catch(() => undefined); await acct.service.destroy().catch(() => undefined); }
        acct.service = null; acct.loggedIn = false; acct.user = null;
        acct.clearSession();
        acct.channel = null; acct.indexChannel = null;
        acct.indexLookupDone = false; acct.indexRecordMsgs.clear(); acct.manifestMsgId = 0;
        acct.mainDocsCache.clear(); acct.indexDocsCache.clear();
        this.db.clearIndex(id);
      } else if (isDriveId(id)) {
        const p = this.providers.get(id);
        if (p) await p.disconnect().catch(() => undefined);
        clearProviderTokens(id);
        this.providerQuota.delete(id);
        if (id !== 'google-drive') this.providers.delete(id);
      } else return { ok: false, message: 'Conta desconhecida.' };
      if (this.settings.defaultProvider === id) this.settings.defaultProvider = 'telegram';
      for (const k of Object.keys(this.settings.categoryProviders)) {
        if (this.settings.categoryProviders[k] === id) delete this.settings.categoryProviders[k];
      }
      if (entry && !isMainAccount(id)) {
        // pasta da conta: remove so se ficar vazia (nunca apaga arquivo do usuario)
        if (entry.folder && this.settings.rootPath) {
          await fsp.rmdir(join(this.settings.rootPath, entry.folder)).catch(() => undefined);
        }
        this.settings.accounts = this.settings.accounts.filter((a) => a.id !== id);
        this.telegramAccounts.delete(id);
      } else if (entry) { entry.channel = null; entry.indexChannel = null; }
      if (this.authTargetId === id) this.authTargetId = 'telegram';
      saveSettings(this.settings);
      this.emit({ type: 'state' });
      return { ok: true };
    } catch (e: any) {
      return { ok: false, message: humanError(e) };
    }
  }

  setEmitter(fn: (evt: CoreEvent) => void): void {
    this.emitFn = fn;
  }

  setWindowGetter(fn: () => BrowserWindow | null): void {
    this.getWindow = fn;
  }

  private emit(evt: CoreEvent): void {
    try {
      this.emitFn(evt);
    } catch {
      // janela fechando
    }
  }

  private scheduleState(): void {
    if (this.stateTimer) return;
    this.stateTimer = setTimeout(() => {
      this.stateTimer = null;
      this.emit({ type: 'state' });
    }, 350);
  }

  private log(message: string): void {
    this.emit({ type: 'log', message });
  }

  // ---------- CfAPI ----------
  private wireCf(): void {
    this.cf.on('log', (message: string) => this.log('[cf] ' + message));
    this.cf.on('fetch', (req: FetchRequest) => {
      void this.handleFetch(req);
    });
    this.cf.on('cancel', (id: number) => {
      const af = this.activeFetches.get(id);
      if (af) af.cancelled = true;
    });
    this.cf.on('progress', (p: { id: number; done: number }) => {
      const af = this.activeFetches.get(p.id);
      if (af) {
        af.done = Math.max(af.done, p.done);
        this.scheduleState();
      }
    });
    this.cf.on('fetched', (r: { id: number; status: number }) => {
      const af = this.activeFetches.get(r.id);
      if (af) {
        this.activeFetches.delete(r.id);
        if (r.status !== 0) this.log(`fetch ${af.rel} terminou com status 0x${(r.status >>> 0).toString(16)}`);
        this.emit({ type: 'state' });
      }
    });
    this.cf.on('exit', () => {
      this.helperReady = false;
      if (!this.stopping) {
        this.log('Helper CfAPI encerrou inesperadamente.');
        this.emit({ type: 'state' });
      }
    });
  }

  private async ensureHelper(): Promise<void> {
    const root = this.settings.rootPath;
    if (!root) throw new Error('Escolha a pasta do Merlin Driver antes de sincronizar.');
    if (!IS_WINDOWS) {
      // Linux: sem CfAPI/helper. "helperReady" significa pasta sincronizada acessivel;
      // os arquivos sao comuns no disco (baixados sob demanda pelo app/painel).
      try {
        await fsp.mkdir(root, { recursive: true });
        this.helperReady = true;
        this.helperError = '';
      } catch (e: any) {
        this.helperReady = false;
        this.helperError = `A pasta ${root} não está acessível (${e.code || e.message || e}).`;
        this.emit({ type: 'state' });
        throw new Error(this.helperError);
      }
      this.emit({ type: 'state' });
      return;
    }
    if (this.cf.ready && this.cf.root.toLowerCase() === root.toLowerCase()) {
      this.helperReady = true;
      return;
    }
    this.helperReady = false;
    this.helperError = '';
    try {
      await fsp.mkdir(root, { recursive: true });
    } catch (e: any) {
      const msg = `A pasta ${root} não está acessível (${e.code || e.message || e}). Conecte o disco ou escolha outra pasta.`;
      this.helperError = msg;
      this.emit({ type: 'state' });
      throw new Error(msg);
    }
    try {
      await this.cf.start(root);
      this.helperReady = true;
      this.helperError = '';
    } catch (e: any) {
      this.helperReady = false;
      this.helperError = String(e.message || e);
      this.emit({ type: 'state' });
      throw e;
    }
    this.emit({ type: 'state' });
  }

  private async getChunkWithRefresh(part: PartRow, offset: number, limit: number, acct: TelegramAccount = this.account): Promise<Buffer> {
    const loc = {
      docId: part.docId, accessHash: part.accessHash, fileRef: part.fileRef, dcId: part.dcId,
      kind: part.kind, thumb: part.thumb,
    };
    try {
      return await acct.call(() => acct.service!.getFileChunk(loc, offset, limit));
    } catch (e: any) {
      const m = String(e?.errorMessage || e?.message || '');
      if (/FILE_REFERENCE_(EXPIRED|INVALID)/.test(m)) {
        if (part.src === 'idx' && !acct.indexChannel) throw e;
        const fresh = await acct.call(() => acct.service!.refreshPartLocation(part.msgId, part.src === 'idx' ? acct.indexChannel : acct.channel));
        if (fresh) {
          this.db.updatePartLocation(part.fileId, part.idx, {
            accessHash: fresh.accessHash, fileRef: fresh.fileRef, docId: fresh.docId, dcId: fresh.dcId,
            thumb: fresh.thumb ?? '', kind: fresh.kind ?? 'doc',
          });
          return await acct.call(() => acct.service!.getFileChunk({
            docId: fresh.docId, accessHash: fresh.accessHash, fileRef: fresh.fileRef, dcId: fresh.dcId,
            kind: fresh.kind, thumb: fresh.thumb,
          }, offset, limit));
        }
      }
      throw e;
    }
  }

  private async handleFetch(req: FetchRequest): Promise<void> {
    const rel = normalizeRel(req.rel);
    const file = this.db.getFileByPath(rel);
    if (!file) {
      this.cf.sendFail(req.id, 'Arquivo fora do indice: ' + rel);
      return;
    }
    const af: ActiveFetch = {
      fid: req.id, rel, fileId: file.id, offset: req.offset, length: req.length,
      done: 0, total: req.length, cancelled: false,
    };
    this.activeFetches.set(req.id, af);
    this.emit({ type: 'state' });
    try {
      await this.streamFileToCf(file, req.offset, req.length, req.id, af);
      if (!af.cancelled) this.cf.sendEnd(req.id);
    } catch (e: any) {
      if (!af.cancelled) {
        const msg = humanError(e);
        try {
          this.cf.sendFail(req.id, msg);
        } catch {
          // ignora
        }
        this.emit({ type: 'toast', kind: 'error', message: `Falha ao baixar ${rel}: ${msg}` });
      }
    }
  }

  // Gera bytes sinteticos (zeros) para o modo de desenvolvimento, respeitando SEND_CHUNK.
  private async streamSyntheticZeros(totalSize: number, offset: number, length: number, onChunk: (piece: Buffer) => Promise<boolean>): Promise<void> {
    let remain = Math.max(0, Math.min(length, totalSize - offset));
    while (remain > 0) {
      const n = Math.min(SEND_CHUNK, remain);
      const goOn = await onChunk(Buffer.alloc(n));
      if (!goOn) return;
      remain -= n;
    }
  }

  // Le uma faixa [offset, offset+length) do arquivo guardado no Telegram, entregando pedacos de ate SEND_CHUNK.
  // O callback pode devolver false para interromper (cancelamento/erro tratado fora).
  private async streamFileRange(file: FileRow, offset: number, length: number, onChunk: (piece: Buffer) => Promise<boolean | void> | boolean | void): Promise<void> {
    if (file.provider && isDriveId(file.provider)) {
      const provider = this.providers.get(file.provider);
      if (!provider || !provider.isConnected()) throw new Error(`${this.providerLabel(file.provider)} desconectado. Conecte a conta para baixar este arquivo.`);
      await provider.downloadRange(file.remoteId, offset, length, onChunk);
      return;
    }
    const acct = this.telegramAccount(isTelegramId(file.provider || '') ? file.provider : 'telegram');
    if (!acct.service || !acct.loggedIn) throw new Error(`${this.providerLabel(acct.id)} desconectado. Conecte a conta para baixar este arquivo.`);
    const parts = this.db.getParts(file.id);
    const needStart = offset;
    const needEnd = offset + length;
    let filePos = 0;
    for (const part of parts) {
      const pStart = filePos;
      const pEnd = filePos + part.size;
      filePos = pEnd;
      const s = Math.max(needStart, pStart);
      const e = Math.min(needEnd, pEnd);
      if (s >= e) continue;
      let local = s - pStart;
      let remain = e - s;
      while (remain > 0) {
        const aligned = local - (local % WINDOW);
        const chunk = await this.getChunkWithRefresh(part, aligned, WINDOW, acct);
        const inChunk = local - aligned;
        const avail = Math.min(chunk.length - inChunk, remain);
        if (avail <= 0) throw new Error('resposta vazia do Telegram');
        const slice = chunk.subarray(inChunk, inChunk + avail);
        for (let o = 0; o < slice.length; o += SEND_CHUNK) {
          const piece = slice.subarray(o, Math.min(slice.length, o + SEND_CHUNK));
          const goOn = await onChunk(piece);
          if (goOn === false) return;
        }
        local += avail;
        remain -= avail;
      }
    }
  }

  private async streamFileToCf(file: FileRow, offset: number, length: number, fid: number, af: ActiveFetch): Promise<void> {
    const push = async (piece: Buffer): Promise<boolean> => {
      if (af.cancelled) return false;
      await this.cf.sendData(fid, piece);
      af.done += piece.length;
      this.scheduleState();
      return true;
    };
    if (this.devMock) {
      // Conteudo sintetico (zeros) para testar o fluxo CfAPI sem Telegram.
      await this.streamSyntheticZeros(file.size, offset, length, push);
      return;
    }
    await this.streamFileRange(file, offset, length, push);
  }

  // ---------- boot / sessao ----------
  async init(): Promise<void> {
    this.readUpdateResult();
    this.ensureAutoTimer();
    if (this.devMock) {
      await this.devInit();
      return;
    }
    if (this.settings.rootPath) {
      void this.mountVirtualDrive();
      this.startLocalWatcher();
    }
    if (this.settings.rootPath && (this.anyExternalConnected() || this.settings.accounts.some((a) => a.kind === 'telegram'))) {
      this.ensurePollTimer();
      void this.startWebPanelIfEnabled();
      void this.syncNow();
    }
    if (!this.api) return;
    // Todas as contas Telegram com sessao salva entram juntas.
    for (const acct of Array.from(this.telegramAccounts.values())) {
      const session = acct.loadSession();
      if (!session) continue;
      const tg = acct.createService(this.api.api_id, this.api.api_hash, session);
      try {
        const ok = await tg.isAuthorized();
        if (ok) {
          acct.service = tg;
          acct.loggedIn = true;
          acct.user = tg.me;
          if (tg.me) await this.registerAccountFolder(acct.id, tg.me.phone || (tg.me.username ? '@' + tg.me.username : tg.me.firstName));
          void this.startWebPanelIfEnabled();
          this.emit({ type: 'state' });
        } else {
          await tg.disconnect();
        }
      } catch (e: any) {
        this.log(`Sessao salva invalida (${acct.id}): ` + humanError(e));
        await tg.disconnect().catch(() => undefined);
      }
    }
    if (this.anyTelegramConnected()) void this.startServices();
  }

  private async devInit(): Promise<void> {
    this.loggedIn = true;
    void this.startWebPanelIfEnabled();
    this.user = { id: '0', firstName: 'Dev', lastName: 'Mock', username: 'dev' };
    if (!this.account.channel) {
      this.account.channel = { id: '0', accessHash: '0', title: 'Merlin Driver (dev)' };
      saveSettings(this.settings);
    }
    if (!this.settings.rootPath) {
      const root = process.env.MERLIN_DEV_ROOT || join(app.getPath('temp'), 'merlin-dev-root');
      await fsp.mkdir(root, { recursive: true }).catch(() => undefined);
      this.settings.rootPath = root;
      saveSettings(this.settings);
    }
    this.driveInfo = inspectVirtualDrive(this.settings.rootPath || '');
    if (process.env.MERLIN_DEV_SEED === '1') {
      const now = Math.floor(Date.now() / 1000);
      const files = [
        { id: 'dev0000000000001', path: 'Documentos/relatorio-2026.pdf', size: 5 * 1024 * 1024, mtime: now - 3600 },
        { id: 'dev0000000000002', path: 'Documentos/roteiro.docx', size: 300000, mtime: now - 7200 },
        { id: 'dev0000000000003', path: 'Fotos/foto-ferias.png', size: 2 * 1024 * 1024, mtime: now - 86400 },
        { id: 'dev0000000000004', path: 'Fotos/praia.jpg', size: 1500000, mtime: now - 90000 },
        { id: 'dev0000000000005', path: 'Compactados/backup.zip', size: 64 * 1024 * 1024, mtime: now - 200000 },
        { id: 'dev0000000000006', path: 'Músicas/faixa-01.mp3', size: 3 * 1024 * 1024, mtime: now - 150000 },
        { id: 'dev0000000000007', path: 'Vídeos/ferias-2026.mp4', size: 8 * 1024 * 1024, mtime: now - 250000 },
        { id: 'dev0000000000008', path: 'Aplicativos/app-antigo.exe', size: 1024 * 1024, mtime: now - 300000 },
        { id: 'dev0000000000009', path: 'Músicas/CUMBIA/faixa-02.mp3', size: 2 * 1024 * 1024, mtime: now - 310000 },
      ];
      files.forEach((s, i) => {
        if (this.db.getFileByPath(s.path)) return;
        const msgId = 1000 + i;
        this.db.upsertPart({ fileId: s.id, idx: 0, size: s.size, sha256: '0'.repeat(64), msgId, docId: '1', accessHash: '1', fileRef: '', dcId: 2, kind: 'doc', thumb: '', src: 'main' });
        this.db.upsertHead({ ...s, sha256: '0'.repeat(64), parts: 1, headMsgId: 0 });
      });
      const updMode = process.env.MERLIN_DEV_UPDATE || '';
      if (updMode === '1' || updMode === 'bad') {
        // manifesto falso: '1' tem SHA-256 valido para bytes zero; 'bad' forca erro de integridade
        const fakeSize = 300000;
        const zeroSha = createHash('sha256').update(Buffer.alloc(fakeSize)).digest('hex');
        const manifest = IS_LINUX
          ? { v: 1, k: 'u', app: 'linux', ver: '9.9.9', at: now, notes: '', files: [{ kind: 'appimage', fid: 'd0d0d0d0d0d0d0d0', name: 'MerlinDriver-9.9.9.AppImage', size: fakeSize, sha256: updMode === 'bad' ? '0'.repeat(64) : zeroSha }] }
          : { v: 1, k: 'u', app: 'windows', ver: '9.9.9', at: now, notes: '', files: [{ kind: 'nsis', fid: 'd0d0d0d0d0d0d0d0', name: 'MerlinDriver-Setup-9.9.9.exe', size: fakeSize, sha256: updMode === 'bad' ? '0'.repeat(64) : zeroSha }] };
        this.db.setMeta(`updateManifest:${manifest.app}`, JSON.stringify(manifest));
      }
      this.db.setMeta('layout', '2');
    }
    this.emit({ type: 'state' });
    void this.syncNow();
  }

  private resetAuthSnapshot(acct: TelegramAccount = this.account): void {
    acct.auth = {
      qrUrl: null, qrDataUrl: null, qrExpires: 0, qrActive: false, waitingPassword: false,
      passwordHint: '', passwordScope: '', waitingCode: false, codeViaApp: false, phone: '',
    };
  }

  private async finishLogin(user: UserInfo, acct: TelegramAccount = this.account): Promise<void> {
    if (!acct.service) return;
    try {
      acct.saveSession(acct.service.sessionString);
    } catch (e: any) {
      this.log('Aviso ao salvar sessao: ' + String(e?.message || e));
      this.emit({ type: 'toast', kind: 'error', message: 'Login ok, mas a sessão não pôde ser guardada no cofre do sistema. Você terá que entrar de novo ao reabrir.' });
    }
    acct.loggedIn = true;
    acct.user = user;
    await this.registerAccountFolder(acct.id, user.phone || (user.username ? '@' + user.username : user.firstName));
    void this.startWebPanelIfEnabled();
    this.resetAuthSnapshot(acct);
    this.emit({ type: 'auth:success', user });
    this.emit({ type: 'state' });
    void this.startServices();
  }

  private ensurePollTimer(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      if ((this.anyConnected()) && !this.syncing && !this.stopping && this.settings.rootPath) void this.syncNow();
    }, 15000);
  }

  // ---------- provedores de armazenamento ----------
  providerLabel(id: string): string {
    const entry = this.entryOf(id);
    const base = isTelegramId(id) ? 'Telegram' : isDriveId(id) ? 'Google Drive'
      : this.providers.get(id)?.label || PROVIDER_CATALOG.find((c) => c.id === id)?.label || id;
    return entry?.label ? `${base} · ${entry.label}` : base;
  }
  private isConnectedId(id: string): boolean {
    if (isTelegramId(id)) return !!this.telegramAccounts.get(id)?.loggedIn;
    return !!this.providers.get(id)?.isConnected();
  }

  private anyExternalConnected(): boolean {
    for (const p of this.providers.values()) if (p.isConnected()) return true;
    return false;
  }

  private providerConfigured(id: string): boolean {
    if (isDriveId(id)) return !!this.api?.google_client_id;
    return true;
  }

  // Destino de envio: pasta-raiz da conta manda (nunca cruza de conta);
  // fora dela, vale categoria/padrao como antes. Conta da pasta desconectada
  // NAO cai para outra: o envio falha com aviso (tratado no importOne).
  providerForRel(rel: string): string {
    const byFolder = accountForRel(normalizeRel(rel), this.settings.accounts);
    if (byFolder) return byFolder.id;
    const top = topFolderOf(normalizeRel(rel));
    const chosen = (top && this.settings.categoryProviders[top]) || this.settings.defaultProvider || 'telegram';
    return this.isConnectedId(chosen) ? chosen : 'telegram';
  }

  async connectProvider(id: string): Promise<{ ok: boolean; message?: string }> {
    let p = this.providers.get(id);
    if (!p && isDriveId(id)) {
      this.ensureEntry(id);
      p = createProvider(id, {
        googleClientId: this.api?.google_client_id,
        googleClientSecret: this.api?.google_client_secret,
      }, {
        load: (pid) => loadProviderTokens(pid),
        save: (pid, t) => saveProviderTokens(pid, t),
        clear: (pid) => clearProviderTokens(pid),
      }, async (url) => { await shell.openExternal(url); });
      this.providers.set(id, p);
    }
    if (!p) return { ok: false, message: 'Provedor desconhecido.' };
    try {
      await p.connect();
      await this.registerAccountFolder(id, p.accountLabel() || '');
      this.providerErrors.delete(id);
      this.ensurePollTimer();
      void this.startWebPanelIfEnabled();
      this.emit({ type: 'state' });
      await this.syncNow(true);
      return { ok: true };
    } catch (e: any) {
      const msg = String(e?.message || e);
      this.providerErrors.set(id, msg);
      this.emit({ type: 'state' });
      return { ok: false, message: msg };
    }
  }

  async disconnectProvider(id: string): Promise<{ ok: boolean; message?: string }> {
    return this.disconnectAccount(id);
  }

  setDefaultProvider(id: string): { ok: boolean; message?: string } {
    if (!this.isConnectedId(id)) {
      return { ok: false, message: 'Conecte esta conta antes de torná-la o padrão.' };
    }
    this.settings.defaultProvider = id;
    saveSettings(this.settings);
    this.emit({ type: 'state' });
    return { ok: true };
  }

  setCategoryProvider(category: string, id: string): { ok: boolean; message?: string } {
    const cat = normalizeRel(category);
    if (!cat || cat.includes('/')) return { ok: false, message: 'Categoria inválida.' };
    if (!id) delete this.settings.categoryProviders[cat];
    else {
      if (!this.isConnectedId(id)) {
        return { ok: false, message: 'Conecte esta conta antes de usá-la numa categoria.' };
      }
      this.settings.categoryProviders[cat] = id;
    }
    saveSettings(this.settings);
    this.emit({ type: 'state' });
    return { ok: true };
  }

  // Sincroniza provedores externos: lista a pasta Merlin Driver de cada um e
  // reconcilia com o índice. Arquivo apagado fora some daqui; arquivo na lixeira
  // remota aparece na Lixeira do Merlin; conteúdo alterado (rev/tamanho) recria
  // o placeholder/cópia. Sem duplicar: identidade é (provedor, remoteId).
  private async syncProviders(force: boolean): Promise<void> {
    const connected = Array.from(this.providers.values()).filter((p) => p.isConnected());
    if (!connected.length || !this.settings.rootPath) return;
    const now = Date.now();
    if (!force && now - this.lastProviderSyncAt < 60000) return;
    this.lastProviderSyncAt = now;
    for (const provider of connected) {
      try {
        const [remote, quota] = await Promise.all([
          provider.list(),
          provider.quota().catch(() => null),
        ]);
        if (quota) this.providerQuota.set(provider.id, quota);
        this.providerErrors.delete(provider.id);
        const seen = new Set<string>();
        for (const rf of remote) {
          seen.add(rf.remoteId);
          const name = rf.path.split('/').pop() || rf.path;
          const entry = this.entryOf(provider.id);
          let rel = rf.trashed ? `${TRASH_FOLDER}/${name}` : withAccountFolder(normalizeRel(rf.path), entry);
          if (!rel) continue;
          const localId = `${provider.id}:${rf.remoteId}`;
          const prev = this.db.getFileById(localId);
          if (rf.trashed && prev && topFolderOf(prev.path) === TRASH_FOLDER) rel = prev.path;
          else if (!prev || prev.path !== rel) rel = this.uniquePath(rel, localId, provider.id);
          const changed = !prev || prev.remoteRev !== rf.rev || prev.size !== rf.size || prev.path !== rel;
          const up = this.db.upsertExternal({
            provider: provider.id, remoteId: rf.remoteId, path: rel,
            size: rf.size, mtime: rf.mtime, rev: rf.rev, sha256: rf.sha256,
            trashed: !!rf.trashed,
          });
          const oldPath = up.oldPath;
          rel = up.path;
          if (oldPath) this.needsRecreate.add(oldPath);
          if (changed && prev) this.needsRecreate.add(rel);
          if (prev && prev.path !== rel && this.settings.pinned.includes(prev.path)) {
            this.settings.pinned = this.settings.pinned.map((x) => (x === prev.path ? rel : x));
            saveSettings(this.settings);
          }
        }
        for (const row of this.db.listByProvider(provider.id)) {
          if (seen.has(row.remoteId)) continue;
          if (row.trashed) continue; // na lixeira remota: list() pode não trazer; mantém até restaurar/excluir
          this.needsRecreate.add(row.path);
          this.db.removeFile(row.id);
          if (this.settings.pinned.includes(row.path)) {
            this.settings.pinned = this.settings.pinned.filter((x) => x !== row.path);
            saveSettings(this.settings);
          }
        }
      } catch (e: any) {
        const msg = String(e?.message || e);
        this.providerErrors.set(provider.id, msg);
        this.log(`sync ${provider.label}: ${msg}`);
      }
    }
  }

  async startServices(): Promise<void> {
    if (!this.anyConnected()) return;
    this.ensurePollTimer();
    if (!this.settings.rootPath) {
      this.emit({ type: 'state' });
      return;
    }
    if (!this.driveInfo?.mounted) void this.mountVirtualDrive();
    this.startLocalWatcher();
    await this.syncNow();
    void this.scanLocalChanges();
  }

  // ---------- auth: QR ----------
  async startQr(accountId = 'telegram'): Promise<void> {
    const acct = this.telegramAccount(accountId);
    this.authTargetId = accountId;
    if (!this.api) throw new Error(this.apiError || 'config ausente');
    if (acct.loggedIn) return;
    if (acct.authAbort) acct.authAbort.abort();
    const fresh = acct.createService(this.api.api_id, this.api.api_hash, '');
    acct.service = fresh;
    const ac = new AbortController();
    acct.authAbort = ac;
    acct.authFlow = 'qr';
    this.resetAuthSnapshot(acct);
    acct.auth.qrActive = true;
    acct.auth.qrUrl = null;
    this.emit({ type: 'auth:status', phase: 'qr', message: 'Gerando QR Code…' });
    this.emit({ type: 'state' });
    try {
      const user = await fresh.loginQr({
        onQr: (url, expires) => {
          if (ac.signal.aborted) return;
          void QRCode.toDataURL(url, {
            width: 480,
            margin: 0,
            errorCorrectionLevel: 'M',
            color: { dark: '#081120', light: '#f4f8ff' },
          })
            .then((dataUrl: string) => {
              if (ac.signal.aborted) return;
              acct.auth.qrUrl = url;
              acct.auth.qrDataUrl = dataUrl;
              acct.auth.qrExpires = expires;
              acct.auth.qrActive = true;
              this.emit({ type: 'auth:qr', url, expires, dataUrl });
            })
            .catch((e: any) => this.log('QR: ' + String(e?.message || e)));
        },
        onPassword: () => {
          if (acct.authAbort !== ac) return Promise.resolve('');
          return new Promise<string>((resolvePw) => {
            acct.auth.waitingPassword = true;
            acct.auth.passwordScope = 'qr';
            acct.auth.passwordHint = '';
            acct.pendingPwResolve = (pwd: string) => {
              acct.pendingPwResolve = null;
              acct.auth.waitingPassword = false;
              resolvePw(pwd);
            };
            this.emit({ type: 'auth:password-required', hint: '', scope: 'qr' });
            this.emit({ type: 'state' });
          });
        },
        onPasswordError: (message) => {
          if (acct.authAbort !== ac) return;
          acct.auth.waitingPassword = false;
          this.emit({ type: 'auth:error', message, scope: 'qr-password' });
          this.emit({ type: 'state' });
        },
        onError: (message) => {
          // retorno true encerra o loop interno do teleproto; um fluxo antigo precisa morrer calado
          if (acct.authAbort !== ac) return true;
          this.emit({ type: 'auth:error', message, scope: 'qr' });
          return ac.signal.aborted;
        },
        abortSignal: ac.signal,
      });
      if (ac.signal.aborted) return;
      acct.authAbort = null;
      acct.authFlow = 'none';
      await this.finishLogin(user, acct);
    } catch (e: any) {
      // Um fluxo antigo cancelado nao pode mexer no estado de um fluxo novo.
      if (acct.authAbort !== ac) return;
      if (ac.signal.aborted || e?.name === 'AbortError' || String(e?.message) === 'AUTH_USER_CANCEL') {
        acct.authAbort = null;
        acct.authFlow = 'none';
        this.resetAuthSnapshot(acct);
        this.emit({ type: 'auth:status', phase: 'idle', message: '' });
        this.emit({ type: 'state' });
        return;
      }
      acct.auth.qrActive = false;
      acct.auth.waitingPassword = false;
      acct.authAbort = null;
      acct.authFlow = 'none';
      this.emit({ type: 'auth:error', message: humanError(e), scope: 'qr' });
      this.emit({ type: 'auth:status', phase: 'idle', message: '' });
      this.emit({ type: 'state' });
    }
  }

  cancelQr(accountId = 'telegram'): void {
    const acct = this.telegramAccount(accountId);
    if (acct.authAbort) {
      acct.authAbort.abort();
      acct.authAbort = null;
    }
    if (acct.pendingPwResolve) {
      const r = acct.pendingPwResolve;
      acct.pendingPwResolve = null;
      r('');
    }
  }

  // ---------- auth: telefone + codigo ----------
  async sendLoginCode(phoneRaw: string, accountId = 'telegram'): Promise<{ isCodeViaApp: boolean }> {
    const acct = this.telegramAccount(accountId);
    this.authTargetId = accountId;
    if (!this.api) throw new Error(this.apiError || 'config ausente');
    if (!acct.service || acct.authFlow !== 'phone' || !acct.authAbort) {
      if (acct.authAbort) acct.authAbort.abort();
      acct.service = acct.createService(this.api.api_id, this.api.api_hash, '');
    }
    acct.authAbort = new AbortController();
    acct.authFlow = 'phone';
    this.resetAuthSnapshot(acct);
    const phone = String(phoneRaw || '').replace(/[\s()-]/g, '');
    if (!/^\+?\d{6,15}$/.test(phone)) throw new Error('Número inválido. Use o formato +55DDNNNNNNNNN.');
    let res: { isCodeViaApp: boolean };
    try {
      res = await acct.service!.sendLoginCode(phone);
    } catch (e: any) {
      throw new Error(humanError(e));
    }
    acct.auth.phone = phone;
    acct.auth.waitingCode = true;
    acct.auth.codeViaApp = res.isCodeViaApp;
    this.emit({ type: 'auth:code-required', viaApp: res.isCodeViaApp });
    this.emit({ type: 'state' });
    return res;
  }

  async submitLoginCode(codeRaw: string, accountId = 'telegram'): Promise<{ needPassword: boolean }> {
    const acct = this.telegramAccount(accountId);
    if (!acct.service || acct.authFlow !== 'phone') throw new Error('Peça um código primeiro.');
    const code = String(codeRaw || '').trim();
    if (!code) throw new Error('Digite o código.');
    let res: { done: boolean; user?: UserInfo; needPassword?: boolean; hint?: string };
    try {
      res = await acct.service.submitLoginCode(code);
    } catch (e: any) {
      throw new Error(humanError(e));
    }
    if (res.needPassword) {
      acct.auth.waitingCode = false;
      acct.auth.waitingPassword = true;
      acct.auth.passwordScope = 'phone';
      acct.auth.passwordHint = res.hint || '';
      this.emit({ type: 'auth:password-required', hint: res.hint || '', scope: 'phone' });
      this.emit({ type: 'state' });
      return { needPassword: true };
    }
    await this.finishLogin(res.user!, acct);
    acct.authFlow = 'none';
    return { needPassword: false };
  }

  resetPhoneLogin(accountId = 'telegram'): void {
    const acct = this.telegramAccount(accountId);
    if (acct.authFlow === 'phone') {
      if (acct.authAbort) acct.authAbort.abort();
      acct.authAbort = null;
      acct.authFlow = 'none';
    }
    this.resetAuthSnapshot(acct);
    this.emit({ type: 'auth:reset' });
    this.emit({ type: 'state' });
  }

  // Usado tanto pela senha 2FA do login por telefone quanto pelo fluxo QR.
  async submitPassword(password: string, accountId = 'telegram'): Promise<void> {
    const acct = this.telegramAccount(accountId);
    const pwd = String(password || '');
    if (acct.pendingPwResolve) {
      const r = acct.pendingPwResolve;
      acct.pendingPwResolve = null;
      acct.auth.waitingPassword = false;
      this.emit({ type: 'state' });
      r(pwd);
      return;
    }
    if (!acct.service || !acct.auth.waitingPassword || acct.auth.passwordScope !== 'phone') {
      throw new Error('Nenhuma senha está sendo pedida.');
    }
    try {
      const user = await acct.service.submitPassword(pwd);
      acct.authFlow = 'none';
      acct.authAbort = null;
      await this.finishLogin(user, acct);
    } catch (e: any) {
      const msg = humanError(e);
      this.emit({ type: 'auth:error', message: msg, scope: 'phone-password' });
      this.emit({ type: 'state' });
      throw new Error(msg);
    }
  }

  // Sair = desconectar SO a conta principal (outras contas continuam).
  async logout(): Promise<void> {
    await this.disconnectAccount('telegram');
  }

  // ---------- unidade virtual (Explorer) ----------
  private iconPath(): string | undefined {
    const candidates = [
      join(process.resourcesPath || '', 'icon.ico'),
      join(__dirname, '..', 'build', 'icon.ico'),
    ];
    return candidates.find((p) => p && existsSync(p));
  }

  async mountVirtualDrive(oldRoot?: string | null): Promise<VirtualDriveInfo> {
    const root = this.settings.rootPath;
    if (!root) {
      this.driveInfo = null;
      this.emit({ type: 'state' });
      return { letter: this.settings.driveLetter || '', root: '', label: 'Merlin Driver', mounted: false, persistent: false };
    }
    if (!IS_WINDOWS) {
      // Linux: nao ha unidade virtual; o "abrir" aponta para a pasta sincronizada.
      this.driveInfo = { letter: '', root, label: 'Merlin Driver', mounted: true, persistent: true };
      this.emit({ type: 'state' });
      return this.driveInfo;
    }
    if (this.devMock) {
      this.driveInfo = inspectVirtualDrive(root, this.settings.driveLetter || '');
      this.emit({ type: 'state' });
      return this.driveInfo;
    }
    // Primeira letra livre; a letra salva e reusada enquanto estiver livre. Se estiver
    // ocupada, ensureVirtualDrive escolhe outra livre e atualizamos a persistencia aqui.
    const info = ensureVirtualDrive(root, { oldRoot: oldRoot || undefined, preferred: this.settings.driveLetter || undefined, iconPath: this.iconPath() });
    this.driveInfo = info;
    if (info.mounted && info.letter && this.settings.driveLetter !== info.letter) {
      this.settings.driveLetter = info.letter;
      saveSettings(this.settings);
    }
    if (info.mounted) this.log(`Unidade virtual ${info.letter}: apontando para ${root}`);
    else if (info.error) this.log('Unidade virtual: ' + info.error);
    this.emit({ type: 'state' });
    return info;
  }

  async openVirtualDrive(): Promise<{ ok: boolean; message?: string }> {
    if (!this.driveInfo?.mounted || !this.driveInfo.root) {
      await this.mountVirtualDrive();
    }
    const root = this.driveInfo?.root;
    if (!root) return { ok: false, message: this.driveInfo?.error || (IS_LINUX ? 'Escolha a pasta do Merlin Driver primeiro.' : 'Unidade virtual não está montada.') };
    const err = await shell.openPath(root);
    if (err) return { ok: false, message: err };
    return { ok: true };
  }

  // ---------- pasta raiz ----------
  async chooseRootFolder(): Promise<{ ok: boolean; message?: string; rootPath?: string }> {
    const home = app.getPath('home');
    const suggested = join(home, 'Merlin Driver');
    let defaultPath = this.settings.rootPath || suggested;
    if (!existsSync(defaultPath)) defaultPath = existsSync(suggested) ? suggested : home;
    const win = this.getWindow();
    const res = await dialog.showOpenDialog(win || undefined!, {
      title: 'Escolha onde o Merlin Driver vai guardar os arquivos',
      defaultPath,
      buttonLabel: 'Usar esta pasta',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, message: 'cancelado' };
    return this.setRootFolder(res.filePaths[0]);
  }

  async setRootFolder(dir: string): Promise<{ ok: boolean; message?: string; rootPath?: string }> {
    const target = resolve(dir);
    const v = await validateRootFolder(target);
    if (!v.ok) return { ok: false, message: v.message };
    try {
      await fsp.mkdir(target, { recursive: true });
    } catch (e: any) {
      return { ok: false, message: 'Não foi possível criar a pasta: ' + (e.message || e) };
    }
    const old = this.settings.rootPath;
    const sameRoot = !!old && (IS_WINDOWS ? old.toLowerCase() === target.toLowerCase() : old === target);
    if (old && !sameRoot) {
      try {
        if (IS_WINDOWS && (this.cf.ready || this.cf.root)) await this.cf.unregister();
      } catch {
        // ignora
      }
      this.helperReady = false;
      this.activeFetches.clear();
    }
    this.settings.rootPath = target;
    saveSettings(this.settings);
    this.localPending.clear();
    this.localFailedUntil.clear();
    this.localDone.clear();
    this.lastLocalDirsSig = '';
    this.startLocalWatcher();
    void this.mountVirtualDrive(old);
    this.emit({ type: 'state' });
    if (this.anyConnected()) void this.syncNow();
    return { ok: true, rootPath: target };
  }

  // ---------- sincronizacao de metadados (layout limpo v2) ----------
  private async ensureChannel(acct: TelegramAccount = this.account): Promise<void> {
    if (!acct.service) throw new Error(`${this.providerLabel(acct.id)} desconectado.`);
    if (acct.channel) {
      // renomeia o canal legado "Merlin Drive" para "Merlin Driver" (melhor esforco)
      if (acct.channel.title !== CHANNEL_TITLE) {
        const renamed = await acct.call(() => acct.service!.renameChannel(acct.channel!, CHANNEL_TITLE));
        if (renamed.title !== acct.channel.title) {
          acct.channel = renamed;
          saveSettings(this.settings);
        }
      }
      acct.service.setChannel(acct.channel);
      return;
    }
    const ref = await acct.call(() => acct.service!.findOrCreateChannel());
    const renamed = await acct.call(() => acct.service!.renameChannel(ref, CHANNEL_TITLE));
    acct.channel = renamed;
    saveSettings(this.settings);
    acct.service.setChannel(renamed);
    // canal novo/redescoberto: o indice local pode estar vazio ou de outra conta; rele o historico do zero
    acct.cursor = 0;
    this.emit({ type: 'state' });
  }

  private async ensureIndexChannel(create: boolean, acct: TelegramAccount = this.account): Promise<{ id: string; accessHash: string; title: string } | null> {
    if (!acct.service) throw new Error(`${this.providerLabel(acct.id)} desconectado.`);
    if (acct.indexChannel) return acct.indexChannel;
    // com create=false apenas procura um canal de indice existente (nao cria vazio em contas novas)
    const ref = await acct.call(() => acct.service!.findOrCreateIndexChannel(create));
    if (!ref) return null;
    acct.indexChannel = ref;
    saveSettings(this.settings);
    this.emit({ type: 'state' });
    return ref;
  }

  // Limpa as legendas JSON e as mensagens de cabecalho da v1.1 no canal principal, remove os
  // placeholders antigos (ex.: CUMBIA) e recria tudo no layout <Categoria>/<arquivo>.
  // Idempotente: so marca layout=2 depois de limpar o canal e o indice local.
  private async migrateLegacyLayout(): Promise<void> {
    if (!this.tg) return;
    if (this.db.getMeta('layout') === '2') return;
    this.log('Organizando o canal: removendo legendas técnicas e separando arquivos por tipo…');
    const msgs = await this.tg.fetchHistory(0);
    const pathById = new Map<string, string>();
    const legacyHeads = new Map<string, { path: string; size: number; sha: string; mtime: number; n: number }>();
    const legacyParts = new Map<string, Array<{ msgId: number; idx: number; size: number }>>();
    for (const m of msgs) {
      const meta = parseLegacyMeta(m.text);
      if (meta?.kind === 'head') {
        const id = String(meta.obj.id || '');
        const rel = normalizeRel(String(meta.obj.p || ''));
        pathById.set(id, rel);
        legacyHeads.set(id, {
          path: rel,
          size: Number(meta.obj.s || 0),
          sha: String(meta.obj.h || ''),
          mtime: Number(meta.obj.m || 0),
          n: Number(meta.obj.n || 1),
        });
      }
    }
    const deleteIds: number[] = [];
    const captionIds: number[] = [];
    let hadLegacyManifest = false;
    for (const m of msgs) {
      const meta = parseLegacyMeta(m.text);
      if (!meta) continue;
      if (meta.kind === 'head' || meta.kind === 'manifest') {
        deleteIds.push(m.id);
        if (meta.kind === 'manifest') hadLegacyManifest = true;
        continue;
      }
      if (meta.kind === 'part' && m.doc) {
        const fid = String(meta.obj.id || '');
        const oldPath = pathById.get(fid) || '';
        if (oldPath && isInternalPath(oldPath)) {
          // instalador de atualizacao antigo: sai do canal junto com o cabecalho JSON
          deleteIds.push(m.id);
        } else {
          captionIds.push(m.id);
          const arr = legacyParts.get(fid) || [];
          arr.push({ msgId: m.id, idx: Number(meta.obj.i || 0), size: Number(meta.obj.s || m.doc.size || 0) });
          legacyParts.set(fid, arr);
        }
      }
    }
    // arquivos multiparte antigos: preserva os vinculos entre as partes num registro no canal de indice
    // ANTES de apagar cabecalhos/legendas; se falhar, a migracao aborta e tenta de novo na proxima sync.
    this.indexRecordMsgs.clear();
    this.mainDocsCache.clear();
    this.indexDocsCache.clear();
    let idxRef: { id: string; accessHash: string; title: string } | null = null;
    for (const [fid, head] of legacyHeads) {
      if (!(head.n > 1) || !head.path || isInternalPath(head.path)) continue;
      const parts = (legacyParts.get(fid) || []).filter((p) => p.msgId > 0 && p.size > 0).sort((a, b) => a.idx - b.idx);
      if (parts.length !== head.n) continue;
      const total = parts.reduce((a, p) => a + p.size, 0);
      if (head.size > 0 && total !== head.size) continue;
      const rel = categoryPathForFile(basename(head.path));
      if (!idxRef) idxRef = await this.ensureIndexChannel(true);
      if (!idxRef) throw new Error('Não foi possível preparar o canal de índice para preservar arquivos multiparte.');
      const rec = makeFileMetaRecord({
        id: fid, path: rel, size: head.size || total, sha256: head.sha, mtime: head.mtime,
        channel: 'main', parts: parts.map((p) => ({ msgId: p.msgId, size: p.size })),
      });
      const text = JSON.stringify(rec);
      if (text.length > 4096) continue;
      const recMsgId = await this.tg.sendText(text, idxRef);
      this.indexRecordMsgs.set(fid, recMsgId);
    }
    if (deleteIds.length) await this.tg.deleteMessages(deleteIds);
    if (hadLegacyManifest) {
      this.log('Manifesto de atualização antigo removido do canal; publique a atualização novamente se precisar.');
    }
    let captionFailures = 0;
    for (const id of captionIds) {
      try {
        await this.tg.editMessageCaption(id, '');
      } catch (e: any) {
        captionFailures++;
        this.log(`Não foi possível limpar a legenda da mensagem ${id}: ${humanError(e)}`);
      }
    }
    if (captionFailures > 0) {
      throw new Error(`Não foi possível limpar ${captionFailures} legenda(s) antigas; a organização será retomada na próxima sincronização.`);
    }
    // remove os placeholders antigos que mudarao de caminho e preserva os pinos pelo nome do arquivo
    const oldFiles = this.db.listCompleteFiles().filter((f) => !isInternalPath(f.path));
    const oldPaths = new Set<string>(oldFiles.map((f) => f.path));
    for (const [, h] of legacyHeads) {
      if (h.path && !isInternalPath(h.path)) oldPaths.add(h.path);
    }
    const mappedPinned = new Set<string>();
    for (const p of this.settings.pinned) {
      mappedPinned.add(categoryPathForFile(basename(p)));
    }
    for (const oldPath of oldPaths) {
      const newRel = categoryPathForFile(basename(oldPath));
      if (newRel === oldPath) continue;
      if (IS_WINDOWS) {
        try {
          await this.cf.remove(oldPath);
        } catch {
          // placeholder pode nao existir
        }
      }
    }
    const oldDirs = new Set<string>();
    for (const oldPath of oldPaths) {
      const segs = oldPath.split('/');
      segs.pop();
      let acc = '';
      for (const s of segs) {
        acc = acc ? acc + '/' + s : s;
        oldDirs.add(acc);
      }
    }
    const sortedDirs = Array.from(oldDirs).sort((a, b) => b.split('/').length - a.split('/').length || a.localeCompare(b));
    for (const d of sortedDirs) {
      if (d.split('/').length === 1 && isCategoryName(d)) continue;
      if (IS_WINDOWS) {
        try {
          await this.cf.remove(d);
        } catch {
          // diretorio pode conter arquivos nao gerenciados ou nao existir
        }
      }
    }
    this.db.clearIndex();
    this.needsRecreate.clear();
    this.settings.pinned = Array.from(mappedPinned);
    this.settings.disabledFolders = this.settings.disabledFolders.filter((d) => isCategoryName(d));
    saveSettings(this.settings);
    this.db.setMeta('layout', '2');
    this.log('Canal limpo e arquivos reorganizados por tipo.');
  }

  // Le as novidades do canal de indice: manifesto de atualizacao, registros multiparte e docs.
  private async readIndexChanges(acct: TelegramAccount = this.account): Promise<{ records: FileMetaRecord[]; ops: Array<{ kind: 'rename' | 'delete'; id: string; path?: string }>; skipMainPartIds: Set<number>; prevCursor: number; maxId: number }> {
    const empty = { records: [] as FileMetaRecord[], ops: [] as Array<{ kind: 'rename' | 'delete'; id: string; path?: string }>, skipMainPartIds: new Set<number>(), prevCursor: 0, maxId: 0 };
    if (!acct.service || !acct.indexChannel) return empty;
    const prevCursor = acct.idxCursor;
    let msgs: HistoryMessage[];
    try {
      msgs = await acct.call(() => acct.service!.fetchHistory(prevCursor, acct.indexChannel));
    } catch (e: any) {
      const m = String(e?.errorMessage || e?.message || '');
      if (/CHANNEL_INVALID|CHANNEL_PRIVATE/.test(m)) {
        this.log('Canal de índice inválido; ele será recriado quando necessário.');
        acct.indexChannel = null;
        saveSettings(this.settings);
        return empty;
      }
      throw e;
    }
    if (!msgs.length) return empty;
    const skipMainPartIds = new Set<number>();
    const records: FileMetaRecord[] = [];
    const ops: Array<{ kind: 'rename' | 'delete'; id: string; path?: string }> = [];
    for (const m of msgs) {
      if (m.doc) acct.indexDocsCache.set(m.id, m.doc);
      const text = (m.text || '').trim();
      if (!text || text[0] !== '{') continue;
      let obj: any;
      try {
        obj = JSON.parse(text);
      } catch {
        continue;
      }
      if (!obj) continue;
      if (obj.k === 'u') {
        // Auto-update e do app/conta principal: manifesto em conta extra e ignorado.
        if (acct.id !== 'telegram') continue;
        const manifest = parseUpdateManifest(obj);
        if (manifest) {
          // um manifesto por sistema: publicar o Linux nao apaga o do Windows e vice-versa
          this.db.setMeta(`updateManifest:${manifest.app}`, JSON.stringify(manifest));
          this.db.setMeta(`manifestMsgId:${manifest.app}`, String(m.id));
          if (manifest.app === PLATFORM) this.manifestMsgId = m.id;
          this.log(`Atualização ${manifest.app} publicada no canal: v${manifest.ver}`);
        }
      } else if (obj.k === 'r' && obj.v === 2 && typeof obj.id === 'string' && typeof obj.p === 'string') {
        // renomeacao/lixeira/restauracao logica persistida no canal de indice
        ops.push({ kind: 'rename', id: obj.id, path: normalizeRel(obj.p) });
      } else if (obj.k === 'd' && obj.v === 2 && typeof obj.id === 'string') {
        // lapide de exclusao definitiva (impede ressurreicao na reconstrucao do indice)
        ops.push({ kind: 'delete', id: obj.id });
      } else if (obj.k === 'm') {
        const rec = parseFileMetaRecord(obj);
        if (rec) {
          records.push(rec);
          acct.indexRecordMsgs.set(rec.id, m.id);
          if (rec.ch === 'main') for (const [msgId] of rec.d) skipMainPartIds.add(msgId);
        }
      }
    }
    return { records, ops, skipMainPartIds, prevCursor, maxId: msgs[msgs.length - 1].id };
  }

  private async applyFileRecords(records: FileMetaRecord[], acct: TelegramAccount = this.account): Promise<void> {
    if (!acct.service || !records.length) return;
    for (const rec of records) {
      const rel = withAccountFolder(normalizeRel(rec.p), this.entryOf(acct.id));
      if (!rel) continue;
      const partIds = rec.d.map((x) => x[0]);
      // registro posterior a partes que ja tinham virado arquivos avulsos: remove os avulsos
      const partSet = new Set(partIds);
      for (const f of this.db.listCompleteFiles()) {
        if (f.provider !== acct.id || f.id === rec.id) continue;
        const ps = this.db.getParts(f.id);
        if (ps.length === 1 && ps[0].src === 'main' && partSet.has(ps[0].msgId)) this.db.removeFile(f.id);
      }
      const locs = new Map<number, HistoryPartDoc>();
      const cache = rec.ch === 'idx' ? acct.indexDocsCache : acct.mainDocsCache;
      for (const id of partIds) {
        const loc = cache.get(id);
        if (loc) locs.set(id, loc);
      }
      const missing = partIds.filter((id) => !locs.has(id));
      if (missing.length) {
        const target = rec.ch === 'idx' ? acct.indexChannel : acct.channel;
        const fetched = await acct.call(() => acct.service!.getMessagesHistory(missing, target));
        for (const m of fetched) {
          if (!m.doc) continue;
          locs.set(m.id, m.doc);
          if (rec.ch === 'idx') acct.indexDocsCache.set(m.id, m.doc);
          else acct.mainDocsCache.set(m.id, m.doc);
        }
      }
      if (locs.size !== partIds.length) {
        this.log(`Registro ${rec.id}: partes ausentes no canal (${locs.size}/${partIds.length}); ignorado.`);
        continue;
      }
      const existing = this.db.getFileById(rec.id);
      if (existing) this.db.removeFile(rec.id);
      let idx = 0;
      for (const [msgId, size] of rec.d) {
        const loc = locs.get(msgId)!;
        this.db.upsertPart({
          fileId: rec.id, idx, size, sha256: rec.h || '', msgId,
          docId: loc.docId, accessHash: loc.accessHash, fileRef: loc.fileRef, dcId: loc.dcId,
          kind: loc.kind || 'doc', thumb: loc.thumb || '', src: rec.ch,
        });
        idx++;
      }
      const res = this.db.upsertHead({
        id: rec.id, path: rel, provider: acct.id, size: rec.s, sha256: rec.h || '', mtime: rec.m || Math.floor(Date.now() / 1000),
        parts: rec.d.length, headMsgId: 0,
      });
      if (res.path !== rel) this.needsRecreate.add(res.path);
    }
  }

  // Indexa qualquer documento ou foto presente no canal principal (inclusive enviados pelo
  // Telegram oficial): o caminho sai do nome do arquivo e do tipo (Categoria/nome).
  private processMainHistory(msgs: HistoryMessage[], skipPartIds: Set<number>, acct: TelegramAccount = this.account): void {
    for (const m of msgs) {
      if (!m.doc) continue;
      acct.mainDocsCache.set(m.id, m.doc);
      if (skipPartIds.has(m.id)) continue;
      // ja indexado (ex.: arquivo importado pelo app e ainda nao alcancado pelo cursor)
      if (this.db.getPartByMsgId(m.id, 'main', acct.id)) continue;
      const doc = m.doc;
      const fallback = fallbackDocName(m.id, doc.mime || '');
      const rawName = doc.fileName || fallback;
      const name = sanitizeFileName(rawName, fallback);
      const rel = withAccountFolder(deriveRelPath(name, fallback), this.entryOf(acct.id));
      const size = Math.max(1, Number(doc.size || 0));
      const id = acct.id === 'telegram' ? `tg-${m.id}-${doc.docId}` : prefixedFileId(acct.id, `tg-${m.id}-${doc.docId}`);
      this.db.upsertPart({
        fileId: id, idx: 0, size, sha256: '', msgId: m.id,
        docId: doc.docId, accessHash: doc.accessHash, fileRef: doc.fileRef, dcId: doc.dcId,
        kind: doc.kind || 'doc', thumb: doc.thumb || '', src: 'main',
      });
      const res = this.db.upsertHead({
        id, path: rel, provider: acct.id, size, sha256: '', mtime: m.date || Math.floor(Date.now() / 1000), parts: 1, headMsgId: 0,
      });
      if (res.path !== rel) this.needsRecreate.add(res.path);
    }
  }

  async syncNow(manual = false): Promise<void> {
    if (!this.devMock && !this.anyConnected()) return;
    if (this.syncPromise) {
      this.syncQueued = true;
      if (manual) this.syncQueuedManual = true;
      if (manual && !this.syncingManual) {
        this.syncingManual = true;
        this.emit({ type: 'state' });
      }
      return this.syncPromise;
    }
    this.syncing = true;
    this.syncingManual = manual;
    this.syncError = '';
    this.emit({ type: 'state' });
    this.syncPromise = (async () => {
      try {
        await this.doSync(manual);
      } catch (e: any) {
        this.syncError = humanError(e);
        this.log('sync: ' + this.syncError);
      } finally {
        this.syncing = false;
        this.syncingManual = false;
        this.syncPromise = null;
        this.emit({ type: 'state' });
      }
    })();
    await this.syncPromise;
    // O botao Sincronizar (e o polling de 15s) tambem varrem a pasta local: arquivo novo
    // colocado pelo Explorer sobe aqui mesmo se o fs.watch nao tiver disparado a tempo.
    await this.scanLocalChanges();
    void this.maybeAutoUpdate('sync');
    if (this.syncQueued) {
      this.syncQueued = false;
      const queuedManual = this.syncQueuedManual;
      this.syncQueuedManual = false;
      await this.syncNow(queuedManual);
    }
  }

  private async doSync(manual = false): Promise<void> {
    if (this.devMock) {
      await this.ensureHelper();
      await this.reconcile();
      return;
    }
    if (!this.settings.rootPath) return;
    await this.ensureHelper();
    await this.syncProviders(manual);
    // Cada conta Telegram sincroniza o proprio canal/indice; erro numa
    // conta nao impede as outras (registrado e segue).
    let firstError: any = null;
    for (const acct of Array.from(this.telegramAccounts.values())) {
      if (!acct.service || !acct.loggedIn) continue;
      try {
        await this.syncTelegramAccount(acct);
      } catch (e: any) {
        this.log(`sync ${this.providerLabel(acct.id)}: ${humanError(e)}`);
        if (!firstError) firstError = e;
      }
    }
    await this.reconcile();
    if (firstError && !this.anyExternalConnected() && this.telegramAccounts.size <= 1) throw firstError;
  }

  private async syncTelegramAccount(acct: TelegramAccount): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await this.ensureChannel(acct);
        if (!acct.indexChannel && !acct.indexLookupDone) {
          acct.indexLookupDone = true;
          await this.ensureIndexChannel(false, acct);
        }
        await this.ensureHelper();
        // Migracao de layout legado e so da conta principal.
        if (acct.id === 'telegram' && this.db.getMeta('layout') !== '2') await this.migrateLegacyLayout();
        const idx = await this.readIndexChanges(acct);
        const cursor = acct.cursor;
        const msgs = await acct.call(() => acct.service!.fetchHistory(cursor));
        if (msgs.length) {
          this.processMainHistory(msgs, idx.skipMainPartIds, acct);
          const maxId = msgs[msgs.length - 1].id;
          if (maxId > cursor) acct.cursor = maxId;
        }
        if (idx.records.length) await this.applyFileRecords(idx.records, acct);
        for (const op of idx.ops) {
          const file = this.db.getFileById(op.id) || this.db.getFileById(prefixedFileId(acct.id, op.id));
          if (!file || file.provider !== acct.id) continue;
          if (op.kind === 'delete') {
            this.db.removeFile(file.id);
          } else if (op.path) {
            const target = withAccountFolder(op.path, this.entryOf(acct.id));
            if (file.path !== target && !this.db.getFileByPath(target, acct.id)) {
              this.db.renameFile(file.id, target);
              this.needsRecreate.add(target);
            }
          }
        }
        if (idx.maxId > idx.prevCursor) acct.idxCursor = idx.maxId;
        return;
      } catch (e: any) {
        const m = String(e?.errorMessage || e?.message || '');
        if (attempt === 0 && /CHANNEL_INVALID|CHANNEL_PRIVATE/.test(m)) {
          this.log(`Canal salvo invalido (${acct.id}); procurando/criando canal novamente e reconstruindo o indice dela.`);
          acct.channel = null;
          saveSettings(this.settings);
          acct.service?.setChannel(null);
          this.db.clearIndex(acct.id);
          continue;
        }
        throw e;
      }
    }
  }

  async rebuildIndex(accountId = 'telegram'): Promise<{ ok: boolean; message?: string }> {
    const acct = this.telegramAccount(accountId);
    if (!acct.service || !acct.loggedIn) return { ok: false, message: 'Entre nesta conta do Telegram primeiro.' };
    this.db.clearIndex(acct.id);
    this.needsRecreate.clear();
    acct.indexRecordMsgs.clear();
    acct.mainDocsCache.clear();
    acct.indexDocsCache.clear();
    if (acct.id === 'telegram') this.manifestMsgId = 0;
    await this.syncNow();
    return { ok: !this.syncError, message: this.syncError || undefined };
  }

  private isEnabled(rel: string): boolean {
    const segs = rel.split('/');
    let acc = '';
    for (let i = 0; i < segs.length - 1; i++) {
      acc = acc ? acc + '/' + segs[i] : segs[i];
      if (this.settings.disabledFolders.includes(acc)) return false;
    }
    return true;
  }

  private async reconcile(): Promise<void> {
    if (!IS_WINDOWS) return this.reconcileLocal();
    if (!this.cf.ready || !this.settings.rootPath) return;
    const root = this.settings.rootPath;
    // arquivos internos (.updates/...) existem no indice para o atualizador, mas nunca viram placeholders
    const all = this.db.listCompleteFiles().filter((f) => !isInternalPath(f.path));

    // limpa pinos de arquivos que sumiram do indice
    const present = new Set(all.map((f) => f.path));
    const beforePin = this.settings.pinned.length;
    this.settings.pinned = this.settings.pinned.filter((p) => present.has(p));
    if (this.settings.pinned.length !== beforePin) saveSettings(this.settings);

    // pastas desmarcadas no sync seletivo: remove copia local
    for (const folder of this.settings.disabledFolders) {
      const full = safeJoin(root, folder);
      if (full && existsSync(full)) {
        await fsp.rm(full, { recursive: true, force: true }).catch(() => undefined);
      }
    }

    const desired = all.filter((f) => this.isEnabled(f.path));
    const desiredPaths = new Set(desired.map((f) => f.path));

    // arquivos substituidos (mesmo caminho, novo id): recria o placeholder
    for (const rel of Array.from(this.needsRecreate)) {
      try {
        await this.cf.remove(rel);
      } catch {
        // ignora
      }
      this.needsRecreate.delete(rel);
    }

    // remove placeholders de arquivos que nao sao mais desejados
    for (const f of all) {
      if (desiredPaths.has(f.path)) continue;
      if (topFolderOf(f.path) && this.settings.disabledFolders.includes(topFolderOf(f.path))) continue;
      const full = safeJoin(root, f.path);
      if (full && existsSync(full)) {
        try {
          await this.cf.remove(f.path);
        } catch {
          await fsp.unlink(full).catch(() => undefined);
        }
      }
    }

    // diretorios necessarios (placeholders de pasta)
    const dirs = new Set<string>();
    for (const f of desired) {
      const segs = f.path.split('/');
      segs.pop();
      let acc = '';
      for (const s of segs) {
        acc = acc ? acc + '/' + s : s;
        dirs.add(acc);
      }
    }
    const dirList = Array.from(dirs).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
    const items: PlaceholderItem[] = [];
    const now = Math.floor(Date.now() / 1000);
    for (const d of dirList) {
      const full = safeJoin(root, d);
      if (full && !existsSync(full)) items.push({ rel: d, size: 0, isDir: true, mtime: now });
    }

    // arquivos: cria placeholder se falta ou se o tamanho mudou
    const toPin: string[] = [];
    for (const f of desired) {
      const full = safeJoin(root, f.path);
      if (!full) continue;
      let lst: Stats | null = null;
      try {
        lst = await fsp.lstat(full);
      } catch {
        lst = null;
      }
      if (lst && lst.isDirectory()) {
        await fsp.rm(full, { recursive: true, force: true }).catch(() => undefined);
        lst = null;
      }
      if (lst && !lst.isFile()) lst = null;
      if (lst && lst.size !== f.size) {
        try {
          await this.cf.remove(f.path);
        } catch {
          await fsp.unlink(full).catch(() => undefined);
        }
        lst = null;
      }
      if (!lst) items.push({ rel: f.path, size: f.size, isDir: false, mtime: f.mtime });
      if (this.settings.pinned.includes(f.path)) toPin.push(f.path);
    }

    if (items.length) {
      const res = await this.cf.createItems(items);
      if (res.failed > 0) {
        this.log(`Placeholders: ${res.created} criados, ${res.skipped} existentes, ${res.failed} falhas`);
      }
    }
    for (const rel of toPin) {
      try {
        await this.cf.setPin(rel, true);
      } catch {
        // ignora
      }
    }
  }

  // Linux: pasta sincronizada comum, sem placeholder nativo (FUSE e etapa futura).
  // Cria as pastas de categoria, mantem copias locais ja baixadas, baixa os fixados
  // e remove copias de pastas desmarcadas/arquivos que sairam do indice. Arquivo nao
  // baixado simplesmente nao existe no disco: baixa pelo app (abrir/fixar) ou painel.
  private async reconcileLocal(): Promise<void> {
    const root = this.settings.rootPath;
    if (!root || !this.helperReady) return;
    const all = this.db.listCompleteFiles().filter((f) => !isInternalPath(f.path));
    const present = new Set(all.map((f) => f.path));
    const beforePin = this.settings.pinned.length;
    this.settings.pinned = this.settings.pinned.filter((x) => present.has(x));
    if (this.settings.pinned.length !== beforePin) saveSettings(this.settings);
    for (const folder of this.settings.disabledFolders) {
      const full = safeJoin(root, folder);
      if (full && existsSync(full)) await fsp.rm(full, { recursive: true, force: true }).catch(() => undefined);
    }
    const desired = all.filter((f) => this.isEnabled(f.path));
    const desiredPaths = new Set(desired.map((f) => f.path));
    for (const rel of Array.from(this.needsRecreate)) {
      const full = safeJoin(root, rel);
      if (full) await fsp.unlink(full).catch(() => undefined);
      this.needsRecreate.delete(rel);
    }
    for (const f of all) {
      if (desiredPaths.has(f.path)) continue;
      if (topFolderOf(f.path) && this.settings.disabledFolders.includes(topFolderOf(f.path))) continue;
      const full = safeJoin(root, f.path);
      if (full) await fsp.unlink(full).catch(() => undefined);
    }
    const dirs = new Set<string>();
    for (const f of desired) {
      const segs = f.path.split('/');
      segs.pop();
      let acc = '';
      for (const seg of segs) { acc = acc ? acc + '/' + seg : seg; dirs.add(acc); }
    }
    for (const d of dirs) {
      const full = safeJoin(root, d);
      if (full) await fsp.mkdir(full, { recursive: true }).catch(() => undefined);
    }
    for (const f of desired) {
      const full = safeJoin(root, f.path);
      if (!full) continue;
      let lst: Stats | null = null;
      try { lst = await fsp.lstat(full); } catch { lst = null; }
      if (lst && !lst.isFile()) {
        await fsp.rm(full, { recursive: true, force: true }).catch(() => undefined);
        lst = null;
      }
      if (lst && lst.size !== f.size && !this.linuxDownloads.has(f.path)) {
        // copia parcial/corrompida ou substituida no canal: remove; fixado baixa de novo
        await fsp.unlink(full).catch(() => undefined);
        lst = null;
      }
      if (!lst && this.settings.pinned.includes(f.path)) this.queueLinuxDownload(f.path);
    }
  }

  private queueLinuxDownload(rel: string): void {
    if (this.linuxDownloads.has(rel) || this.hydrateQueue.includes(rel)) return;
    this.hydrateQueue.push(rel);
    this.hydratePump();
  }

  // Baixa o arquivo inteiro para a pasta sincronizada (temporario + rename atomico).
  async downloadFileToDisk(relRaw: string): Promise<{ ok: boolean; message?: string }> {
    const rel = normalizeRel(relRaw);
    const file = this.db.getFileByPath(rel);
    const root = this.settings.rootPath;
    if (!file || !root) return { ok: false, message: 'Arquivo não encontrado no índice.' };
    const full = safeJoin(root, rel);
    if (!full) return { ok: false, message: 'Caminho inválido.' };
    try {
      const st = await fsp.stat(full).catch(() => null);
      if (st && st.isFile() && st.size === file.size) return { ok: true };
      await fsp.mkdir(dirname(full), { recursive: true });
      const tmp = join(dirname(full), `.merlin-download-${randomBytes(6).toString('hex')}.part`);
      const prog = { done: 0, total: file.size };
      this.linuxDownloads.set(rel, prog);
      this.emit({ type: 'state' });
      const fh = await fsp.open(tmp, 'w');
      try {
        const onChunk = async (piece: Buffer): Promise<boolean> => {
          await fh.write(piece);
          prog.done += piece.length;
          this.scheduleState();
          return true;
        };
        if (this.devMock) await this.streamSyntheticZeros(file.size, 0, file.size, onChunk);
        else await this.streamFileRange(file, 0, file.size, onChunk);
        await fh.close();
        if (prog.done !== file.size) throw new Error('download incompleto');
        await fsp.rename(tmp, full);
        const when = new Date((file.mtime || Math.floor(Date.now() / 1000)) * 1000);
        await fsp.utimes(full, when, when).catch(() => undefined);
        this.localDone.set(rel.toLowerCase(), `${file.size}:${when.getTime()}`);
      } catch (e) {
        await fh.close().catch(() => undefined);
        await fsp.rm(tmp, { force: true }).catch(() => undefined);
        throw e;
      } finally {
        this.linuxDownloads.delete(rel);
        this.emit({ type: 'state' });
      }
      return { ok: true };
    } catch (e: any) {
      return { ok: false, message: humanError(e) };
    }
  }

  // ---------- observador da pasta local (arquivos/pastas criados pelo Explorer) ----------
  private stopLocalFsWatcher(): void {
    if (this.localFsDebounce) {
      clearTimeout(this.localFsDebounce);
      this.localFsDebounce = null;
    }
    if (this.localFsWatcher) {
      try {
        this.localFsWatcher.close();
      } catch {
        // ja fechado
      }
      this.localFsWatcher = null;
    }
  }

  private startLocalWatcher(): void {
    if (this.devMock) return;
    if (!this.localWatchTimer) {
      this.localWatchTimer = setInterval(() => {
        void this.scanLocalChanges();
      }, 2500);
      this.localWatchTimer.unref?.();
    }
    // watchdog do sistema de arquivos: reage em ~1s ao que o Explorer cria/renomeia;
    // o polling de 2,5s cobre eventos perdidos e a espera de estabilizacao de copia.
    this.stopLocalFsWatcher();
    const root = this.settings.rootPath;
    if (root && existsSync(root)) {
      try {
        const w = watch(root, { recursive: true }, () => {
          if (this.localFsDebounce) return;
          this.localFsDebounce = setTimeout(() => {
            this.localFsDebounce = null;
            void this.scanLocalChanges();
          }, 700);
          this.localFsDebounce.unref?.();
        });
        w.on('error', () => {
          try {
            w.close();
          } catch {
            // ignora
          }
          if (this.localFsWatcher === w) this.localFsWatcher = null;
        });
        this.localFsWatcher = w;
      } catch {
        this.localFsWatcher = null; // sem fs.watch recursivo: fica so o polling
      }
    }
    void this.scanLocalChanges();
  }

  private async listTopDiskDirs(root: string): Promise<string[]> {
    try {
      const entries = await fsp.readdir(root, { withFileTypes: true });
      return entries
        .filter((e) => e.isDirectory() && !isIgnoredLocalDir(e.name))
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b));
    } catch {
      return [];
    }
  }

  private async collectDiskFiles(root: string): Promise<Array<{ abs: string; rel: string; size: number; mtimeMs: number }>> {
    const out: Array<{ abs: string; rel: string; size: number; mtimeMs: number }> = [];
    const visit = async (dir: string, prefix: string): Promise<void> => {
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (e.isDirectory()) {
          if (isIgnoredLocalDir(e.name)) continue;
          await visit(join(dir, e.name), prefix ? `${prefix}/${e.name}` : e.name);
        } else if (e.isFile()) {
          if (isIgnoredLocalName(e.name)) continue;
          const abs = join(dir, e.name);
          let st: Stats;
          try {
            st = await fsp.lstat(abs);
          } catch {
            continue;
          }
          if (!st.isFile() || st.isSymbolicLink()) continue;
          out.push({ abs, rel: prefix ? `${prefix}/${e.name}` : e.name, size: st.size, mtimeMs: st.mtimeMs });
        }
      }
    };
    await visit(root, '');
    return out;
  }

  private uniqueLocalTarget(targetRaw: string, used: Set<string>, dbLower: Set<string>, diskRelLower: string): string {
    const rel = normalizeRel(targetRaw);
    const free = (cand: string): boolean => {
      const low = cand.toLowerCase();
      if (dbLower.has(low) || used.has(low)) return false;
      if (low === diskRelLower) return true;
      const full = safeJoin(this.settings.rootPath || '', cand);
      return !full || !existsSync(full);
    };
    if (free(rel)) return rel;
    const slash = rel.lastIndexOf('/');
    const dir = slash >= 0 ? rel.slice(0, slash + 1) : '';
    const base = slash >= 0 ? rel.slice(slash + 1) : rel;
    const dot = base.lastIndexOf('.');
    const stem = dot > 0 ? base.slice(0, dot) : base;
    const ext = dot > 0 ? base.slice(dot) : '';
    for (let n = 2; n < 10000; n++) {
      const cand = `${dir}${stem} (${n})${ext}`;
      if (free(cand)) return cand;
    }
    return `${dir}${stem} (${Date.now()})${ext}`;
  }

  private async pruneEmptyLocalDirs(startDir: string, root: string): Promise<void> {
    const rootRes = resolve(root);
    let cur = resolve(startDir);
    const inside = (p: string) => p.toLowerCase() === rootRes.toLowerCase() || p.toLowerCase().startsWith(rootRes.toLowerCase() + sep);
    while (cur.toLowerCase() !== rootRes.toLowerCase() && inside(cur)) {
      const parent = dirname(cur);
      const isTop = parent.toLowerCase() === rootRes.toLowerCase();
      // nunca apaga uma pasta de categoria (Aplicativos, Fotos...) para nao piscar no Explorer
      if (isTop && canonicalCategoryName(basename(cur))) break;
      try {
        const entries = await fsp.readdir(cur);
        if (entries.length) break;
        await fsp.rmdir(cur);
      } catch {
        break;
      }
      cur = parent;
    }
  }

  private async scanLocalChanges(): Promise<void> {
    if (this.stopping || this.localScanning) return;
    const root = this.settings.rootPath;
    if (!root) return;
    this.localScanning = true;
    try {
      // pastas novas no topo (inclusive vazias) aparecem na UI na proxima atualizacao de estado
      const topDirs = await this.listTopDiskDirs(root);
      const sig = topDirs.map((d) => d.toLowerCase()).join('|');
      if (sig !== this.lastLocalDirsSig) {
        const first = this.lastLocalDirsSig === '';
        this.lastLocalDirsSig = sig;
        if (!first || topDirs.length > 0) this.emit({ type: 'state' });
      }
      if (this.devMock) return;
      if (!this.anyConnected() || !this.helperReady || this.uploading || this.syncing) return;

      const allFiles = await this.collectDiskFiles(root);
      const dbLower = new Set(this.db.listCompleteFiles().map((f) => f.path.toLowerCase()));
      const now = Date.now();
      const seen = new Set<string>();
      const ready: Array<{ abs: string; rel: string; size: number; mtimeMs: number; key: string }> = [];
      for (const f of allFiles) {
        const relNorm = normalizeDiskRel(f.rel);
        const key = relNorm.toLowerCase();
        seen.add(key);
        if (dbLower.has(key) || this.localDone.get(key) === `${f.size}:${f.mtimeMs}`) {
          this.localPending.delete(key);
          continue;
        }
        if (f.size <= 0) {
          this.localPending.delete(key);
          continue;
        }
        // espera o tamanho/mtime ficarem estaveis (copia ainda em andamento)
        const prev = this.localPending.get(key);
        if (!prev || prev.size !== f.size || prev.mtimeMs !== f.mtimeMs) {
          this.localPending.set(key, { size: f.size, mtimeMs: f.mtimeMs, since: now });
          continue;
        }
        if (now - prev.since < 1500) continue;
        if ((this.localFailedUntil.get(key) || 0) > now) continue;
        // placeholder CfAPI fora do indice (ex.: arquivo apagado manualmente) nao e novidade local
        let isPlaceholder = false;
        if (IS_WINDOWS) {
          try {
            const st = await this.cf.stat(relNorm);
            if (st.exists) isPlaceholder = true;
          } catch {
            // se o helper nao responder, trata como arquivo local
          }
        }
        if (isPlaceholder) {
          this.localPending.delete(key);
          continue;
        }
        ready.push({ abs: f.abs, rel: relNorm, size: f.size, mtimeMs: f.mtimeMs, key });
      }
      for (const k of Array.from(this.localPending.keys())) if (!seen.has(k)) this.localPending.delete(k);
      for (const k of Array.from(this.localDone.keys())) if (!seen.has(k)) this.localDone.delete(k);
      if (!ready.length) return;

      if (IS_WINDOWS) {
        this.emit({
          type: 'toast',
          kind: 'info',
          message:
            'Enviando para a nuvem — depois do envio, apenas a cópia dentro do Merlin Driver é apagada; seu arquivo original fora daqui não é afetado. Dica: use copiar e colar para cá para manter o original (recortar e colar também funciona).',
        });
        this.log(
          'Arquivo(s) do Explorer serão enviados à nuvem; apenas a cópia dentro do Merlin Driver será apagada após o envio (copiar e colar mantém o original intacto; recortar e colar também funciona).',
        );
      } else {
        this.emit({ type: 'toast', kind: 'info', message: 'Enviando para a nuvem — a cópia na pasta do Merlin Driver é mantida neste computador.' });
        this.log('Arquivo(s) da pasta serão enviados à nuvem e a cópia local será mantida na pasta de categoria.');
      }
      this.uploading = true;
      this.upload = null;
      this.emit({ type: 'state' });
      let imported = 0;
      const used = new Set<string>();
      const disableAfter = new Set<string>();
      try {
        for (let i = 0; i < ready.length; i++) {
          const cand = ready[i];
          try {
            const stNow = await fsp.lstat(cand.abs).catch(() => null);
            if (!stNow || !stNow.isFile() || stNow.size !== cand.size) continue;
            // Pasta-raiz da conta decide o destino: dentro dela, a categoria
            // fica sob a pasta da conta e o arquivo nunca vai para outra conta.
            const acctEntry = accountForRel(cand.rel, this.settings.accounts);
            const innerRel = acctEntry ? stripAccountFolder(cand.rel, acctEntry) : cand.rel;
            const mappedInner = mapLocalFilePath(innerRel);
            const mapped = acctEntry && !isMainAccount(acctEntry.id)
              ? { target: `${acctEntry.folder}/${mappedInner.target}`, category: `${acctEntry.folder}/${mappedInner.category}` }
              : acctEntry
                ? { target: `${acctEntry.folder}/${mappedInner.target}`, category: `${acctEntry.folder}/${mappedInner.category}` }
                : mappedInner;
            // O envio nao depende do toggle Sincronizada/Desmarcada (ele controla so o espelho
            // neste PC). A categoria destino e deixada Desmarcada ao fim do lote (disableAfter),
            // para nao criar placeholder aqui: o arquivo fica so na nuvem do Telegram.
            const dbNow = new Set(this.db.listCompleteFiles().map((f) => f.path.toLowerCase()));
            const target = this.uniqueLocalTarget(mapped.target, used, dbNow, cand.key);
            used.add(target.toLowerCase());
            // Envia direto do local original (sem renomear antes); o layout do canal e
            // <Categoria>/<arquivo>. Depois do envio a copia dentro do Merlin e apagada e a
            // categoria fica Desmarcada neste PC (sem placeholder); fora do Merlin nada muda.
            await this.importOne(cand.abs, target, i, ready.length, 'import', target);
            imported++;
            this.localPending.delete(cand.key);
            this.localPending.delete(target.toLowerCase());
            this.localFailedUntil.delete(cand.key);
            if (IS_WINDOWS) {
              disableAfter.add(mapped.category);
              this.localDone.set(cand.key, `${cand.size}:${cand.mtimeMs}`);
              try {
                await fsp.unlink(cand.abs);
                await this.pruneEmptyLocalDirs(dirname(cand.abs), root);
              } catch (e: any) {
                this.log(`Enviado ${target}, mas não foi possível remover a cópia local ${cand.rel}: ${String(e?.message || e)}`);
              }
            } else {
              // Linux: pasta sincronizada — a copia fica, movida para a pasta de categoria
              const destFull = safeJoin(root, target);
              try {
                if (destFull && resolve(destFull) !== resolve(cand.abs)) {
                  await fsp.mkdir(dirname(destFull), { recursive: true });
                  await fsp.rename(cand.abs, destFull).catch(async () => {
                    await fsp.copyFile(cand.abs, destFull);
                    await fsp.unlink(cand.abs);
                  });
                  await this.pruneEmptyLocalDirs(dirname(cand.abs), root);
                }
                const stAfter = destFull ? await fsp.stat(destFull).catch(() => null) : null;
                if (stAfter) this.localDone.set(target.toLowerCase(), `${stAfter.size}:${stAfter.mtimeMs}`);
              } catch (e: any) {
                this.log(`Enviado ${target}, mas não foi possível organizar a cópia local ${cand.rel}: ${String(e?.message || e)}`);
              }
            }
          } catch (e: any) {
            const msg = humanError(e);
            this.localFailedUntil.set(cand.key, Date.now() + 30000);
            this.emitUpload({ rel: cand.rel, label: cand.rel, purpose: 'import', phase: 'error', done: 0, total: cand.size, index: i, count: ready.length, message: msg });
            this.log(`Envio automático de ${cand.rel} falhou: ${msg}`);
          }
        }
      } finally {
        this.uploading = false;
        this.upload = null;
        this.emit({ type: 'state' });
      }
      if (imported > 0 && IS_WINDOWS) {
        // Por padrao, arquivo/pasta enviado pelo Explorer deixa a categoria Desmarcada neste PC:
        // nada de placeholder local para o que acabou de subir (fica so na nuvem do Telegram).
        let changed = false;
        for (const cat of disableAfter) {
          if (!this.settings.disabledFolders.some((d) => d.toLowerCase() === cat.toLowerCase())) {
            this.settings.disabledFolders.push(cat);
            changed = true;
            this.log(`Pasta ${cat} deixada como Desmarcada neste computador (envio concluído; arquivo só na nuvem).`);
          }
        }
        if (changed) saveSettings(this.settings);
        this.log(`${imported} arquivo(s) adicionado(s) pelo Explorer enviado(s) ao canal.`);
        await this.syncNow();
      } else if (imported > 0) {
        this.log(`${imported} arquivo(s) adicionado(s) pela pasta enviado(s) ao canal.`);
        await this.syncNow();
      }
    } catch (e: any) {
      this.log('Observador da pasta local: ' + String(e?.message || e));
    } finally {
      this.localScanning = false;
    }
  }

  // ---------- acoes nos arquivos ----------
  private filesUnder(rel: string): FileRow[] {
    const prefix = normalizeRel(rel) + '/';
    return this.db.listCompleteFiles().filter((f) => !isInternalPath(f.path) && f.path.startsWith(prefix));
  }

  private hydratePump(): void {
    while (this.hydrateActive < 2 && this.hydrateQueue.length) {
      const rel = this.hydrateQueue.shift()!;
      this.hydrateActive++;
      const job = IS_WINDOWS
        ? this.cf.hydrate(rel)
        : this.downloadFileToDisk(rel).then((r) => { if (!r.ok) throw new Error(r.message || 'falha no download'); });
      job
        .catch((e: any) => this.log(`hydrate ${rel}: ${e.message}`))
        .finally(() => {
          this.hydrateActive--;
          this.hydratePump();
          this.emit({ type: 'state' });
        });
    }
  }

  async pinPath(relRaw: string, pinned: boolean): Promise<{ ok: boolean; message?: string; count?: number }> {
    if (IS_WINDOWS && !this.cf.ready) return { ok: false, message: 'O provedor CfAPI não está ativo.' };
    if (!this.settings.rootPath) return { ok: false, message: 'Escolha a pasta do Merlin Driver primeiro.' };
    const rel = normalizeRel(relRaw);
    const single = this.db.getFileByPath(rel);
    const targets = single ? [single] : this.filesUnder(rel);
    if (!targets.length) return { ok: false, message: 'Nada encontrado neste caminho.' };
    if (pinned) {
      for (const f of targets) {
        if (!this.settings.pinned.includes(f.path)) this.settings.pinned.push(f.path);
      }
      saveSettings(this.settings);
      if (IS_WINDOWS) {
        for (const f of targets) {
          try {
            await this.cf.setPin(f.path, true);
          } catch (e: any) {
            this.log(`pin ${f.path}: ${e.message}`);
          }
        }
      }
      // "manter neste dispositivo" tambem baixa o conteudo (em fila, 2 por vez)
      const queued = new Set(this.hydrateQueue);
      for (const f of targets) {
        if (!queued.has(f.path)) this.hydrateQueue.push(f.path);
      }
      this.hydratePump();
      this.emit({ type: 'state' });
      return { ok: true, count: targets.length };
    }
    const paths = new Set(targets.map((f) => f.path));
    this.settings.pinned = this.settings.pinned.filter((p) => !paths.has(p));
    saveSettings(this.settings);
    if (IS_WINDOWS) {
      for (const f of targets) {
        try {
          await this.cf.setPin(f.path, false);
        } catch (e: any) {
          this.log(`unpin ${f.path}: ${e.message}`);
        }
      }
    }
    this.emit({ type: 'state' });
    return { ok: true, count: targets.length };
  }

  async freeSpace(target: { kind: 'all' | 'file' | 'folder'; rel?: string }): Promise<{ ok: boolean; freed: number; skippedPinned: number; failed: number; message?: string }> {
    if (IS_WINDOWS && !this.cf.ready) return { ok: false, freed: 0, skippedPinned: 0, failed: 0, message: 'O provedor CfAPI não está ativo.' };
    const all = this.db.listCompleteFiles().filter((f) => !isInternalPath(f.path) && this.isEnabled(f.path));
    let chosen: FileRow[];
    if (target.kind === 'all') chosen = all;
    else if (target.kind === 'file') {
      const rel = normalizeRel(target.rel || '');
      const f = all.find((x) => x.path === rel);
      chosen = f ? [f] : [];
    } else {
      const prefix = normalizeRel(target.rel || '') + '/';
      chosen = all.filter((f) => f.path.startsWith(prefix));
    }
    let freed = 0;
    let skippedPinned = 0;
    let failed = 0;
    for (const f of chosen) {
      if (this.settings.pinned.includes(f.path)) {
        skippedPinned++;
        continue;
      }
      try {
        if (!IS_WINDOWS) {
          // Linux: apaga a copia local; o arquivo continua no Telegram e baixa de novo ao abrir/fixar
          const full = safeJoin(this.settings.rootPath || '', f.path);
          if (!full || !existsSync(full) || this.linuxDownloads.has(f.path)) continue;
          await fsp.unlink(full);
          freed++;
          continue;
        }
        const st: PlaceholderStat = await this.cf.stat(f.path);
        if (!st.exists || st.onDisk === 0) continue;
        if (st.pinState === 1) {
          // fixado pelo Explorer ("Sempre manter neste dispositivo") ou pelo app
          skippedPinned++;
          continue;
        }
        await this.cf.dehydrate(f.path);
        freed++;
      } catch (e: any) {
        failed++;
        this.log(`liberar ${f.path}: ${e.message}`);
      }
    }
    this.emit({ type: 'state' });
    return { ok: true, freed, skippedPinned, failed };
  }

  async openPath(relRaw: string): Promise<{ ok: boolean; message?: string }> {
    if (!this.settings.rootPath) return { ok: false, message: 'Escolha a pasta do Merlin Driver primeiro.' };
    if (IS_WINDOWS && !this.cf.ready) return { ok: false, message: 'O provedor CfAPI não está ativo.' };
    const rel = normalizeRel(relRaw);
    const full = safeJoin(this.settings.rootPath, rel);
    if (!full) return { ok: false, message: 'Caminho inválido.' };
    if (!IS_WINDOWS && !existsSync(full)) {
      // Linux sem placeholder: baixa sob demanda e so entao abre no app padrao
      const dl = await this.downloadFileToDisk(rel);
      if (!dl.ok) return dl;
    }
    if (!existsSync(full)) return { ok: false, message: 'O arquivo ainda não existe nesta pasta. Sincronize.' };
    const err = await shell.openPath(full);
    if (err) return { ok: false, message: err };
    return { ok: true };
  }

  async setFolderSelected(name: string, selected: boolean): Promise<{ ok: boolean; message?: string }> {
    const folder = normalizeRel(name);
    if (!folder || folder.includes('/')) return { ok: false, message: 'Pasta inválida.' };
    if (selected) {
      this.settings.disabledFolders = this.settings.disabledFolders.filter((d) => d !== folder);
    } else if (!this.settings.disabledFolders.includes(folder)) {
      this.settings.disabledFolders.push(folder);
    }
    saveSettings(this.settings);
    this.emit({ type: 'state' });
    if (this.anyConnected()) await this.syncNow();
    return { ok: true };
  }

  // ---------- importacao ----------
  private captionTooLong(caption: string): boolean {
    return caption.length > 1024;
  }

  async pickImportFiles(): Promise<{ ok: boolean; imported?: number; failed?: number; message?: string; errors?: string[] }> {
    if (!this.readyForImport()) return { ok: false, message: IS_LINUX ? 'Entre no Telegram ou conecte um provedor e escolha a pasta do Merlin Driver.' : 'Entre no Telegram ou conecte um provedor, escolha a pasta e aguarde o provedor CfAPI.' };
    const res = await dialog.showOpenDialog(this.getWindow() || undefined!, {
      title: 'Importar arquivos para o Merlin Driver',
      buttonLabel: 'Importar',
      properties: ['openFile', 'multiSelections'],
    });
    if (res.canceled || !res.filePaths.length) return { ok: false, message: 'cancelado' };
    // cada arquivo vai para a pasta da sua categoria (Fotos, Vídeos, Músicas, Documentos, Compactados, Outros)
    const jobs = res.filePaths.map((abs) => ({ abs, rel: categoryPathForFile(abs) }));
    return this.runImport(jobs);
  }

  async pickImportFolder(): Promise<{ ok: boolean; imported?: number; failed?: number; message?: string; errors?: string[] }> {
    if (!this.readyForImport()) return { ok: false, message: IS_LINUX ? 'Entre no Telegram ou conecte um provedor e escolha a pasta do Merlin Driver.' : 'Entre no Telegram ou conecte um provedor, escolha a pasta e aguarde o provedor CfAPI.' };
    const res = await dialog.showOpenDialog(this.getWindow() || undefined!, {
      title: 'Importar uma pasta inteira para o Merlin Driver',
      buttonLabel: 'Importar pasta',
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, message: 'cancelado' };
    const chosen = res.filePaths[0];
    const top = basename(chosen);
    if (!top) return { ok: false, message: 'Escolha uma pasta (não a raiz do disco).' };
    let list: Array<{ abs: string; rel: string }>;
    try {
      list = await walkFiles(chosen);
    } catch (e: any) {
      return { ok: false, message: 'Não foi possível ler a pasta: ' + (e.message || e) };
    }
    // separa automaticamente cada arquivo pela sua categoria (Fotos, Vídeos, Músicas, ...)
    const jobs = list.map((x) => ({ abs: x.abs, rel: categoryPathForFile(x.abs) }));
    if (!jobs.length) return { ok: false, message: 'A pasta escolhida está vazia.' };
    void top;
    return this.runImport(jobs);
  }

  // Evita colisao de nomes iguais dentro da mesma importacao (ex.: duas subpastas com foto.jpg).
  private uniqueImportRel(relRaw: string, used: Set<string>): string {
    const rel = normalizeRel(relRaw);
    if (!used.has(rel.toLowerCase())) {
      used.add(rel.toLowerCase());
      return rel;
    }
    const slash = rel.lastIndexOf('/');
    const dir = slash >= 0 ? rel.slice(0, slash + 1) : '';
    const base = slash >= 0 ? rel.slice(slash + 1) : rel;
    const dot = base.lastIndexOf('.');
    const stem = dot > 0 ? base.slice(0, dot) : base;
    const ext = dot > 0 ? base.slice(dot) : '';
    for (let n = 2; n < 10000; n++) {
      const candidate = `${dir}${stem} (${n})${ext}`;
      if (!used.has(candidate.toLowerCase())) {
        used.add(candidate.toLowerCase());
        return candidate;
      }
    }
    const fallback = `${dir}${stem} (${Date.now()})${ext}`;
    used.add(fallback.toLowerCase());
    return fallback;
  }

  private readyForImport(): boolean {
    if (!this.settings.rootPath || !this.helperReady) return false;
    return this.anyConnected();
  }

  private emitUpload(u: UploadSnapshot): void {
    this.upload = u;
    this.emit({ type: 'upload', ...u });
  }

  private async runImport(jobs: Array<{ abs: string; rel: string }>): Promise<{ ok: boolean; imported?: number; failed?: number; message?: string; errors?: string[] }> {
    if (this.uploading) return { ok: false, message: 'Já existe uma importação em andamento.' };
    this.uploading = true;
    let imported = 0;
    const errors: string[] = [];
    this.emit({ type: 'state' });
    try {
      const used = new Set<string>();
      for (let i = 0; i < jobs.length; i++) {
        const job = jobs[i];
        const rel = this.uniqueImportRel(job.rel, used);
        try {
          await this.importOne(job.abs, rel, i, jobs.length, 'import', rel);
          imported++;
        } catch (e: any) {
          const msg = humanError(e);
          errors.push(`${rel}: ${msg}`);
          this.emitUpload({ rel, label: rel, purpose: 'import', phase: 'error', done: 0, total: 0, index: i, count: jobs.length, message: msg });
        }
      }
    } finally {
      this.uploading = false;
      this.upload = null;
      this.emit({ type: 'state' });
    }
    if (imported > 0) {
      await this.syncNow();
    }
    return { ok: imported > 0, imported, failed: errors.length, errors: errors.slice(0, 6), message: errors.length && !imported ? errors[0] : undefined };
  }

  // Remove as mensagens de um arquivo do canal da conta dona dele.
  private async deleteFileMessages(row: FileRow, parts: PartRow[]): Promise<void> {
    const acct = this.telegramAccount(isTelegramId(row.provider || '') ? row.provider : 'telegram');
    if (!acct.service) return;
    const mainIds: number[] = [];
    const idxIds: number[] = [];
    for (const p of parts) {
      if (p.src === 'idx') idxIds.push(p.msgId);
      else mainIds.push(p.msgId);
    }
    if (row.headMsgId > 0 && !mainIds.includes(row.headMsgId)) mainIds.push(row.headMsgId);
    if (mainIds.length) await acct.call(() => acct.service!.deleteMessages(mainIds, acct.channel)).catch(() => undefined);
    if (idxIds.length && acct.indexChannel) await acct.call(() => acct.service!.deleteMessages(idxIds, acct.indexChannel)).catch(() => undefined);
  }

  private async importOneExternal(abs: string, rel: string, index: number, count: number, label: string, providerId: string): Promise<void> {
    const provider = this.providers.get(providerId);
    if (!provider || !provider.isConnected()) throw new Error(`${this.providerLabel(providerId)} desconectado.`);
    const st = await fsp.stat(abs);
    if (!st.isFile()) throw new Error('não é um arquivo');
    if (st.size <= 0) throw new Error('arquivos vazios não são suportados');
    const base = { rel, label, purpose: 'import' as const, index, count };
    this.emitUpload({ ...base, phase: 'upload', done: 0, total: st.size });
    const remoteRel = stripAccountFolder(rel, this.entryOf(providerId));
    const remote = await provider.upload(abs, remoteRel, (done, total) => {
      this.emitUpload({ ...base, phase: 'upload', done, total: total || st.size });
    });
    const old = this.db.getFileByPath(rel, providerId);
    const upExt = this.db.upsertExternal({
      provider: providerId, remoteId: remote.remoteId, path: rel,
      size: remote.size || st.size, mtime: remote.mtime || Math.floor(st.mtimeMs / 1000),
      rev: remote.rev, sha256: remote.sha256, trashed: false,
    });
    if (old && old.id !== `${providerId}:${remote.remoteId}`) {
      this.needsRecreate.add(upExt.path);
      if (IS_WINDOWS && this.cf.ready) await this.cf.remove(rel).catch(() => undefined);
    }
    this.emitUpload({ ...base, phase: 'done', done: st.size, total: st.size });
  }

  // Envia um arquivo. Importacoes vao para o canal principal SEM legenda (so o nome do arquivo);
  // multiparte e instaladores de atualizacao ganham um registro no canal de indice.
  private async importOne(abs: string, rel: string, index: number, count: number, purpose: 'import' | 'update' = 'import', label = rel): Promise<void> {
    let acct = this.account;
    if (purpose === 'import') {
      const providerId = this.providerForRel(rel);
      if (isDriveId(providerId)) return this.importOneExternal(abs, rel, index, count, label, providerId);
      acct = this.telegramAccount(providerId);
      if (!acct.loggedIn || !acct.service) {
        throw new Error(`${this.providerLabel(providerId)} desconectado. Conecte esta conta para enviar arquivos da pasta dela — o arquivo não foi enviado para outra conta.`);
      }
      // Colisao na mesma conta: sufixo visivel, nunca sobrescrever em silencio.
      if (this.db.getFileByPath(rel, acct.id)) {
        rel = this.uniquePath(rel, '', acct.id);
        label = rel;
      }
    }
    if (!acct.service) throw new Error('Telegram desconectado.');
    const st = await fsp.stat(abs);
    if (!st.isFile()) throw new Error('não é um arquivo');
    const size = st.size;
    if (size <= 0) throw new Error('arquivos vazios não são suportados');
    const mtime = Math.floor(st.mtimeMs / 1000);
    const rawId = randomBytes(8).toString('hex');
    const id = purpose === 'update' || acct.id === 'telegram' ? rawId : prefixedFileId(acct.id, rawId);
    const nParts = Math.ceil(size / partMax());
    const fileName = basename(rel);
    const internal = isInternalPath(rel);
    const dest: 'main' | 'idx' = purpose === 'update' ? 'idx' : 'main';
    const base = { rel, label, purpose, index, count };

    this.emitUpload({ ...base, phase: 'hash', done: 0, total: size });
    const sha = await sha256Range(abs, 0, size, (done) => {
      this.emitUpload({ ...base, phase: 'hash', done, total: size });
    });

    let targetRef = dest === 'idx' ? await this.ensureIndexChannel(true, acct) : null;
    const old = purpose === 'update' ? this.db.getFileByPath(rel, acct.id) : null;
    const oldParts = old ? this.db.getParts(old.id) : [];
    const postedMain: number[] = [];
    const postedIdx: number[] = [];
    const sentParts: Array<{ msgId: number; size: number; docId: string; accessHash: string; fileRef: string; dcId: number }> = [];
    try {
      for (let i = 0; i < nParts; i++) {
        const partOffset = i * partMax();
        const partSize = Math.min(partMax(), size - partOffset);
        const partName = nParts > 1 ? `${fileName}.part${String(i + 1).padStart(3, '0')}` : fileName;
        this.emitUpload({ ...base, phase: 'upload', done: 0, total: partSize });
        const sent = await acct.call(() => acct.service!.postDocument(abs, partName, partOffset, partSize, '', (sentBytes) => {
          this.emitUpload({ ...base, phase: 'upload', done: sentBytes, total: partSize });
        }, targetRef));
        if (dest === 'idx') postedIdx.push(sent.msgId);
        else postedMain.push(sent.msgId);
        sentParts.push({ msgId: sent.msgId, size: partSize, docId: sent.docId, accessHash: sent.accessHash, fileRef: sent.fileRef, dcId: sent.dcId });
      }

      // multiparte (em qualquer canal) ou instalador no indice precisam de registro no canal de indice
      if (nParts > 1 || dest === 'idx') {
        const idxRef = targetRef || await this.ensureIndexChannel(true, acct);
        if (!idxRef) throw new Error('Não foi possível preparar o canal de índice.');
        const record = makeFileMetaRecord({
          id, path: rel, size, sha256: sha, mtime, channel: dest === 'idx' ? 'idx' : 'main',
          parts: sentParts.map((p) => ({ msgId: p.msgId, size: p.size })),
        });
        const text = JSON.stringify(record);
        if (text.length > 4096) throw new Error('Arquivo grande demais para o registro de metadados do Telegram.');
        const recMsgId = await acct.call(() => acct.service!.sendText(text, idxRef));
        postedIdx.push(recMsgId);
        acct.indexRecordMsgs.set(id, recMsgId);
        targetRef = idxRef;
      }

      for (let i = 0; i < sentParts.length; i++) {
        const p = sentParts[i];
        this.db.upsertPart({
          fileId: id, idx: i, size: p.size, sha256: sha, msgId: p.msgId,
          docId: p.docId, accessHash: p.accessHash, fileRef: p.fileRef, dcId: p.dcId,
          kind: 'doc', thumb: '', src: dest,
        });
      }
      this.db.upsertHead({ id, path: rel, provider: acct.id, size, sha256: sha, mtime, parts: nParts, headMsgId: 0 });

      if (old && old.id !== id) {
        await this.deleteFileMessages(old, oldParts);
        if (!internal) {
          this.needsRecreate.add(rel);
          if (IS_WINDOWS) {
            try {
              await this.cf.remove(rel);
            } catch {
              const full = safeJoin(this.settings.rootPath || '', rel);
              if (full) await fsp.unlink(full).catch(() => undefined);
            }
          } else {
            const full = safeJoin(this.settings.rootPath || '', rel);
            if (full) await fsp.unlink(full).catch(() => undefined);
          }
        }
      }
      this.emitUpload({ ...base, phase: 'done', done: size, total: size });
    } catch (e) {
      // limpa mensagens parciais deste arquivo
      if (postedMain.length) await acct.service!.deleteMessages(postedMain, acct.channel).catch(() => undefined);
      if (postedIdx.length) {
        const idxRef = targetRef || acct.indexChannel;
        if (idxRef) await acct.service!.deleteMessages(postedIdx, idxRef).catch(() => undefined);
      }
      this.db.removeFile(id);
      throw e;
    }
  }

  // ---------- atualizacoes pelo proprio canal (.updates/windows oculto) ----------
  private updateManifest(app: UpdateApp = PLATFORM === 'linux' ? 'linux' : 'windows'): UpdateManifest | null {
    const raw = this.db.getMeta(`updateManifest:${app}`) || (app === 'windows' ? this.db.getMeta('updateManifest') : null);
    if (!raw) return null;
    try {
      const man = parseUpdateManifest(JSON.parse(raw));
      return man && man.app === app ? man : null;
    } catch {
      return null;
    }
  }

  // Descobre os formatos instalados (NSIS .exe e/ou MSI) pelo registro de desinstalacao.
  private detectInstallKinds(): InstallerKind[] {
    if (process.platform !== 'win32') return [];
    try {
      const ps = "Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'Merlin Driver*' } | ForEach-Object { $k = if ($_.WindowsInstaller -eq 1 -or ([string]$_.UninstallString) -match 'msiexec') { 'msi' } else { 'nsis' }; $k + '|' + [string]$_.InstallLocation }";
      const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
        encoding: 'utf8', windowsHide: true, timeout: 15000,
      }).trim();
      const exeDir = dirname(process.execPath).toLowerCase();
      const rows = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
        const i = l.indexOf('|');
        return { kind: l.slice(0, i) as InstallerKind, loc: l.slice(i + 1).trim().toLowerCase() };
      }).filter((r) => r.kind === 'msi' || r.kind === 'nsis');
      // o formato cuja pasta e a deste executavel vem primeiro (NSIS e MSI coexistindo)
      rows.sort((a, b) => Number(b.loc === exeDir) - Number(a.loc === exeDir));
      return Array.from(new Set(rows.map((r) => r.kind)));
    } catch {
      return [];
    }
  }

  private detectInstallKind(): InstallerKind | null {
    if (this.installKindCache !== undefined) return this.installKindCache;
    this.installKindCache = this.detectInstallKinds()[0] || null;
    return this.installKindCache;
  }

  private pickUpdateEntry(man: UpdateManifest): UpdateFileEntry | null {
    if (man.app === 'linux') {
      // autoatualizacao segura so no AppImage; .deb atualiza manualmente (apt/dpkg)
      return man.files.find((f) => f.kind === 'appimage') || null;
    }
    const kind = this.detectInstallKind();
    if (kind) {
      const same = man.files.find((f) => f.kind === kind);
      if (same) return same;
    }
    return man.files.find((f) => f.kind === 'nsis') || man.files.find((f) => f.kind === 'msi') || null;
  }

  // ---------- autoatualizacao silenciosa ----------
  setAutoUpdateHandler(fn: (u: PreparedUpdate) => Promise<void>): void {
    this.onAutoUpdateReady = fn;
  }

  private ensureAutoTimer(): void {
    if (this.autoTimer) return;
    // verificacao periodica (30 min): sincroniza metadados e avalia a autoatualizacao
    this.autoTimer = setInterval(() => {
      if (this.stopping || !this.loggedIn) return;
      if (this.settings.rootPath && !this.syncing) void this.syncNow();
      else void this.maybeAutoUpdate('timer');
    }, 30 * 60 * 1000);
  }

  private transferBusyReason(): string {
    if (this.uploading) return 'há um envio/importação em andamento';
    if (this.activeFetches.size > 0 || this.linuxDownloads.size > 0) return IS_LINUX ? 'há um download em andamento para a pasta' : 'há um download em andamento pelo Explorer';
    if (this.hydrateActive > 0 || this.hydrateQueue.length > 0) return 'há arquivos sendo baixados para este dispositivo';
    return '';
  }

  // Le o resultado gravado pelo launcher da atualizacao anterior (update-result.json).
  // Sucesso: limpa temporarios. Falha: segura a retentativa automatica da mesma versao por 24h.
  // Nunca toca session.bin/settings.json/index.db nem a pasta de placeholders.
  private readUpdateResult(): void {
    try {
      const dir = join(userDataDir(), 'updates');
      const raw = readFileSync(join(dir, 'update-result.json'), 'utf8');
      const r = JSON.parse(raw);
      if (r && typeof r.version === 'string') {
        if (r.ok && compareVersions(r.version, app.getVersion()) <= 0) {
          void fsp.rm(join(dir, 'update-result.json'), { force: true }).catch(() => undefined);
        } else if (!r.ok) {
          this.autoFailedVersion = r.version;
          this.autoFailedAt = Number(r.at) || 0;
          if (compareVersions(r.version, app.getVersion()) > 0) {
            this.updateRun = {
              phase: 'error', done: 0, total: 0, version: r.version,
              error: 'A instalação automática anterior falhou e a versão atual foi mantida (login e dados preservados). Tente pelo painel Atualizações.',
            };
          }
        }
      }
    } catch {
      // sem resultado anterior
    }
  }

  async setAutoUpdate(enabled: boolean): Promise<{ ok: boolean; update: UpdateView }> {
    this.settings.autoUpdate = !!enabled;
    saveSettings(this.settings);
    if (!enabled && this.autoRetryTimer) {
      clearTimeout(this.autoRetryTimer);
      this.autoRetryTimer = null;
    }
    this.emit({ type: 'state' });
    if (enabled) void this.maybeAutoUpdate('toggle');
    return { ok: true, update: this.buildUpdateView() };
  }

  postponeAutoUpdate(minutes = 60): void {
    this.autoPostponedUntil = Date.now() + Math.max(1, minutes) * 60 * 1000;
    this.closeCountdownEndsAt = 0;
    if (this.autoReady) {
      this.updateRun = { phase: 'deferred', done: 0, total: 0, error: '', version: this.autoReady.version };
    }
    this.scheduleAutoRetry(minutes * 60 * 1000);
    this.emit({ type: 'toast', kind: 'info', message: `Atualização adiada por ${minutes} minutos. Seu login e seus arquivos não são afetados.` });
    this.emit({ type: 'state' });
  }

  markWaitingClose(seconds: number): void {
    this.closeCountdownEndsAt = Date.now() + seconds * 1000;
    if (this.autoReady) this.updateRun = { phase: 'waiting-close', done: 0, total: 0, error: '', version: this.autoReady.version };
    this.emit({ type: 'state' });
  }

  markUpdateError(version: string, message: string): void {
    this.closeCountdownEndsAt = 0;
    this.autoFailedVersion = version;
    this.autoFailedAt = Date.now();
    this.updateRun = { phase: 'error', done: 0, total: 0, error: message, version };
    this.emit({ type: 'state' });
  }

  markInstalling(version: string): void {
    this.closeCountdownEndsAt = 0;
    this.updateRun = { phase: 'installing', done: 0, total: 0, error: '', version };
    this.emit({ type: 'state' });
  }

  private scheduleAutoRetry(ms: number): void {
    if (this.autoRetryTimer) clearTimeout(this.autoRetryTimer);
    this.autoRetryTimer = setTimeout(() => {
      this.autoRetryTimer = null;
      void this.maybeAutoUpdate('retry');
    }, Math.min(Math.max(ms, 5000), 2 * 3600 * 1000));
  }

  async maybeAutoUpdate(_reason: string): Promise<void> {
    if (this.stopping || this.devMock) return;
    const man = this.updateManifest();
    const view = this.buildUpdateView();
    const decision = decideAutoUpdate({
      enabled: this.settings.autoUpdate,
      loggedIn: this.loggedIn,
      packaged: app.isPackaged,
      available: view.available,
      ready: !!this.autoReady && !!man && this.autoReady.version === man.ver,
      busyTransfer: !!this.transferBusyReason(),
      phase: this.updateRun.phase,
      postponedUntil: this.autoPostponedUntil,
      failedVersion: this.autoFailedVersion,
      failedAt: this.autoFailedAt,
      version: man ? man.ver : '',
      now: Date.now(),
    });
    this.autoBusyReason = decision.action === 'defer' ? decision.reason : '';
    if (this.updateRun.phase === 'error' && man && this.updateRun.version === man.ver) {
      // falha de download/hash: nao martelar o canal a cada sincronizacao
      this.scheduleAutoRetry(30 * 60 * 1000);
      return;
    }
    if (decision.action === 'download') {
      this.emit({ type: 'toast', kind: 'info', message: `Baixando a atualização v${man!.ver} em segundo plano…` });
      const res = await this.downloadUpdate();
      if (res.ok && res.file) {
        this.emit({ type: 'toast', kind: 'ok', message: `Atualização v${res.version} baixada e conferida. Ela será instalada em silêncio.` });
        void this.maybeAutoUpdate('downloaded');
      }
      return;
    }
    if (decision.action === 'defer') {
      if (this.autoReady && this.updateRun.phase !== 'deferred') {
        this.updateRun = { phase: 'deferred', done: 0, total: 0, error: '', version: this.autoReady.version };
        this.emit({ type: 'state' });
      }
      const wait = this.autoPostponedUntil > Date.now() ? this.autoPostponedUntil - Date.now() : 30000;
      this.scheduleAutoRetry(wait);
      return;
    }
    if (decision.action === 'install' && this.autoReady && this.onAutoUpdateReady) {
      const ready = this.autoReady;
      await this.onAutoUpdateReady(ready).catch((e: any) => this.log('autoatualizacao: ' + String(e?.message || e)));
    }
  }

  private buildUpdateView(): UpdateView {
    const current = app.getVersion();
    const man = this.updateManifest();
    const newer = !!man && compareVersions(man.ver, current) > 0;
    const entry = man ? this.pickUpdateEntry(man) : null;
    const available = newer && !!entry;
    const run = this.updateRun;
    const sameVersion = !!man && run.version === man.ver;
    let autoStatus: string;
    if (!this.settings.autoUpdate) autoStatus = 'Autoatualização desligada — instale manualmente quando quiser.';
    else if (run.phase === 'downloading') autoStatus = 'Baixando a nova versão em segundo plano…';
    else if (run.phase === 'verifying') autoStatus = 'Conferindo o instalador (SHA-256)…';
    else if (run.phase === 'waiting-close') autoStatus = 'Aguardando o fechamento do app para instalar…';
    else if (run.phase === 'installing') autoStatus = 'Instalando a nova versão e removendo a antiga…';
    else if (run.phase === 'deferred') autoStatus = this.autoBusyReason || 'Instalação adiada; será retomada automaticamente.';
    else if (run.phase === 'ready') autoStatus = 'Nova versão baixada e conferida; instalação silenciosa em instantes.';
    else if (available) autoStatus = 'Autoatualização ligada: a nova versão será baixada e instalada em silêncio.';
    else autoStatus = 'Autoatualização ligada: verificação a cada sincronização e a cada 30 minutos.';
    return {
      current,
      hasManifest: !!man,
      latest: man ? man.ver : null,
      available,
      notes: man ? man.notes : '',
      publishedAt: man ? man.at : 0,
      kind: entry ? entry.kind : null,
      size: available && entry ? entry.size : 0,
      phase: sameVersion && run.phase !== 'idle' ? run.phase : 'idle',
      progressDone: sameVersion ? run.done : 0,
      progressTotal: sameVersion ? run.total : 0,
      error: sameVersion ? run.error : '',
      autoUpdate: this.settings.autoUpdate,
      autoStatus,
      closeCountdownEndsAt: this.closeCountdownEndsAt,
    };
  }

  // Botao "Verificar atualizacoes": relê os metadados do canal e compara com a versao instalada.
  async checkForUpdate(): Promise<{ ok: boolean; message?: string; update: UpdateView }> {
    if (!this.loggedIn) return { ok: false, message: 'Entre no Telegram primeiro.', update: this.buildUpdateView() };
    if (this.updateRun.phase === 'downloading' || this.updateRun.phase === 'verifying' || this.updateRun.phase === 'installing' || this.updateRun.phase === 'waiting-close') {
      return { ok: false, message: 'Há uma atualização em andamento.', update: this.buildUpdateView() };
    }
    if (!this.devMock) {
      if (!this.tg) return { ok: false, message: 'Telegram desconectado.', update: this.buildUpdateView() };
      await this.syncNow();
      if (this.syncError) {
        const update = this.buildUpdateView();
        update.phase = 'error';
        update.error = `Não foi possível verificar agora: ${this.syncError}`;
        return { ok: false, message: update.error, update };
      }
    }
    this.emit({ type: 'state' });
    void this.maybeAutoUpdate('check');
    return { ok: true, update: this.buildUpdateView() };
  }

  // Baixa (ou reusa, conferindo de novo) o instalador, valida tamanho e SHA-256 e deixa
  // pronto em <userData>/updates. Nao instala: quem instala e o launcher do processo
  // principal, depois do aviso de fechamento. Falha de hash apaga o arquivo e nada muda.
  async downloadUpdate(): Promise<{ ok: boolean; message?: string; simulated?: boolean; version?: string; file?: string; kind?: InstallerKind; sha256?: string }> {
    if (this.updateRun.phase === 'downloading' || this.updateRun.phase === 'verifying' || this.updateRun.phase === 'installing' || this.updateRun.phase === 'waiting-close') {
      return { ok: false, message: 'Já existe uma atualização em andamento.' };
    }
    if (!this.loggedIn) return { ok: false, message: 'Entre no Telegram primeiro.' };
    const man = this.updateManifest();
    if (!man) return { ok: false, message: 'Nenhuma atualização foi publicada no canal ainda.' };
    if (compareVersions(man.ver, app.getVersion()) <= 0) {
      return { ok: false, message: `Você já está na versão mais recente (v${app.getVersion()}).` };
    }
    const entry = this.pickUpdateEntry(man);
    if (!entry) return { ok: false, message: 'O manifesto de atualização não tem um instalador compatível com este computador.' };
    if (this.autoReady && this.autoReady.version === man.ver && existsSync(this.autoReady.file)) {
      return { ok: true, version: man.ver, file: this.autoReady.file, kind: this.autoReady.kind, sha256: this.autoReady.sha256 };
    }

    let file: FileRow | null = null;
    if (!this.devMock) {
      if (!this.tg) return { ok: false, message: 'Telegram desconectado.' };
      file = this.db.getFileById(entry.fid);
      if (!file || !file.complete || file.size !== entry.size || file.sha256.toLowerCase() !== entry.sha256.toLowerCase() || file.path !== updateFilePath(man.ver, entry.name, man.app)) {
        return { ok: false, message: 'O instalador da atualização ainda não está no índice local. Use Sincronizar (ou Reconstruir índice) e tente de novo.' };
      }
    }

    const dir = join(userDataDir(), 'updates');
    await fsp.mkdir(dir, { recursive: true }).catch(() => undefined);
    const dest = join(dir, entry.name);
    // limpa instaladores temporarios antigos (so dentro de updates/; nunca dados do usuario)
    try {
      for (const f of await fsp.readdir(dir)) {
        if (f !== entry.name && f !== 'update-result.json') await fsp.rm(join(dir, f), { recursive: true, force: true }).catch(() => undefined);
      }
    } catch {
      // ignora limpeza
    }

    // reusa um download anterior somente se tamanho e SHA-256 conferirem de novo
    try {
      const st = await fsp.stat(dest);
      if (st.isFile() && st.size === entry.size) {
        this.updateRun = { phase: 'verifying', done: 0, total: entry.size, error: '', version: man.ver };
        this.emit({ type: 'state' });
        const got = await sha256Range(dest, 0, entry.size);
        if (got === entry.sha256.toLowerCase()) {
          return this.finishDownloadReady(man, entry, dest, got);
        }
        await fsp.rm(dest, { force: true }).catch(() => undefined);
      }
    } catch {
      // sem arquivo reaproveitavel
    }

    this.updateRun = { phase: 'downloading', done: 0, total: entry.size, error: '', version: man.ver };
    this.emit({ type: 'state' });
    const hash = createHash('sha256');
    let written = 0;
    let lastTick = 0;
    let fh: Awaited<ReturnType<typeof fsp.open>> | null = null;
    try {
      fh = await fsp.open(dest, 'w');
      const onChunk = async (chunk: Buffer): Promise<void> => {
        await fh!.write(chunk);
        hash.update(chunk);
        written += chunk.length;
        const now = Date.now();
        if (now - lastTick >= 120 || written >= entry.size) {
          lastTick = now;
          this.updateRun.done = written;
          this.scheduleState();
        }
      };
      if (this.devMock) {
        await this.streamSyntheticZeros(entry.size, 0, entry.size, async (piece) => {
          await onChunk(piece);
          return true;
        });
      } else {
        await this.streamFileRange(file!, 0, file!.size, onChunk);
      }
      await fh.close();
      fh = null;
    } catch (e: any) {
      try {
        await fh?.close();
      } catch {
        // ignora
      }
      await fsp.rm(dest, { force: true }).catch(() => undefined);
      const msg = humanError(e);
      this.updateRun = { phase: 'error', done: 0, total: 0, error: msg, version: man.ver };
      this.emit({ type: 'state' });
      return { ok: false, message: msg };
    }

    this.updateRun.phase = 'verifying';
    this.emit({ type: 'state' });
    const got = hash.digest('hex');
    if (written !== entry.size || got !== entry.sha256.toLowerCase()) {
      await fsp.rm(dest, { force: true }).catch(() => undefined);
      const msg = 'O instalador baixado não confere com o SHA-256 publicado no canal. Nada foi instalado e a versão atual segue funcionando.';
      this.updateRun = { phase: 'error', done: 0, total: 0, error: msg, version: man.ver };
      this.emit({ type: 'state' });
      return { ok: false, message: msg };
    }
    return this.finishDownloadReady(man, entry, dest, got);
  }

  private async finishDownloadReady(
    man: UpdateManifest, entry: UpdateFileEntry, dest: string, sha256: string,
  ): Promise<{ ok: boolean; message?: string; simulated?: boolean; version?: string; file?: string; kind?: InstallerKind; sha256?: string }> {
    if (this.devMock || !app.isPackaged) {
      await fsp.rm(dest, { force: true }).catch(() => undefined);
      this.updateRun = { phase: 'idle', done: 0, total: 0, error: '', version: '' };
      this.emit({ type: 'state' });
      return {
        ok: false,
        simulated: true,
        message: `Atualização v${man.ver} baixada e conferida (SHA-256 ok). A instalação só é executada no app instalado (modo desenvolvimento).`,
      };
    }
    this.autoReady = { version: man.ver, file: dest, kind: entry.kind, sha256 };
    const busy = this.transferBusyReason();
    this.updateRun = { phase: busy ? 'deferred' : 'ready', done: entry.size, total: entry.size, error: '', version: man.ver };
    this.autoBusyReason = busy ? `Aguardando: ${busy}.` : '';
    this.emit({ type: 'state' });
    return { ok: true, version: man.ver, file: dest, kind: entry.kind, sha256 };
  }

  // Instalacao manual (botao): baixa/confere e devolve pronto; se houver transferencia
  // ativa, adia em vez de interromper (a autoatualizacao retoma quando liberar).
  async installUpdate(): Promise<{ ok: boolean; message?: string; simulated?: boolean; version?: string; file?: string; kind?: InstallerKind; sha256?: string }> {
    const res = await this.downloadUpdate();
    if (!res.ok || !res.file) return res;
    const busy = this.transferBusyReason();
    if (busy) {
      this.autoPostponedUntil = 0;
      this.scheduleAutoRetry(30000);
      return { ok: false, message: `Atualização v${res.version} baixada e conferida, mas a instalação foi adiada: ${busy}. Ela será instalada automaticamente quando terminar.` };
    }
    this.updateRun = { phase: 'installing', done: 0, total: 0, error: '', version: res.version || '' };
    this.emit({ type: 'state' });
    return res;
  }

  private async inspectUpdateFile(abs: string): Promise<{ ok: boolean; message?: string; path?: string; name?: string; version?: string; kind?: InstallerKind; app?: UpdateApp; size?: number }> {
    const p = resolve(String(abs || ''));
    const parsed = parseInstallerName(p);
    if (!parsed) {
      return { ok: false, message: 'Escolha um instalador com o nome padrão: MerlinDriver-Setup-<versão>.exe/.msi (Windows, ex.: MerlinDriver-Setup-1.4.0.exe) ou MerlinDriver-<versão>.AppImage/.deb (Linux, ex.: MerlinDriver-1.4.0.AppImage).' };
    }
    try {
      const st = await fsp.stat(p);
      if (!st.isFile() || st.size <= 0) return { ok: false, message: 'O arquivo escolhido está vazio ou não é um arquivo.' };
      return { ok: true, path: p, name: parsed.name, version: parsed.version, kind: parsed.kind, app: parsed.app, size: st.size };
    } catch (e: any) {
      return { ok: false, message: 'Não foi possível ler o instalador: ' + String(e?.message || e) };
    }
  }

  // Abre o seletor de arquivo do instalador (a publicacao em si e feita por publishUpdate).
  async pickUpdateFile(): Promise<{ ok: boolean; message?: string; path?: string; name?: string; version?: string; kind?: InstallerKind; app?: UpdateApp; size?: number }> {
    if (this.devMock) return { ok: false, message: 'Publicação de atualizações indisponível no modo de desenvolvimento.' };
    if (!this.loggedIn || !this.tg) return { ok: false, message: 'Entre no Telegram primeiro.' };
    const res = await dialog.showOpenDialog(this.getWindow() || undefined!, {
      title: 'Escolha o instalador para publicar como atualização',
      buttonLabel: 'Escolher instalador',
      defaultPath: app.getPath('downloads'),
      filters: IS_LINUX
        ? [{ name: 'Merlin Driver para Linux (.AppImage ou .deb)', extensions: ['AppImage', 'deb'] }]
        : [{ name: 'Instalador do Merlin Driver (.exe ou .msi)', extensions: ['exe', 'msi'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, message: 'cancelado' };
    return this.inspectUpdateFile(res.filePaths[0]);
  }

  // Publica o instalador na area oculta do canal e grava o manifesto (k:"u") que os clientes leem.
  async publishUpdate(abs: string, notes = ''): Promise<{ ok: boolean; message?: string; update?: UpdateView }> {
    if (this.devMock) return { ok: false, message: 'Publicação de atualizações indisponível no modo de desenvolvimento.' };
    if (!this.loggedIn || !this.tg) return { ok: false, message: 'Entre no Telegram primeiro.' };
    if (this.uploading) return { ok: false, message: 'Já existe uma importação ou publicação em andamento.' };
    const info = await this.inspectUpdateFile(abs);
    if (!info.ok || !info.path || !info.version || !info.kind || !info.name || !info.app) {
      return { ok: false, message: info.message || 'Instalador inválido.' };
    }
    try {
      await this.ensureChannel();
    } catch (e: any) {
      return { ok: false, message: humanError(e) };
    }
    const ver = info.version;
    const kind = info.kind;
    const app = info.app;
    const rel = updateFilePath(ver, info.name, app);
    const label = `Atualização v${ver} — ${info.name}`;
    this.uploading = true;
    this.emit({ type: 'state' });
    let row: FileRow | null = null;
    let manifestPosted = false;
    let idxRef: { id: string; accessHash: string; title: string } | null = null;
    let newManifestMsgId = 0;
    // o id do manifesto tambem fica no SQLite para apagar o antigo depois de reiniciar o app
    const oldManifestMsgId = Number(this.db.getMeta(`manifestMsgId:${app}`) || '0') || (app === 'windows' ? Number(this.db.getMeta('manifestMsgId') || '0') || 0 : 0);
    try {
      idxRef = await this.ensureIndexChannel(true);
      if (!idxRef) throw new Error('Não foi possível preparar o canal de índice de atualizações.');
      await this.importOne(info.path, rel, 0, 1, 'update', label);
      row = this.db.getFileByPath(rel);
      if (!row) throw new Error('O instalador não apareceu no índice local após o envio.');
      const old = this.updateManifest(app);
      const keepOther = old && old.ver === ver ? old.files.filter((f) => f.kind !== kind) : [];
      const manifest: UpdateManifest = {
        v: 1,
        k: 'u',
        app,
        ver,
        at: Math.floor(Date.now() / 1000),
        notes: String(notes || '').trim().slice(0, 300) || (old && old.ver === ver ? old.notes : ''),
        files: [...keepOther, { kind, fid: row.id, name: info.name, size: row.size, sha256: row.sha256 }],
      };
      const text = JSON.stringify(manifest);
      if (text.length > 1024) throw new Error('Manifesto de atualização longo demais (limite de 1024 caracteres).');
      newManifestMsgId = await this.tg.sendText(text, idxRef);
      manifestPosted = true;
      this.db.setMeta(`updateManifest:${app}`, text);
      this.db.setMeta(`manifestMsgId:${app}`, String(newManifestMsgId));
      if (app === PLATFORM) this.manifestMsgId = newManifestMsgId;
      if (oldManifestMsgId > 0 && oldManifestMsgId !== newManifestMsgId) {
        await this.tg.deleteMessages([oldManifestMsgId], idxRef).catch(() => undefined);
      }
      // remove do canal de indice instaladores e registros antigos (versoes anteriores ou substituidos)
      const keep = new Set(manifest.files.map((f) => f.fid));
      const stale = this.db.listCompleteFiles().filter((f) => f.path.startsWith(`.updates/${app}/`) && !keep.has(f.id));
      for (const oldFile of stale) {
        try {
          const oldParts = this.db.getParts(oldFile.id);
          await this.deleteFileMessages(oldFile, oldParts);
          const recMsg = this.indexRecordMsgs.get(oldFile.id);
          if (recMsg) {
            await this.tg.deleteMessages([recMsg], idxRef).catch(() => undefined);
            this.indexRecordMsgs.delete(oldFile.id);
          }
          const oldPath = oldFile.path;
          const oldVerDir = oldPath.split('/').slice(0, 3).join('/');
          const stillUsed = this.db.listCompleteFiles().some((f) => f.id !== oldFile.id && f.path.startsWith(oldVerDir + '/'));
          if (!stillUsed && isInternalPath(oldVerDir)) {
            // nao apaga diretorio no Telegram (nao existe como mensagem); apenas o registro local
          }
          this.db.removeFile(oldFile.id);
        } catch {
          // limpeza de versao antiga e melhor esforco
        }
      }
      this.updateRun = { phase: 'idle', done: 0, total: 0, error: '', version: '' };
      this.log(`Atualização ${app} v${ver} (${kind}) publicada no canal.`);
      return { ok: true, update: this.buildUpdateView() };
    } catch (e: any) {
      if (!manifestPosted && row) {
        const parts = this.db.getParts(row.id);
        await this.deleteFileMessages(row, parts);
        const recMsg = this.indexRecordMsgs.get(row.id);
        if (recMsg && idxRef) {
          await this.tg!.deleteMessages([recMsg], idxRef).catch(() => undefined);
          this.indexRecordMsgs.delete(row.id);
        }
        this.db.removeFile(row.id);
      }
      return { ok: false, message: humanError(e) };
    } finally {
      this.uploading = false;
      this.upload = null;
      this.emit({ type: 'state' });
    }
  }

  // ---------- estado para a UI ----------

  // ---------- renomear / lixeira / excluir (app + painel web) ----------
  // Modelo: o nome fisico no Telegram (documento) nao muda. Renomear, mover para a
  // lixeira e restaurar sao operacoes logicas persistidas como registro k:"r" no canal
  // de indice, aplicadas na sincronizacao e na reconstrucao do indice (inclusive em
  // outro computador da mesma conta). Excluir de vez apaga as mensagens das partes e
  // deixa uma lapide k:"d" para o arquivo nao ressuscitar numa reconstrucao.
  private uniquePath(desired: string, selfId: string, provider?: string): string {
    const cur = this.db.getFileByPath(desired, provider);
    if (!cur || cur.id === selfId) return desired;
    const slash = desired.lastIndexOf('/');
    const dir = slash >= 0 ? desired.slice(0, slash + 1) : '';
    const name = slash >= 0 ? desired.slice(slash + 1) : desired;
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let i = 2; i < 1000; i++) {
      const cand = `${dir}${base} (${i})${ext}`;
      const existing = this.db.getFileByPath(cand, provider);
      if (!existing || existing.id === selfId) return cand;
    }
    return desired;
  }

  private async postIndexOp(record: Record<string, unknown>, acct: TelegramAccount = this.account): Promise<void> {
    if (this.devMock) return;
    if (!acct.service || !acct.loggedIn) throw new Error(`Entre na conta ${this.providerLabel(acct.id)} primeiro.`);
    const idxRef = await this.ensureIndexChannel(true, acct);
    if (!idxRef) throw new Error('Canal de índice indisponível.');
    await acct.call(() => acct.service!.sendText(JSON.stringify(record), idxRef));
  }

  private async moveFileLogical(file: FileRow, newPath: string): Promise<void> {
    if (file.provider && isDriveId(file.provider)) {
      const provider = this.providers.get(file.provider);
      if (!provider || !provider.isConnected()) throw new Error(`${this.providerLabel(file.provider)} desconectado.`);
      const toTrash = topFolderOf(newPath) === TRASH_FOLDER;
      const fromTrash = topFolderOf(file.path) === TRASH_FOLDER;
      const remoteNew = stripAccountFolder(newPath, this.entryOf(file.provider));
      if (toTrash && !fromTrash) await provider.trash(file.remoteId);
      else if (fromTrash && !toTrash) await provider.restore(file.remoteId, remoteNew);
      else await provider.rename(file.remoteId, newPath.split('/').pop() || newPath, remoteNew);
      this.db.renameFile(file.id, newPath);
      this.db.setTrashed(file.id, toTrash);
    } else {
      const acct = this.telegramAccount(isTelegramId(file.provider || '') ? file.provider : 'telegram');
      await this.postIndexOp({ v: 2, k: 'r', id: file.id, p: newPath, at: Math.floor(Date.now() / 1000) }, acct);
      this.db.renameFile(file.id, newPath);
    }
    const oldPath = file.path;
    if (this.settings.pinned.includes(oldPath)) {
      this.settings.pinned = this.settings.pinned.map((p) => (p === oldPath ? newPath : p));
      saveSettings(this.settings);
    }
    if (IS_WINDOWS && this.cf.ready) {
      try {
        await this.cf.remove(oldPath);
      } catch {
        // placeholder antigo some na reconciliacao
      }
      await this.reconcile().catch(() => undefined);
    } else if (!IS_WINDOWS && this.settings.rootPath) {
      const from = safeJoin(this.settings.rootPath, oldPath);
      const to = safeJoin(this.settings.rootPath, newPath);
      if (from && to && existsSync(from)) {
        await fsp.mkdir(dirname(to), { recursive: true }).catch(() => undefined);
        await fsp.rename(from, to).catch(async () => {
          await fsp.copyFile(from, to).catch(() => undefined);
          await fsp.unlink(from).catch(() => undefined);
        });
      }
      await this.reconcile().catch(() => undefined);
    }
    this.emit({ type: 'state' });
  }

  async renameFile(relRaw: string, newNameRaw: string): Promise<{ ok: boolean; message?: string; path?: string }> {
    const rel = normalizeRel(relRaw);
    const file = this.db.getFileByPath(rel);
    if (!file) return { ok: false, message: 'Arquivo não encontrado no índice.' };
    if (isInternalPath(rel)) return { ok: false, message: 'Arquivo interno não pode ser renomeado.' };
    const newName = sanitizeFileName(String(newNameRaw || ''), '');
    if (!newName) return { ok: false, message: 'Informe um nome válido.' };
    const slash = rel.lastIndexOf('/');
    const dir = slash >= 0 ? rel.slice(0, slash) : '';
    const newPath = dir ? `${dir}/${newName}` : newName;
    if (newPath === rel) return { ok: true, path: rel };
    const clash = this.db.getFileByPath(newPath, file.provider);
    if (clash && clash.id !== file.id) return { ok: false, message: `Já existe um arquivo chamado “${newName}” nesta pasta.` };
    try {
      await this.moveFileLogical(file, newPath);
      return { ok: true, path: newPath };
    } catch (e: any) {
      return { ok: false, message: humanError(e) };
    }
  }

  async trashFile(relRaw: string): Promise<{ ok: boolean; message?: string; path?: string }> {
    const rel = normalizeRel(relRaw);
    const file = this.db.getFileByPath(rel);
    if (!file) return { ok: false, message: 'Arquivo não encontrado no índice.' };
    if (isInternalPath(rel)) return { ok: false, message: 'Arquivo interno não pode ir para a lixeira.' };
    if (topFolderOf(rel) === TRASH_FOLDER) return { ok: true, path: rel };
    const name = rel.split('/').pop() || rel;
    const newPath = this.uniquePath(`${TRASH_FOLDER}/${name}`, file.id, file.provider);
    try {
      await this.moveFileLogical(file, newPath);
      return { ok: true, path: newPath };
    } catch (e: any) {
      return { ok: false, message: humanError(e) };
    }
  }

  async restoreFile(relRaw: string): Promise<{ ok: boolean; message?: string; path?: string }> {
    const rel = normalizeRel(relRaw);
    const file = this.db.getFileByPath(rel);
    if (!file) return { ok: false, message: 'Arquivo não encontrado no índice.' };
    if (topFolderOf(rel) !== TRASH_FOLDER) return { ok: false, message: 'Este arquivo não está na lixeira.' };
    const name = rel.split('/').pop() || rel;
    const restored = withAccountFolder(categoryPathForFile(name), this.entryOf(file.provider));
    const newPath = this.uniquePath(restored, file.id, file.provider);
    try {
      await this.moveFileLogical(file, newPath);
      return { ok: true, path: newPath };
    } catch (e: any) {
      return { ok: false, message: humanError(e) };
    }
  }

  async deleteFilePermanent(relRaw: string): Promise<{ ok: boolean; message?: string }> {
    const rel = normalizeRel(relRaw);
    const file = this.db.getFileByPath(rel);
    if (!file) return { ok: false, message: 'Arquivo não encontrado no índice.' };
    if (isInternalPath(rel)) return { ok: false, message: 'Arquivo interno não pode ser excluído por aqui.' };
    try {
      const acct = this.telegramAccount(isTelegramId(file.provider || '') ? file.provider : 'telegram');
      if (file.provider && isDriveId(file.provider)) {
        const provider = this.providers.get(file.provider);
        if (!provider || !provider.isConnected()) throw new Error(`${this.providerLabel(file.provider)} desconectado.`);
        await provider.deletePermanent(file.remoteId);
      } else {
        // lapide primeiro: se algo falhar no meio, a reconstrucao nao ressuscita o arquivo
        await this.postIndexOp({ v: 2, k: 'd', id: file.id, at: Math.floor(Date.now() / 1000) }, acct);
      }
      if (!this.devMock && acct.service && isTelegramId(file.provider || 'telegram')) {
        const parts = this.db.getParts(file.id);
        const mainIds = parts.filter((p) => p.src === 'main').map((p) => p.msgId);
        const idxIds = parts.filter((p) => p.src === 'idx').map((p) => p.msgId);
        if (mainIds.length) await acct.call(() => acct.service!.deleteMessages(mainIds, acct.channel));
        if (idxIds.length && acct.indexChannel) await acct.call(() => acct.service!.deleteMessages(idxIds, acct.indexChannel));
        const recordMsg = acct.indexRecordMsgs.get(file.id);
        if (recordMsg && acct.indexChannel) {
          await acct.service.deleteMessages([recordMsg], acct.indexChannel).catch(() => undefined);
          acct.indexRecordMsgs.delete(file.id);
        }
      }
      this.db.removeFile(file.id);
      if (this.settings.pinned.includes(rel)) {
        this.settings.pinned = this.settings.pinned.filter((p) => p !== rel);
        saveSettings(this.settings);
      }
      if (IS_WINDOWS && this.cf.ready) {
        try {
          await this.cf.remove(rel);
        } catch {
          // ignora
        }
        await this.reconcile().catch(() => undefined);
      } else if (!IS_WINDOWS && this.settings.rootPath) {
        const full = safeJoin(this.settings.rootPath, rel);
        if (full) await fsp.unlink(full).catch(() => undefined);
        await this.reconcile().catch(() => undefined);
      }
      this.emit({ type: 'state' });
      return { ok: true };
    } catch (e: any) {
      return { ok: false, message: humanError(e) };
    }
  }

  // ---------- painel web local ----------
  private webListFiles(): WebFile[] {
    return this.db
      .listCompleteFiles()
      .filter((f) => !isInternalPath(f.path))
      .map((f) => ({
        id: f.id,
        path: f.path,
        name: f.path.split('/').pop() || f.path,
        folder: topFolderOf(f.path),
        size: f.size,
        mtime: f.mtime,
        trashed: topFolderOf(f.path) === TRASH_FOLDER,
        account: this.providerLabel(f.provider || 'telegram'),
      }));
  }

  private async webStreamRange(id: string, start: number, end: number, onChunk: (piece: Buffer) => Promise<boolean>): Promise<void> {
    const file = this.db.getFileById(id);
    if (!file) throw new Error('Arquivo não encontrado no índice.');
    const length = Math.max(0, end - start + 1);
    if (this.devMock) {
      await this.streamSyntheticZeros(file.size, start, length, onChunk);
      return;
    }
    await this.streamFileRange(file, start, length, onChunk);
  }

  private ensureWebToken(): string {
    if (!this.settings.webToken || this.settings.webToken.length < 24) {
      this.settings.webToken = randomBytes(24).toString('base64url');
      saveSettings(this.settings);
    }
    return this.settings.webToken;
  }

  private async startWebPanelIfEnabled(): Promise<void> {
    if (!this.settings.webEnabled || !this.webPanel) return;
    const token = this.ensureWebToken();
    const status = await this.webPanel.start({ port: this.settings.webPort, lan: this.settings.webLan, token });
    if (status.running) this.log(`Painel web local em ${status.url} (token na tela do app)`);
    else if (status.error) this.log('Painel web: ' + status.error);
    this.emit({ type: 'state' });
  }

  async setWebPanel(opts: { enabled?: boolean; port?: number; lan?: boolean; regenerateToken?: boolean }): Promise<{ ok: boolean; message?: string; web: WebPanelStatus & { token: string } }> {
    if (opts.port !== undefined) {
      const port = Number(opts.port);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        return { ok: false, message: 'Porta inválida: use um número entre 1024 e 65535.', web: this.webStatus() };
      }
      this.settings.webPort = port;
    }
    if (opts.lan !== undefined) this.settings.webLan = !!opts.lan;
    if (opts.enabled !== undefined) this.settings.webEnabled = !!opts.enabled;
    if (opts.regenerateToken) this.settings.webToken = randomBytes(24).toString('base64url');
    saveSettings(this.settings);
    if (this.settings.webEnabled) {
        if (!this.anyConnected() && !this.devMock) {
        return { ok: false, message: 'Entre no Telegram ou conecte um provedor para ligar o painel web.', web: this.webStatus() };
      }
      await this.startWebPanelIfEnabled();
      const web = this.webStatus();
      return { ok: web.running, message: web.running ? undefined : web.error || 'Não foi possível iniciar o painel web.', web };
    }
    await this.webPanel?.stop().catch(() => undefined);
    this.emit({ type: 'state' });
    return { ok: true, web: this.webStatus() };
  }

  private webStatus(): WebPanelStatus & { token: string } {
    const base = this.webPanel
      ? this.webPanel.status(this.settings.webEnabled)
      : { enabled: this.settings.webEnabled, running: false, port: this.settings.webPort, lan: this.settings.webLan, url: '', error: '' };
    return { ...base, port: base.running ? base.port : this.settings.webPort, lan: this.settings.webLan, token: this.settings.webToken || '' };
  }

  async openWebPanel(): Promise<{ ok: boolean; message?: string }> {
    const web = this.webStatus();
    if (!web.running || !web.url) return { ok: false, message: web.error || 'O painel web está desligado.' };
    const err = await shell.openExternal(`${web.url}?token=${encodeURIComponent(this.ensureWebToken())}`).then(
      () => '',
      (e: any) => String(e?.message || e),
    );
    return err ? { ok: false, message: err } : { ok: true };
  }

  async getState(): Promise<UiState> {
    const all = this.db.listCompleteFiles().filter((f) => !isInternalPath(f.path));
    const disabled = new Set(this.settings.disabledFolders);
    const pinned = new Set(this.settings.pinned);
    const files: FileView[] = [];
    const activeByRel = new Map<string, ActiveFetch>();
    for (const af of this.activeFetches.values()) activeByRel.set(af.rel, af);

    for (const f of all) {
      let st: PlaceholderStat | null = null;
      let linuxOnDisk = 0;
      if (IS_WINDOWS && this.cf.ready) {
        try {
          st = await this.cf.stat(f.path);
        } catch {
          st = null;
        }
      } else if (!IS_WINDOWS && this.settings.rootPath) {
        const full = safeJoin(this.settings.rootPath, f.path);
        if (full) {
          const lst = await fsp.stat(full).catch(() => null);
          if (lst && lst.isFile()) linuxOnDisk = Math.min(lst.size, f.size);
        }
      }
      const onDisk = IS_WINDOWS ? (st && st.exists ? st.onDisk : 0) : linuxOnDisk;
      const af = activeByRel.get(f.path);
      const linuxDl = this.linuxDownloads.get(f.path);
      const isPinned = pinned.has(f.path) || (st ? st.pinState === 1 : false);
      let state: FileView['state'];
      if (af || linuxDl) state = 'downloading';
      else if (isPinned) state = 'pinned';
      else if (onDisk >= f.size && f.size > 0) state = 'local';
      else if (onDisk > 0) state = 'partial';
      else if (IS_WINDOWS && this.cf.ready && st && !st.exists) state = 'missing';
      else state = 'cloud';
      const top = topFolderOf(f.path);
      files.push({
        id: f.id,
        path: f.path,
        name: top ? f.path.slice(top.length + 1) : f.path,
        size: f.size,
        mtime: f.mtime,
        onDisk: Math.min(onDisk, f.size),
        state,
        pinned: isPinned,
        selected: !top || !disabled.has(top),
        topFolder: top,
        provider: f.provider || 'telegram',
        providerLabel: this.providerLabel(f.provider || 'telegram'),
        downloading: af ? { done: Math.min(af.done, af.total), total: af.total } : linuxDl ? { done: Math.min(linuxDl.done, linuxDl.total), total: linuxDl.total } : null,
      });
    }

    const folderMap = new Map<string, FolderView>();
    for (const f of files) {
      if (!f.topFolder) continue;
      let fv = folderMap.get(f.topFolder);
      if (!fv) {
        fv = {
          name: f.topFolder,
          selected: !disabled.has(f.topFolder),
          files: 0,
          bytes: 0,
          localBytes: 0,
          pinned: 0,
          isCategory: categoryRank(f.topFolder) < CATEGORY_ORDER.length,
          localOnly: false,
        };
        folderMap.set(f.topFolder, fv);
      }
      fv.files++;
      fv.bytes += f.size;
      fv.localBytes += f.onDisk;
      if (f.pinned) fv.pinned++;
    }
    // pastas criadas pelo usuario no Explorer (mesmo vazias) tambem aparecem no app
    const diskDirs = this.settings.rootPath ? await this.listTopDiskDirs(this.settings.rootPath) : [];
    if (diskDirs.length) {
      for (const m of mergeLocalFolderNames(Array.from(folderMap.keys()), diskDirs, this.settings.disabledFolders)) {
        if (folderMap.has(m.name)) continue;
        folderMap.set(m.name, {
          name: m.name,
          selected: !disabled.has(m.name),
          files: 0,
          bytes: 0,
          localBytes: 0,
          pinned: 0,
          isCategory: categoryRank(m.name) < CATEGORY_ORDER.length,
          localOnly: true,
        });
      }
    }
    // todas as pastas (categorias e locais) em ordem alfabética, igual ao Explorer
    const folders = Array.from(folderMap.values()).sort(
      (a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }) || a.name.localeCompare(b.name),
    );

    const activeFiles = files.filter((f) => f.topFolder !== TRASH_FOLDER);
    const stats = {
      files: activeFiles.length,
      totalBytes: activeFiles.reduce((a, f) => a + f.size, 0),
      localBytes: files.filter((f) => f.selected).reduce((a, f) => a + f.onDisk, 0),
      selectedBytes: files.filter((f) => f.selected).reduce((a, f) => a + f.size, 0),
      pinned: files.filter((f) => f.pinned).length,
      downloading: activeByRel.size,
    };

    const home = app.getPath('home');
    return {
      version: app.getVersion(),
      platform: PLATFORM,
      sessionSecure: sessionStorageSecure(),
      apiConfigured: !!this.api,
      apiError: this.apiError,
      loggedIn: this.loggedIn,
      user: this.user,
      rootPath: this.settings.rootPath,
      defaultRootSuggestion: join(home, 'Merlin Driver'),
      channel: this.account.channel ? { id: this.account.channel.id, title: this.account.channel.title } : null,
      helperReady: this.helperReady,
      helperError: this.helperError,
      syncing: this.syncing,
      syncingManual: this.syncingManual,
      syncError: this.syncError,
      files,
      folders,
      stats,
      auth: { ...(this.telegramAccounts.get(this.authTargetId)?.auth || this.auth) },
      authAccountId: this.authTargetId,
      freya: { ligada: this.settings.freyaNuvem.ligada, avisoAceito: this.settings.freyaNuvem.avisoAceito, aviso: AVISO_PRIVACIDADE_FREYA_MERLIN },
      uploading: this.uploading,
      upload: this.upload ? { ...this.upload } : null,
      update: this.buildUpdateView(),
      drive: this.driveInfo ? { ...this.driveInfo } : null,
      web: this.webStatus(),
      // Todas as contas (Telegram e Drive, principal + extras) na lista unica.
      providers: this.settings.accounts.map((entry) => {
        const base = entry.kind === 'telegram' ? 'Telegram' : 'Google Drive';
        try {
          if (entry.kind === 'telegram') {
            const acct = this.telegramAccounts.get(entry.id);
            return {
              id: entry.id, label: base, kind: entry.kind, folder: entry.folder, isMain: isMainAccount(entry.id),
              configured: !!this.api, connected: !!acct?.loggedIn,
              accountLabel: entry.label || (acct?.user ? (acct.user.username ? '@' + acct.user.username : acct.user.firstName) : ''),
              usedBytes: null, totalBytes: null, error: '', isDefault: this.settings.defaultProvider === entry.id,
            };
          }
          const prov = this.providers.get(entry.id);
          const q = this.providerQuota.get(entry.id);
          return {
            id: entry.id, label: base, kind: entry.kind, folder: entry.folder, isMain: isMainAccount(entry.id),
            configured: this.providerConfigured(entry.id),
            connected: !!prov?.isConnected(), accountLabel: entry.label || prov?.accountLabel() || '',
            usedBytes: q ? q.used : null, totalBytes: q ? q.total : null,
            error: this.providerErrors.get(entry.id) || '',
            isDefault: this.settings.defaultProvider === entry.id,
          };
        } catch (e: any) {
          return {
            id: entry.id, label: base, kind: entry.kind, folder: entry.folder, isMain: isMainAccount(entry.id),
            configured: false, connected: false, accountLabel: entry.label || '',
            usedBytes: null, totalBytes: null,
            error: `Conta indisponível: ${String(e?.message || e)}`, isDefault: false,
          };
        }
      }),
      defaultProvider: this.settings.defaultProvider,
      categoryProviders: { ...this.settings.categoryProviders },
    };
  }

  // ---------- Freya na nuvem (desligada por padrao, so sob clique) ----------
  private freya(): FreyaNuvemMerlin {
    if (!this.freyaClient) {
      this.freyaClient = criarFreyaNuvemMerlin({
        carregarEstado: () => (this.settings.freyaNuvem.instalacao ? { ...this.settings.freyaNuvem } : null),
        salvarEstado: (estado) => { this.settings.freyaNuvem = { ...estado }; saveSettings(this.settings); },
      });
    }
    return this.freyaClient;
  }
  setFreyaNuvem(ligada: boolean): { ok: boolean; message?: string } {
    // Ligar so acontece pelo botao que mostra o aviso inteiro na tela.
    if (ligada) this.freya().aceitarAvisoELigar();
    else this.freya().desligar();
    this.emit({ type: 'state' });
    return { ok: true };
  }
  private arquivosParaFreya(): Array<{ nome: string; categoria: string; data: string }> {
    // So nome final/categoria/data; o modulo ainda filtra telefone/e-mail.
    return this.db.listCompleteFiles()
      .filter((f) => !isInternalPath(f.path) && topFolderOf(f.path) !== TRASH_FOLDER)
      .map((f) => ({
        nome: f.path,
        categoria: categoryForFile(f.path),
        data: new Date((f.mtime || 0) * 1000).toISOString().slice(0, 10),
      }));
  }
  async freyaBuscaArquivos(pedido: string): Promise<{ ok: boolean; resposta?: string; message?: string }> {
    try {
      return { ok: true, resposta: await this.freya().buscaArquivos(pedido, this.arquivosParaFreya()) };
    } catch (e: any) {
      return { ok: false, message: String(e?.message || e) };
    }
  }
  async freyaSugerirOrganizacao(): Promise<{ ok: boolean; resposta?: string; message?: string }> {
    try {
      return { ok: true, resposta: await this.freya().sugerirOrganizacao(this.arquivosParaFreya()) };
    } catch (e: any) {
      return { ok: false, message: String(e?.message || e) };
    }
  }
  async freyaExplicarErro(texto: string): Promise<{ ok: boolean; resposta?: string; message?: string }> {
    try {
      return { ok: true, resposta: await this.freya().explicarErroSync(texto || this.syncError) };
    } catch (e: any) {
      return { ok: false, message: String(e?.message || e) };
    }
  }

  async shutdown(): Promise<void> {
    this.stopping = true;
    await this.webPanel?.stop().catch(() => undefined);
    for (const acct of this.telegramAccounts.values()) this.cancelQr(acct.id);
    if (this.stateTimer) clearTimeout(this.stateTimer);
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.localWatchTimer) {
      clearInterval(this.localWatchTimer);
      this.localWatchTimer = null;
    }
    this.stopLocalFsWatcher();
    try {
      if (IS_WINDOWS && this.cf.ready) await this.cf.stop();
    } catch {
      // ignora
    }
    for (const acct of this.telegramAccounts.values()) {
      try { await acct.service?.destroy(); } catch { /* ignora */ }
    }
    try {
      this.db.close();
    } catch {
      // ignora
    }
  }
}
