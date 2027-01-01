// Renderer do Merlin Driver: TS puro, sem framework. Compilado pelo esbuild para dist/renderer/app.js.

interface AuthSnapshot {
  qrUrl: string | null;
  qrDataUrl: string | null;
  qrExpires: number;
  qrActive: boolean;
  waitingPassword: boolean;
  passwordHint: string;
  passwordScope: 'qr' | 'phone' | '';
  waitingCode: boolean;
  codeViaApp: boolean;
  phone: string;
}

interface FileView {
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

interface ProviderView {
  id: string; label: string; kind: string; folder: string; isMain: boolean;
  configured: boolean; connected: boolean;
  accountLabel: string; usedBytes: number | null; totalBytes: number | null;
  error: string; isDefault: boolean;
}

interface FolderView {
  name: string;
  selected: boolean;
  files: number;
  bytes: number;
  localBytes: number;
  pinned: number;
  isCategory: boolean;
  localOnly: boolean;
}

interface UploadSnapshot {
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

type UpdatePhase = 'idle' | 'downloading' | 'verifying' | 'ready' | 'deferred' | 'waiting-close' | 'installing' | 'error';

interface UpdateView {
  current: string;
  hasManifest: boolean;
  latest: string | null;
  available: boolean;
  notes: string;
  publishedAt: number;
  kind: 'nsis' | 'msi' | 'appimage' | 'deb' | null;
  size: number;
  phase: UpdatePhase;
  progressDone: number;
  progressTotal: number;
  error: string;
  autoUpdate: boolean;
  autoStatus: string;
  closeCountdownEndsAt: number;
}

interface VirtualDriveInfo {
  letter: string;
  root: string;
  label: string;
  mounted: boolean;
  persistent: boolean;
  error?: string;
}

interface UiState {
  version: string;
  platform: 'windows' | 'linux' | 'other';
  sessionSecure: boolean;
  apiConfigured: boolean;
  apiError: string;
  loggedIn: boolean;
  user: { id: string; firstName: string; lastName: string; username: string } | null;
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
  web: { enabled: boolean; running: boolean; port: number; lan: boolean; url: string; error: string; token: string };
  providers: ProviderView[];
  authAccountId: string;
  freya: { ligada: boolean; avisoAceito: boolean; aviso: string };
  defaultProvider: string;
  categoryProviders: Record<string, string>;
}

declare global {
  interface Window {
    merlin: {
      invoke: (channel: string, ...args: unknown[]) => Promise<any>;
      onEvent: (cb: (evt: any) => void) => () => void;
    };
  }
}

// ---------- estado local ----------
let S: UiState | null = null;
let authTab: 'qr' | 'phone' = 'qr';
let authError = '';
let authBusy = false;
let phoneSent = false;
let codeSent = false;
let qrStarted = false;
let authTargetId = 'telegram';
let addingAccount = false;
let freyaResult = '';
let freyaBusy = false;
let lastMainJson = '';
let lastLoginKey = '';
let collapsed = new Set<string>();
let importingBusy = false;
let lastUpload: UploadSnapshot | null = null;
let refreshing = false;
let updatePanelOpen = false;
let updateChecking = false;
let lastPanelJson = '';

// pastas de categoria criadas automaticamente na importacao
const CATEGORY_META: Record<string, { icon: string; color: string; bg: string; border: string }> = {
  Fotos: { icon: 'image', color: '#ff9ecb', bg: 'rgba(255,158,203,.11)', border: 'rgba(255,158,203,.24)' },
  'Vídeos': { icon: 'video', color: '#b9a4ff', bg: 'rgba(185,164,255,.12)', border: 'rgba(185,164,255,.25)' },
  'Músicas': { icon: 'music', color: '#7fe0a8', bg: 'rgba(127,224,168,.11)', border: 'rgba(127,224,168,.24)' },
  Documentos: { icon: 'doc', color: '#8fc8ff', bg: 'rgba(143,200,255,.11)', border: 'rgba(143,200,255,.24)' },
  Aplicativos: { icon: 'rocket', color: '#8fe9ff', bg: 'rgba(143,233,255,.11)', border: 'rgba(143,233,255,.24)' },
  Compactados: { icon: 'archive', color: '#ffcf8a', bg: 'rgba(255,207,138,.11)', border: 'rgba(255,207,138,.24)' },
  Outros: { icon: 'box', color: '#aab8d8', bg: 'rgba(170,184,216,.10)', border: 'rgba(170,184,216,.22)' },
  Lixeira: { icon: 'trash', color: '#ffb3bf', bg: 'rgba(255,107,129,.10)', border: 'rgba(255,107,129,.24)' },
};

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => document.querySelector(sel) as T;

function invoke<T = any>(channel: string, ...args: unknown[]): Promise<T> {
  return window.merlin.invoke(channel, ...args) as Promise<T>;
}

function cleanErr(e: any): string {
  let m = String(e?.message || e || 'erro');
  m = m.replace(/^Error invoking remote method '[^']+':\s*/, '');
  m = m.replace(/^Error:\s*/, '');
  return m;
}

function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const nf1 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  if (i === 0) return `${Math.round(v)} B`;
  return `${nf1.format(v)} ${units[i]}`;
}

// ---------- icones ----------
function ic(name: string, size = 16): string {
  const a = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
  switch (name) {
    case 'folder':
      return `<svg ${a}><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h4l2 2.5h7A2.5 2.5 0 0 1 21 10v7.5A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5Z"/></svg>`;
    case 'file':
      return `<svg ${a}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/></svg>`;
    case 'cloud':
      return `<svg ${a}><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 10.5a3.75 3.75 0 0 1-.5 7.5Z"/></svg>`;
    case 'download':
      return `<svg ${a}><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 20h16"/></svg>`;
    case 'pin':
      return `<svg ${a}><path d="M12 17v5"/><path d="M9 3h6l-1 6 3 3v2H7v-2l3-3Z"/></svg>`;
    case 'open':
      return `<svg ${a}><path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5"/></svg>`;
    case 'erase':
      return `<svg ${a}><path d="m7 21-4-4a1.5 1.5 0 0 1 0-2.1L13.5 4.4a2 2 0 0 1 2.8 0l3.3 3.3a2 2 0 0 1 0 2.8L10 20"/><path d="M22 21H7"/><path d="m10 8 6 6"/></svg>`;
    case 'refresh':
      return `<svg ${a}><path d="M20 11a8 8 0 0 0-14.9-3"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.9 3"/><path d="M20 20v-4h-4"/></svg>`;
    case 'plus':
      return `<svg ${a}><path d="M12 5v14"/><path d="M5 12h14"/></svg>`;
    case 'folderPlus':
      return `<svg ${a}><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h4l2 2.5h7A2.5 2.5 0 0 1 21 10v7.5A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5Z"/><path d="M12 11v5"/><path d="M9.5 13.5h5"/></svg>`;
    case 'chevron':
      return `<svg ${a}><path d="m9 6 6 6-6 6"/></svg>`;
    case 'logout':
      return `<svg ${a}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/></svg>`;
    case 'shield':
      return `<svg ${a}><path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6Z"/><path d="m9 12 2 2 4-4"/></svg>`;
    case 'check':
      return `<svg ${a}><path d="m5 12 5 5 9-10"/></svg>`;
    case 'alert':
      return `<svg ${a}><path d="M12 9v4"/><path d="M12 17h.01"/><path d="M10.3 3.9 2.6 17a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/></svg>`;
    case 'info':
      return `<svg ${a}><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/></svg>`;
    case 'sparkle':
      return `<svg ${a}><path d="M12 3c.9 3.9 3.2 6.2 7 7-3.8.8-6.1 3.1-7 7-.9-3.9-3.2-6.2-7-7 3.8-.8 6.1-3.1 7-7Z"/></svg>`;
    case 'key':
      return `<svg ${a}><circle cx="8" cy="15" r="4"/><path d="m11 12 9-9"/><path d="m17 6 2 2"/><path d="m14 9 2 2"/></svg>`;
    case 'drive':
      return `<svg ${a}><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 15h.01"/><path d="M11 15h6"/></svg>`;
    case 'image':
      return `<svg ${a}><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-4.5-4.5L6 20"/></svg>`;
    case 'video':
      return `<svg ${a}><rect x="3" y="5" width="13" height="14" rx="2.5"/><path d="m16 10 5-3v10l-5-3Z"/></svg>`;
    case 'music':
      return `<svg ${a}><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>`;
    case 'doc':
      return `<svg ${a}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/><path d="M9 13h6"/><path d="M9 17h6"/></svg>`;
    case 'archive':
      return `<svg ${a}><rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9"/><path d="M10 13h4"/></svg>`;
    case 'box':
      return `<svg ${a}><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Z"/><path d="m4 7.5 8 4.5 8-4.5"/><path d="M12 12v9"/></svg>`;
    case 'update':
      return `<svg ${a}><path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M4 20h16"/></svg>`;
    case 'close':
      return `<svg ${a}><path d="m6 6 12 12"/><path d="M18 6 6 18"/></svg>`;
    case 'trash':
      return `<svg ${a}><path d="M4 7h16"/><path d="M9 7V5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5v2"/><path d="m6.5 7 1 12a2 2 0 0 0 2 1.8h5a2 2 0 0 0 2-1.8l1-12"/><path d="M10 11v6M14 11v6"/></svg>`;
    case 'edit':
      return `<svg ${a}><path d="M16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1 1-4Z"/></svg>`;
    case 'globe':
      return `<svg ${a}><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.5 2.6 3.8 5.7 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3Z"/></svg>`;
    case 'restore':
      return `<svg ${a}><path d="M4 10a8 8 0 1 1-1 6"/><path d="M3 4v6h6"/></svg>`;
    case 'rocket':
      return `<svg ${a}><path d="M12 15c-1.5-1.5-3-4-3-7 2.5-3.5 6-5 10-5 0 4-1.5 7.5-5 10-3 0-5.5-1.5-7-3Z"/><path d="M9 15c-2 1-3 3-3 6 3 0 5-1 6-3"/><circle cx="15" cy="9" r="1.4"/></svg>`;
    default:
      return '';
  }
}

function fileTint(name: string): { color: string; bg: string; label: string } {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'heic', 'heif', 'avif', 'tif', 'tiff', 'ico', 'psd'].includes(ext)) return { color: '#ff9ecb', bg: 'rgba(255,158,203,.10)', label: 'IMG' };
  if (['mp4', 'mkv', 'mov', 'avi', 'webm', 'wmv', 'm4v', 'mpg', 'mpeg', '3gp', 'flv'].includes(ext)) return { color: '#b9a4ff', bg: 'rgba(185,164,255,.10)', label: 'VID' };
  if (['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac', 'opus', 'wma', 'aiff', 'mid', 'midi'].includes(ext)) return { color: '#7fe0a8', bg: 'rgba(127,224,168,.10)', label: 'AUD' };
  if (ext === 'pdf') return { color: '#ff9b8a', bg: 'rgba(255,155,138,.10)', label: 'PDF' };
  if (['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'iso', 'cab'].includes(ext)) return { color: '#ffcf8a', bg: 'rgba(255,207,138,.10)', label: 'ZIP' };
  if (['doc', 'docx', 'odt', 'rtf', 'txt', 'md'].includes(ext)) return { color: '#8fc8ff', bg: 'rgba(143,200,255,.10)', label: 'DOC' };
  if (['xls', 'xlsx', 'ods', 'csv'].includes(ext)) return { color: '#7fe0a8', bg: 'rgba(127,224,168,.10)', label: 'XLS' };
  if (['ppt', 'pptx', 'odp'].includes(ext)) return { color: '#ffb38a', bg: 'rgba(255,179,138,.10)', label: 'PPT' };
  if (['exe', 'msi', 'msix', 'msixbundle', 'appx', 'appxbundle', 'apk', 'xapk', 'apks', 'aab', 'ipa', 'dmg', 'pkg', 'deb', 'rpm', 'appimage', 'bat', 'cmd', 'com', 'ps1', 'vbs', 'jar', 'reg', 'scr', 'cpl', 'lnk'].includes(ext)) return { color: '#8fe9ff', bg: 'rgba(143,233,255,.10)', label: 'APP' };
  return { color: '#a9b8d8', bg: 'rgba(169,184,216,.10)', label: ext ? ext.slice(0, 3).toUpperCase() : 'FILE' };
}

// ---------- toasts / modal ----------
function toast(kind: 'ok' | 'error' | 'info', message: string): void {
  const root = $('#toasts');
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  const iconName = kind === 'ok' ? 'check' : kind === 'error' ? 'alert' : 'info';
  el.innerHTML = `<span class="t-ic">${ic(iconName, 13)}</span><span>${esc(message)}</span>`;
  root.appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 300);
  }, 5200);
  while (root.children.length > 4) root.firstElementChild?.remove();
}

function showModal(opts: { title: string; text: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolveM) => {
    const root = $('#modal');
    root.classList.remove('hidden');
    root.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <h3>${esc(opts.title)}</h3>
        <p>${opts.text}</p>
        <div class="modal-actions">
          <button class="btn btn-ghost" data-modal="cancel">${esc(opts.cancelLabel || 'Cancelar')}</button>
          <button class="btn ${opts.danger ? 'btn-danger-soft' : 'btn-primary'}" data-modal="ok" style="${opts.danger ? 'border:1px solid rgba(255,107,129,.35);background:rgba(255,107,129,.12);color:#ffb3bf' : ''}">${esc(opts.confirmLabel || 'Continuar')}</button>
        </div>
      </div>`;
    const done = (v: boolean) => {
      root.classList.add('hidden');
      root.innerHTML = '';
      document.removeEventListener('keydown', onKey);
      resolveM(v);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') done(false);
    };
    document.addEventListener('keydown', onKey);
    root.querySelector('[data-modal="cancel"]')?.addEventListener('click', () => done(false));
    root.querySelector('[data-modal="ok"]')?.addEventListener('click', () => done(true));
    root.addEventListener('click', (e) => {
      if (e.target === root) done(false);
    });
  });
}

function showPromptModal(opts: { title: string; text: string; value: string; confirmLabel?: string }): Promise<string | null> {
  return new Promise((resolveM) => {
    const root = $('#modal');
    root.classList.remove('hidden');
    root.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <h3>${esc(opts.title)}</h3>
        <p>${opts.text}</p>
        <div class="field" style="margin-bottom:16px"><input id="prompt-input" type="text" value="${esc(opts.value)}" autocomplete="off" spellcheck="false" /></div>
        <div class="modal-actions">
          <button class="btn btn-ghost" data-modal="cancel">Cancelar</button>
          <button class="btn btn-primary" data-modal="ok">${esc(opts.confirmLabel || 'Salvar')}</button>
        </div>
      </div>`;
    const input = root.querySelector<HTMLInputElement>('#prompt-input')!;
    const done = (v: string | null) => {
      root.classList.add('hidden');
      root.innerHTML = '';
      document.removeEventListener('keydown', onKey);
      resolveM(v);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') done(null);
      if (e.key === 'Enter') done(input.value.trim() || null);
    };
    document.addEventListener('keydown', onKey);
    root.querySelector('[data-modal="cancel"]')?.addEventListener('click', () => done(null));
    root.querySelector('[data-modal="ok"]')?.addEventListener('click', () => done(input.value.trim() || null));
    input.focus();
    input.select();
  });
}

// ---------- login ----------
function loginKey(): string {
  const a = S?.auth;
  return JSON.stringify([authTab, authBusy, authError, phoneSent, codeSent, a?.qrDataUrl, a?.waitingPassword, a?.passwordScope, a?.passwordHint, a?.waitingCode, !!S?.apiConfigured]);
}

function installerKindLabel(kind: string | null | undefined): string {
  return kind === 'msi' ? 'MSI' : kind === 'appimage' ? 'AppImage' : kind === 'deb' ? 'pacote .deb' : 'NSIS (.exe)';
}
const isLinux = (): boolean => S?.platform === 'linux';

function hideBoot(): void {
  document.querySelector('#boot-view')?.classList.add('hidden');
}

function renderLogin(force = false): void {
  hideBoot();
  const view = $('#login-view');
  view.classList.remove('hidden');
  $('#main-view').classList.add('hidden');
  if (!S) return;
  const key = loginKey();
  if (!force && key === lastLoginKey) return;
  lastLoginKey = key;
  const a = S.auth;

  const linux = isLinux();
  const brand = `
    <div class="login-brand">
      <div class="login-logo">
        <img class="login-logo-wordmark" src="logo-wordmark.png" alt="Merlin Driver — Seus arquivos, como mágica." draggable="false" />
      </div>
      <div>
        <h1 class="login-headline">Seu Telegram,<br/><span>como um disco</span> no ${linux ? 'Linux' : 'Windows'}.</h1>
        <p class="login-sub">${linux
          ? 'O Merlin Driver guarda seus arquivos em um canal privado do Telegram e sincroniza uma pasta no seu computador — o conteúdo só é baixado quando você abre ou fixa o arquivo.'
          : 'O Merlin Driver guarda seus arquivos em um canal privado do Telegram e mostra tudo no Explorer como placeholders nativos — sem ocupar espaço até você abrir.'}</p>
        <div class="login-points">
          <div class="login-point"><span class="pt-ic">${ic('cloud', 15)}</span><div><b>Zero conteúdo no disco.</b> A sincronização traz só metadados (nome, tamanho, hash e partes).</div></div>
          <div class="login-point"><span class="pt-ic">${ic('archive', 15)}</span><div><b>Tudo no lugar certo.</b> Fotos, vídeos, músicas, documentos, aplicativos e compactados são separados em pastas automaticamente ao importar.</div></div>
          <div class="login-point"><span class="pt-ic">${ic('erase', 15)}</span><div><b>Liberar espaço de verdade.</b> Apaga a cópia local e mantém o arquivo no Telegram.</div></div>
          <div class="login-point"><span class="pt-ic">${ic('shield', 15)}</span><div><b>Seguro por padrão.</b> ${linux
            ? (S.sessionSecure ? 'Sessão cifrada pelo chaveiro do sistema (GNOME Keyring/KWallet).' : 'Sem chaveiro do sistema nesta sessão: o login fica em arquivo só seu (permissão 0600).')
            : 'Sessão cifrada pelo cofre do Windows (DPAPI).'} Login só por QR Code ou código oficial — o app nunca pede sua senha.</div></div>
        </div>
      </div>
      <div class="login-foot">v${esc(S.version)} · ${linux ? 'Linux x64 (AppImage/.deb) · pasta sincronizada' : 'Windows 10/11 x64 · pasta em volume NTFS'} · Telegram e Google Drive como armazenamento</div>
    </div>`;

  let panel = '';
  if (!S.apiConfigured) {
    panel = `
      <div class="auth-card">
        <h2 class="auth-title">Configuração necessária</h2>
        <div class="alert alert-error">${ic('alert', 16)}<div>Não encontrei <b>config.json</b> com <code>api_id</code> e <code>api_hash</code>. ${esc(S.apiError)}</div></div>
        <p class="auth-desc">Crie um arquivo <code>config.local.json</code> na pasta do projeto com suas credenciais de <b>my.telegram.org</b> e rode <code>npm run dist</code> novamente — o build copia o arquivo para dentro do app como <code>config.json</code>.</p>
      </div>`;
  } else if (authTab === 'qr') {
    if (a.waitingPassword && a.passwordScope === 'qr') {
      panel = `
        <div class="auth-card">
          <h2 class="auth-title">Verificação em duas etapas</h2>
          <p class="auth-desc">O QR Code foi lido. Sua conta tem senha 2FA: digite-a uma única vez. Ela fica só na memória e nunca é salva nem registrada.</p>
          ${authError ? `<div class="alert alert-error">${ic('alert', 16)}<div>${esc(authError)}</div></div>` : ''}
          <div class="pw-step">
            <form id="qr-pw-form">
              <div class="field">
                <label for="qr-pw">Senha da nuvem (2FA)</label>
                <input id="qr-pw" type="password" autocomplete="off" placeholder="Senha do Telegram" ${authBusy ? 'disabled' : ''} />
              </div>
              <button class="btn btn-primary btn-block" type="submit" ${authBusy ? 'disabled' : ''}>${authBusy ? '<span class="spin"></span> Verificando…' : 'Confirmar senha'}</button>
            </form>
          </div>
          <div class="auth-actions"><button class="btn btn-soft btn-block" id="qr-restart">Cancelar e gerar outro QR</button></div>
        </div>`;
    } else {
      panel = `
        <div class="auth-card">
          <div class="auth-tabs">
            <button class="auth-tab active" data-tab="qr">${ic('sparkle', 14)} QR Code</button>
            <button class="auth-tab" data-tab="phone">${ic('key', 14)} Telefone</button>
          </div>
          <h2 class="auth-title">Entrar com QR Code</h2>
          <p class="auth-desc">Abra o Telegram no celular e conecte este computador em segundos. É o jeito mais rápido e não exige digitar nada.</p>
          ${authError ? `<div class="alert alert-error">${ic('alert', 16)}<div>${esc(authError)}</div></div>` : ''}
          <div class="qr-box">
            <div class="qr-frame ${a.qrDataUrl ? '' : 'qr-empty'}">
              ${a.qrDataUrl ? `<img id="qr-img" src="${a.qrDataUrl}" alt="QR Code de login do Telegram" />` : `<span>${authError ? ic('alert', 30) : ic('refresh', 28)}</span>`}
            </div>
            <p class="qr-steps">No celular: <b>Telegram → Configurações → Dispositivos → Conectar dispositivo</b> e aponte para o código.</p>
            <div class="qr-status">${a.qrDataUrl ? `<span class="pulse-dot"></span> Aguardando leitura… o código se renova sozinho` : authError ? 'Não foi possível gerar o QR Code — veja o erro acima e tente de novo' : `<span class="pulse-dot"></span> Gerando QR Code…`}</div>
          </div>
          <div class="auth-actions">
            <button class="btn btn-ghost btn-block" id="qr-restart">${ic('refresh', 15)} Gerar novo QR Code</button>
          </div>
          <div class="auth-footnote">O login acontece direto nos servidores oficiais do Telegram. O Merlin Driver não vê nem armazena sua senha da conta.</div>
        </div>`;
    }
  } else {
    // telefone
    if (a.waitingPassword && a.passwordScope === 'phone') {
      panel = `
        <div class="auth-card">
          <div class="auth-tabs">
            <button class="auth-tab" data-tab="qr">${ic('sparkle', 14)} QR Code</button>
            <button class="auth-tab active" data-tab="phone">${ic('key', 14)} Telefone</button>
          </div>
          <h2 class="auth-title">Verificação em duas etapas</h2>
          <p class="auth-desc">Sua conta tem senha 2FA. ${a.passwordHint ? `Dica: <b>${esc(a.passwordHint)}</b>` : 'Digite a senha da nuvem do Telegram.'} Ela é usada só na memória.</p>
          ${authError ? `<div class="alert alert-error">${ic('alert', 16)}<div>${esc(authError)}</div></div>` : ''}
          <div class="pw-step">
            <form id="phone-pw-form">
              <div class="field">
                <label for="phone-pw">Senha da nuvem (2FA)</label>
                <input id="phone-pw" type="password" autocomplete="off" placeholder="Senha do Telegram" ${authBusy ? 'disabled' : ''} />
              </div>
              <button class="btn btn-primary btn-block" type="submit" ${authBusy ? 'disabled' : ''}>${authBusy ? '<span class="spin"></span> Verificando…' : 'Entrar'}</button>
            </form>
          </div>
          <div class="auth-actions"><button class="btn btn-soft btn-block" id="phone-restart">Recomeçar</button></div>
        </div>`;
    } else if (codeSent) {
      panel = `
        <div class="auth-card">
          <div class="auth-tabs">
            <button class="auth-tab" data-tab="qr">${ic('sparkle', 14)} QR Code</button>
            <button class="auth-tab active" data-tab="phone">${ic('key', 14)} Telefone</button>
          </div>
          <h2 class="auth-title">Digite o código</h2>
          <p class="auth-desc">Enviamos um código de login para <b>${esc(S.auth.phone || '')}</b> ${a.codeViaApp ? 'pelo aplicativo do Telegram (também chega por SMS se você não estiver conectado).' : 'por SMS.'}</p>
          ${authError ? `<div class="alert alert-error">${ic('alert', 16)}<div>${esc(authError)}</div></div>` : ''}
          <form id="code-form">
            <div class="field">
              <label for="login-code">Código recebido</label>
              <input id="login-code" type="text" inputmode="numeric" autocomplete="one-time-code" placeholder="12345" maxlength="12" ${authBusy ? 'disabled' : ''} />
            </div>
            <button class="btn btn-primary btn-block" type="submit" ${authBusy ? 'disabled' : ''}>${authBusy ? '<span class="spin"></span> Entrando…' : 'Entrar'}</button>
          </form>
          <div class="auth-actions"><button class="btn btn-soft btn-block" id="phone-restart">Usar outro número</button></div>
        </div>`;
    } else {
      panel = `
        <div class="auth-card">
          <div class="auth-tabs">
            <button class="auth-tab" data-tab="qr">${ic('sparkle', 14)} QR Code</button>
            <button class="auth-tab active" data-tab="phone">${ic('key', 14)} Telefone</button>
          </div>
          <h2 class="auth-title">Entrar com telefone</h2>
          <p class="auth-desc">Digite seu número com DDI. O Telegram envia um código de login oficial pelo app ou SMS — sua senha não é pedida aqui.</p>
          ${authError ? `<div class="alert alert-error">${ic('alert', 16)}<div>${esc(authError)}</div></div>` : ''}
          <form id="phone-form">
            <div class="field">
              <label for="login-phone">Número de telefone</label>
              <input id="login-phone" type="tel" autocomplete="off" placeholder="+55 11 99999-9999" value="${esc(S.auth.phone || '')}" ${authBusy ? 'disabled' : ''} />
              <span class="hint">Formato internacional, ex.: +5511999999999. Se a conta tiver 2FA, a senha será pedida no próximo passo.</span>
            </div>
            <button class="btn btn-primary btn-block" type="submit" ${authBusy ? 'disabled' : ''}>${authBusy ? '<span class="spin"></span> Enviando…' : 'Enviar código no Telegram'}</button>
          </form>
        </div>`;
    }
  }

  const addingExtra = authTargetId !== 'telegram';
  const backBtn = addingExtra ? `<div class="auth-card" style="margin-top:14px"><h2 class="auth-title">Adicionar outra conta do Telegram</h2><p class="auth-desc">Esta conta entra <b>junto</b> com as outras, sem sair de nenhuma. Os arquivos dela ficam na pasta “Arquivos do &lt;telefone&gt;” e nunca vão para outra conta.</p><button class="btn btn-ghost btn-block" data-action="account-back">Voltar sem adicionar</button></div>` : '';
  const ext = (S.providers || []).filter((p) => p.kind === 'google-drive' && p.isMain);
  const extPanel = ext.length ? `<div class="auth-card" style="margin-top:14px">
      <h2 class="auth-title">Ou use outra nuvem</h2>
      <p class="auth-desc">Conecte o Google Drive e use o Merlin Driver sem o Telegram — ou junto com ele, na mesma lista de arquivos.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap">${ext.map((p) => `<button class="btn btn-ghost" data-action="provider-connect" data-provider="${esc(p.id)}" ${p.configured ? '' : 'disabled title="Credenciais do app não configuradas neste instalador"'}>${ic('cloud', 14)} Conectar ${esc(p.label)}</button>`).join('')}</div>
    </div>` : '';
  view.innerHTML = `<div class="login-card">${brand}<div class="login-panel">${panel}${backBtn}${addingExtra ? '' : extPanel}</div></div>`;
  wireLogin();
}

function wireLogin(): void {
  const view = $('#login-view');
  view.querySelectorAll<HTMLElement>('[data-tab]').forEach((el) => {
    el.addEventListener('click', () => {
      const tab = el.dataset.tab as 'qr' | 'phone';
      if (authTab === tab) return;
      authTab = tab;
      authError = '';
      authBusy = false;
      phoneSent = false;
      codeSent = false;
      if (tab === 'qr') {
        void startQr();
      } else {
        invoke('auth:qr:cancel', authTargetId).catch(() => undefined);
        renderLogin(true);
      }
    });
  });
  const pwForm = view.querySelector<HTMLFormElement>('#qr-pw-form');
  if (pwForm) {
    pwForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = view.querySelector<HTMLInputElement>('#qr-pw')!;
      const pwd = input.value;
      if (!pwd) {
        authError = 'Digite a senha.';
        renderLogin(true);
        return;
      }
      input.value = '';
      authError = '';
      authBusy = true;
      renderLogin(true);
      try {
        await invoke('auth:submit-password', pwd, authTargetId);
        await refresh(true);
      } catch (err) {
        authError = cleanErr(err);
      }
      authBusy = false;
      renderLogin(true);
    });
  }
  const phonePwForm = view.querySelector<HTMLFormElement>('#phone-pw-form');
  if (phonePwForm) {
    phonePwForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = view.querySelector<HTMLInputElement>('#phone-pw')!;
      const pwd = input.value;
      if (!pwd) {
        authError = 'Digite a senha.';
        renderLogin(true);
        return;
      }
      input.value = '';
      authError = '';
      authBusy = true;
      renderLogin(true);
      try {
        await invoke('auth:submit-password', pwd, authTargetId);
        await refresh(true);
      } catch (err) {
        authError = cleanErr(err);
      }
      authBusy = false;
      renderLogin(true);
    });
  }
  const phoneForm = view.querySelector<HTMLFormElement>('#phone-form');
  if (phoneForm) {
    phoneForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = view.querySelector<HTMLInputElement>('#login-phone')!;
      const raw = input.value.trim();
      if (!raw) {
        authError = 'Digite o número de telefone.';
        renderLogin(true);
        return;
      }
      authError = '';
      authBusy = true;
      renderLogin(true);
      try {
        await invoke('auth:send-code', raw, authTargetId);
        phoneSent = true;
        codeSent = true;
      } catch (err) {
        authError = cleanErr(err);
      }
      authBusy = false;
      renderLogin(true);
      view.querySelector<HTMLInputElement>('#login-code')?.focus();
    });
  }
  const codeForm = view.querySelector<HTMLFormElement>('#code-form');
  if (codeForm) {
    codeForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = view.querySelector<HTMLInputElement>('#login-code')!;
      const code = input.value.trim();
      if (!code) {
        authError = 'Digite o código.';
        renderLogin(true);
        return;
      }
      authError = '';
      authBusy = true;
      renderLogin(true);
      try {
        await invoke('auth:submit-code', code, authTargetId);
      } catch (err) {
        authError = cleanErr(err);
      }
      authBusy = false;
      renderLogin(true);
    });
  }
  view.querySelectorAll<HTMLButtonElement>('#phone-restart').forEach((btn) => {
    btn.addEventListener('click', () => {
      authError = '';
      codeSent = false;
      phoneSent = false;
      authBusy = false;
      void invoke('auth:phone:reset', authTargetId).catch(() => undefined);
      renderLogin(true);
    });
  });
  view.querySelectorAll<HTMLButtonElement>('#qr-restart').forEach((btn) => {
    btn.addEventListener('click', () => {
      authError = '';
      authBusy = false;
      void invoke('auth:qr:cancel', authTargetId).catch(() => undefined);
      void startQr();
    });
  });
}

async function startQr(): Promise<void> {
  try {
    qrStarted = true;
    await invoke('auth:qr:start', authTargetId);
  } catch (e) {
    authError = cleanErr(e);
    renderLogin(true);
  }
}

// ---------- main view ----------
function stateBadge(f: FileView): string {
  if (f.state === 'downloading' && f.downloading) {
    const pct = f.downloading.total > 0 ? Math.min(100, Math.round((f.downloading.done / f.downloading.total) * 100)) : 0;
    return `<div class="dl-wrap">
      <div class="dl-text"><b>Baixando… ${pct}%</b><span>${fmtBytes(f.downloading.done)} / ${fmtBytes(f.downloading.total)}</span></div>
      <div class="bar"><i style="width:${pct}%"></i></div>
    </div>`;
  }
  if (f.pinned) {
    const label = f.onDisk >= f.size && f.size > 0 ? 'Fixado' : f.onDisk > 0 ? 'Fixado · baixando' : 'Fixado · na fila';
    return `<span class="badge badge-pinned"><span class="bdot"></span>${label}</span>`;
  }
  switch (f.state) {
    case 'local':
      return `<span class="badge badge-local"><span class="bdot"></span>Neste dispositivo</span>`;
    case 'partial':
      return `<span class="badge badge-partial"><span class="bdot"></span>Parcial (${fmtBytes(f.onDisk)})</span>`;
    case 'missing':
      return `<span class="badge badge-missing"><span class="bdot"></span>Ausente</span>`;
    default:
      return `<span class="badge badge-cloud"><span class="bdot"></span>Na nuvem</span>`;
  }
}

function fileRow(f: FileView): string {
  const tint = fileTint(f.name);
  const busy = f.state === 'downloading';
  const canFree = !f.pinned && f.onDisk > 0 && !busy;
  const inTrash = f.topFolder === 'Lixeira';
  const actions = inTrash
    ? [
        `<button class="btn btn-soft btn-sm" data-action="file-restore" data-rel="${esc(f.path)}" title="Restaurar para a pasta da categoria">${ic('restore', 13)} Restaurar</button>`,
        `<button class="btn btn-danger-soft btn-sm" data-action="file-delete" data-rel="${esc(f.path)}" title="Excluir de vez do provedor de origem">${ic('trash', 13)} Excluir de vez</button>`,
      ].join('')
    : [
    `<button class="btn btn-ghost btn-sm" data-action="open" data-rel="${esc(f.path)}" ${busy ? 'disabled' : ''} title="Abrir (baixa sob demanda)">${ic('open', 13)} Abrir</button>`,
    f.pinned
      ? `<button class="btn btn-soft btn-sm" data-action="unpin" data-rel="${esc(f.path)}" title="Deixar de fixar (continua neste dispositivo até liberar espaço)">${ic('pin', 13)} Desafixar</button>`
      : `<button class="btn btn-soft btn-sm" data-action="pin" data-rel="${esc(f.path)}" ${busy ? 'disabled' : ''} title="Manter neste dispositivo e baixar agora">${ic('pin', 13)} Manter</button>`,
    `<button class="btn btn-soft btn-sm" data-action="free-file" data-rel="${esc(f.path)}" ${canFree ? '' : 'disabled'} title="${f.pinned ? 'Desafixe antes de liberar espaço' : f.onDisk === 0 ? 'Nada local para liberar' : 'Apagar a cópia local (a nuvem não muda)'}">${ic('erase', 13)} Liberar</button>`,
    `<button class="btn btn-soft btn-sm" data-action="file-rename" data-rel="${esc(f.path)}" data-name="${esc(f.name.split('/').pop() || f.name)}" title="Renomear (vale no app, no painel web e em outros computadores da conta)">${ic('edit', 13)} Renomear</button>`,
    `<button class="btn btn-danger-soft btn-sm" data-action="file-trash" data-rel="${esc(f.path)}" title="Mover para a lixeira (dá para restaurar)">${ic('trash', 13)} Lixeira</button>`,
  ].join('');
  const slash = f.name.lastIndexOf('/');
  const displayName = slash >= 0
    ? `<span class="file-subpath">${esc(f.name.slice(0, slash + 1))}</span>${esc(f.name.slice(slash + 1))}`
    : esc(f.name);
  return `<div class="file-row ${f.selected ? '' : 'disabled-row'}" data-path="${esc(f.path)}">
    <div class="file-name-cell">
      <span class="f-icon" style="color:${tint.color};background:${tint.bg};border-color:${tint.bg}">${tint.label}</span>
      <div class="file-name-wrap">
        <span class="file-name" title="${esc(f.path)}">${displayName}</span>
      </div>
      <span class="provider-badge" title="Guardado em ${esc(f.providerLabel)}">${esc(f.providerLabel)}</span>
      ${f.pinned ? `<span class="pin-flag" title="Fixado neste dispositivo">${ic('pin', 12)}</span>` : ''}
    </div>
    <div class="size-cell">${fmtBytes(f.size)}</div>
    <div class="state-cell">${stateBadge(f)}</div>
    <div class="actions-cell">${actions}</div>
  </div>`;
}

function folderBlock(folder: FolderView, files: FileView[]): string {
  const open = !collapsed.has(folder.name);
  const actions = folder.localOnly
    ? `<span class="ws-sub" title="Esta pasta foi criada no gerenciador de arquivos. Os arquivos que você colocar aqui são enviados automaticamente para o Merlin Driver.">${ic('cloud', 12)} Envio automático ativo</span>`
    : folder.selected
      ? [
          `<button class="btn btn-soft btn-sm" data-action="pin-folder" data-rel="${esc(folder.name)}" title="Manter esta pasta no dispositivo (fixa e baixa tudo)">${ic('pin', 13)} Manter</button>`,
          `<button class="btn btn-soft btn-sm" data-action="free-folder" data-rel="${esc(folder.name)}" ${folder.localBytes > 0 ? '' : 'disabled'} title="Liberar o espaço local desta pasta (fixados são preservados)">${ic('erase', 13)} Liberar</button>`,
        ].join('')
      : `<span class="ws-sub">Fora do dispositivo</span>`;
  const rows = open
    ? files.length
      ? files.map(fileRow).join('')
      : `<div class="ws-sub" style="padding:8px 12px 10px 44px">Pasta local aguardando arquivos — o que você criar aqui pelo gerenciador de arquivos será enviado e indexado automaticamente.</div>`
    : '';
  const cat = CATEGORY_META[folder.name];
  const folderIcon = cat
    ? `<span class="f-icon f-icon-cat" style="color:${cat.color};background:${cat.bg};border-color:${cat.border}">${ic(cat.icon, 16)}</span>`
    : `<span class="f-icon">${ic('folder', 16)}</span>`;
  const stateCell = folder.localOnly
    ? `<span class="ws-sub" title="Pasta criada no gerenciador de arquivos, ainda sem arquivos enviados">Local</span>`
    : `<label class="toggle" title="Sincronizar esta pasta neste computador">
        <input type="checkbox" data-action="folder-toggle" data-folder="${esc(folder.name)}" ${folder.selected ? 'checked' : ''} />
        <span class="track"></span><span>${folder.selected ? 'Sincronizada' : 'Desmarcada'}</span>
      </label>`;
  const meta = folder.localOnly && folder.files === 0
    ? 'Pasta local · aguardando arquivos'
    : `${folder.files} ${folder.files === 1 ? 'arquivo' : 'arquivos'} · ${fmtBytes(folder.bytes)}${folder.localBytes > 0 ? ` · ${fmtBytes(folder.localBytes)} locais` : ''}`;
  return `<div class="folder-block">
    <div class="folder-row ${folder.selected ? '' : 'off'} ${cat ? 'category' : ''}">
      <div class="folder-name-cell" data-action="collapse" data-folder="${esc(folder.name)}">
        <span class="chev ${open ? 'open' : ''}">${ic('chevron', 14)}</span>
        ${folderIcon}
        <span class="folder-name">${esc(folder.name)}</span>
        <span class="folder-meta">${meta}</span>
      </div>
      <div class="size-cell">${fmtBytes(folder.bytes)}</div>
      <div class="state-cell">${stateCell}</div>
      <div class="actions-cell">${actions}</div>
    </div>
    ${rows}
  </div>`;
}

function renderUploadBanner(u: UploadSnapshot | null): string {
  if (!u) return '';
  const label = u.label || u.rel;
  if (u.phase === 'error') {
    return `<div class="upload-banner ${u.purpose === 'update' ? 'pub' : ''}"><div class="ub-main"><div class="ub-line"><span class="ub-rel">${esc(label)}</span><span class="ub-meta">falhou</span></div><div class="ub-meta" style="color:#ffb3bf">${esc(u.message || 'erro no envio')}</div></div></div>`;
  }
  const doneLabel =
    u.phase === 'done'
      ? 'Concluído'
      : u.phase === 'hash'
        ? u.purpose === 'update'
          ? 'Calculando SHA-256 do instalador'
          : 'Calculando integridade (SHA-256)'
        : u.purpose === 'update'
          ? 'Enviando atualização para o Telegram'
          : 'Enviando para a nuvem';
  const pct = u.total > 0 ? Math.min(100, Math.round((u.done / u.total) * 100)) : 0;
  return `<div class="upload-banner ${u.purpose === 'update' ? 'pub' : ''}">
    <div class="ub-main">
      <div class="ub-line">
        <span class="ub-rel">${ic(u.purpose === 'update' ? 'update' : 'download', 13)} ${esc(label)} <span class="ub-meta" style="font-weight:400">(${u.index + 1} de ${u.count})</span></span>
        <span class="ub-meta">${doneLabel} · ${fmtBytes(u.done)} / ${fmtBytes(u.total)} · ${pct}%</span>
      </div>
      <div class="bar"><i style="width:${pct}%"></i></div>
    </div>
  </div>`;
}

function fmtDate(unix: number): string {
  if (!unix) return '';
  try {
    return new Date(unix * 1000).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return '';
  }
}

function updateBanner(u: UpdateView): string {
  const busy = ['downloading', 'verifying', 'ready', 'deferred', 'waiting-close', 'installing'].includes(u.phase);
  if (!u.available && !busy) return '';
  if (u.phase === 'downloading') {
    const total = u.progressTotal || u.size || 0;
    const pct = total > 0 ? Math.min(100, Math.round((u.progressDone / total) * 100)) : 0;
    return `<div class="update-banner busy">
      <div class="ub-ic">${ic('update', 20)}</div>
      <div class="ub-main">
        <div class="ub-line"><span class="ub-title">Baixando a atualização v${esc(u.latest || '')}…</span><span class="ub-meta">${fmtBytes(u.progressDone)} / ${fmtBytes(total)} · ${pct}%</span></div>
        <div class="bar"><i style="width:${pct}%"></i></div>
        <div class="ub-sub">O instalador vem do seu canal no Telegram e é conferido pelo SHA-256 antes de instalar.</div>
      </div>
    </div>`;
  }
  if (u.phase === 'verifying' || u.phase === 'installing' || u.phase === 'ready' || u.phase === 'deferred' || u.phase === 'waiting-close') {
    const label = u.phase === 'verifying' ? 'Conferindo integridade (SHA-256)…'
      : u.phase === 'waiting-close' ? `O Merlin Driver vai fechar para instalar a v${esc(u.latest || '')}…`
      : u.phase === 'deferred' ? `Atualização v${esc(u.latest || '')} baixada — instalação adiada`
      : u.phase === 'ready' ? `Atualização v${esc(u.latest || '')} pronta`
      : `Instalando a atualização v${esc(u.latest || '')}…`;
    const sub = u.phase === 'verifying' ? 'Validando o instalador baixado antes de executar.'
      : u.phase === 'deferred' ? esc(u.autoStatus)
      : 'O Merlin Driver fecha, instala a nova versão removendo a antiga e reabre sozinho. Seu login salvo, configurações e arquivos são mantidos.';
    return `<div class="update-banner busy">
      <div class="ub-ic"><span class="spin"></span></div>
      <div class="ub-main">
        <div class="ub-line"><span class="ub-title">${label}</span></div>
        <div class="ub-sub">${sub}</div>
      </div>
    </div>`;
  }
  if (u.error && u.available && u.phase === 'error') {
    return `<div class="update-banner error">
      <div class="ub-ic">${ic('alert', 20)}</div>
      <div class="ub-main">
        <div class="ub-line"><span class="ub-title">Não foi possível atualizar para v${esc(u.latest || '')}</span><span class="ub-meta">você tem a v${esc(u.current)}</span></div>
        <div class="ub-sub">${esc(u.error)}</div>
      </div>
      <div class="ub-actions">
        <button class="btn btn-primary btn-sm" data-action="update-install">${ic('refresh', 13)} Tentar de novo</button>
        <button class="btn btn-ghost btn-sm" data-action="update-panel">Detalhes</button>
      </div>
    </div>`;
  }
  if (u.available) {
    const kindLabel = installerKindLabel(u.kind);
    const meta = [kindLabel, fmtBytes(u.size), u.publishedAt ? `publicada em ${fmtDate(u.publishedAt)}` : ''].filter(Boolean).join(' · ');
    const sub = u.notes ? `${esc(u.notes)} ` : u.autoUpdate ? 'Ela será baixada e instalada em silêncio, removendo a versão antiga e mantendo seu login. ' : 'Baixe pelo próprio Telegram, com verificação de integridade e instalação automática. ';
    return `<div class="update-banner">
      <div class="ub-ic">${ic('rocket', 20)}</div>
      <div class="ub-main">
        <div class="ub-line"><span class="ub-title">Nova versão v${esc(u.latest || '')} disponível</span><span class="ub-meta">você tem a v${esc(u.current)}</span></div>
        <div class="ub-sub">${sub}<span class="ub-meta">${esc(meta)}</span></div>
      </div>
      <div class="ub-actions">
        <button class="btn btn-primary btn-sm" data-action="update-install">${ic('update', 13)} Instalar atualização</button>
        <button class="btn btn-ghost btn-sm" data-action="update-panel">Detalhes</button>
      </div>
    </div>`;
  }
  return '';
}

function providersCard(st: UiState): string {
  const cats = ['Fotos', 'Vídeos', 'Músicas', 'Documentos', 'Aplicativos', 'Compactados', 'Outros'];
  const providers = Array.isArray(st.providers) ? st.providers : [];
  const connected = providers.filter((p) => p.connected);
  const cards = providers.map((p) => {
    const quota = p.usedBytes !== null
      ? `${fmtBytes(p.usedBytes)}${p.totalBytes ? ` de ${fmtBytes(p.totalBytes)}` : ''} usados`
      : p.id === 'telegram' ? 'Espaço do canal privado' : 'Espaço aparece após sincronizar';
    const status = p.connected
      ? `Conectado${p.accountLabel ? ` · ${esc(p.accountLabel)}` : ''}`
      : p.configured ? 'Não conectado' : 'Credenciais do app não configuradas neste instalador';
    const actions = p.connected
      ? `<button class="btn btn-danger-soft btn-sm" data-action="account-disconnect" data-provider="${esc(p.id)}">Desconectar esta conta</button>`
      : p.kind === 'telegram'
        ? `<button class="btn btn-primary btn-sm" data-action="account-login" data-provider="${esc(p.id)}">Entrar nesta conta</button>`
        : `<button class="btn btn-primary btn-sm" data-action="provider-connect" data-provider="${esc(p.id)}" ${p.configured ? '' : 'disabled'}>Conectar</button>`;
    return `<div class="provider-card ${p.connected ? 'on' : ''}">
      <div class="provider-head"><span class="provider-name">${ic('cloud', 15)} ${esc(p.label)}${p.isMain ? '' : ' (outra conta)'}</span>${p.isDefault ? '<span class="provider-badge">Padrão</span>' : ''}</div>
      <div class="ws-sub">${status}</div>
      ${p.folder ? `<div class="ws-sub">Pasta desta conta: <b>${esc(p.folder)}</b> — arquivo colocado nela vai só para esta conta.</div>` : ''}
      <div class="ws-sub">${quota}</div>
      ${p.error ? `<div class="ws-sub" style="color:#ffb3bf">${esc(p.error)}</div>` : ''}
      <div class="provider-actions">${actions}
      ${p.connected && !p.isDefault ? `<button class="btn btn-ghost btn-sm" data-action="provider-default" data-provider="${esc(p.id)}">Tornar padrão</button>` : ''}</div>
    </div>`;
  }).join('');
  const catRows = cats.map((cat) => {
    const cur = (st.categoryProviders || {})[cat] || '';
    const opts = [`<option value="" ${!cur ? 'selected' : ''}>Padrão (${esc(providers.find((p) => p.id === st.defaultProvider)?.label || 'Telegram')})</option>`]
      .concat(connected.map((p) => `<option value="${esc(p.id)}" ${cur === p.id ? 'selected' : ''}>${esc(p.label)}</option>`)).join('');
    return `<label class="provider-cat"><span>${esc(cat)}</span><select data-action="provider-category" data-category="${esc(cat)}">${opts}</select></label>`;
  }).join('');
  return `<section class="card workspace" style="margin-top:14px">
    <div class="workspace-head"><div class="ws-title-wrap"><div>
      <h2 class="ws-title">${ic('cloud', 15)} Contas conectadas</h2>
      <div class="ws-sub">Várias contas do Telegram e do Google Drive ficam ativas <b>ao mesmo tempo</b>, cada uma com sua pasta (“Arquivos do &lt;telefone&gt;” / “Email &lt;endereço&gt;”). Arquivo dentro da pasta de uma conta vai só para ela, nunca para outra. Fora das pastas de conta, vale o padrão/categoria. Desconectar apaga só a sessão/token e os registros locais <b>daquela</b> conta — os arquivos remotos e as outras contas ficam.</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
        <button class="btn btn-primary btn-sm" data-action="account-add-telegram">${ic('plus', 14)} Adicionar outra conta do Telegram</button>
        <button class="btn btn-ghost btn-sm" data-action="account-add-drive">${ic('plus', 14)} Adicionar outra conta do Google Drive</button>
      </div>
    </div></div></div>
    <div class="provider-grid">${cards}</div>
    <div class="provider-cats"><div class="ws-sub" style="margin-bottom:8px"><b>Destino por categoria</b></div><div class="provider-cat-grid">${catRows}</div></div>
  </section>`;
}

function freyaCard(st: UiState): string {
  const f = st.freya || { ligada: false, avisoAceito: false, aviso: '' };
  const body = !f.ligada
    ? `<div class="ws-sub">${esc(f.aviso)}</div>
       <div style="margin-top:10px"><button class="btn btn-primary btn-sm" data-action="freya-on">Aceitar o aviso e ligar a Freya</button></div>`
    : `<div class="ws-sub">Ligada. Ela só age quando você clica, só com nomes de arquivos (telefone e e-mail são removidos antes), e nunca move nem apaga nada sozinha.</div>
       <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
         <input id="freya-pedido" type="text" placeholder="Ex.: o PDF do contrato do mês passado" style="flex:1;min-width:220px;padding:9px 11px;border-radius:10px;border:1px solid var(--line-strong);background:rgba(10,18,38,.6);color:inherit" />
         <button class="btn btn-primary btn-sm" data-action="freya-busca" ${freyaBusy ? 'disabled' : ''}>Buscar com a Freya</button>
         <button class="btn btn-ghost btn-sm" data-action="freya-organizacao" ${freyaBusy ? 'disabled' : ''}>Sugerir organização</button>
         <button class="btn btn-danger-soft btn-sm" data-action="freya-off">Desligar a Freya</button>
       </div>
       ${freyaResult ? `<div class="ws-sub" style="white-space:pre-wrap;margin-top:10px">${esc(freyaResult)}</div>` : ''}`;
  return `<section class="card workspace" style="margin-top:14px">
    <div class="workspace-head"><div class="ws-title-wrap"><div>
      <h2 class="ws-title">${ic('sparkle', 15)} Freya (ajuda na nuvem)</h2>
      ${body}
    </div></div></div>
  </section>`;
}

function renderMain(st: UiState, force = false): void {
  hideBoot();
  const loginView = $('#login-view');
  const mainView = $('#main-view');
  if (loginView.classList.contains('hidden') === false) {
    loginView.classList.add('hidden');
    lastLoginKey = '';
  }
  mainView.classList.remove('hidden');
  const upload = st.upload || lastUpload;
  const j = JSON.stringify({ ...st, upload });
  if (!force && j === lastMainJson) return;
  lastMainJson = j;

  // topbar
  const name = st.user ? `${st.user.firstName} ${st.user.lastName}`.trim() || st.user.username || 'Conta Telegram' : 'Conta Telegram';
  const initial = (st.user?.firstName || st.user?.username || 'M').slice(0, 1).toUpperCase();
  $('#topbar-right').innerHTML = `
    <button class="btn btn-ghost btn-sm update-btn ${st.update.available ? 'has-update' : ''}" data-action="update-panel" title="Atualizações do Merlin Driver">
      ${ic('update', 14)} Atualizações${st.update.available ? '<span class="upd-dot"></span>' : ''}
    </button>
    <div class="user-chip" title="${esc(name)}"><span class="avatar">${esc(initial)}</span><span class="uname">${esc(name)}</span></div>
    <button class="btn btn-ghost btn-sm" data-action="logout">${ic('logout', 14)} Sair</button>`;

  const content = $('#main-content');
  const prevScroll = content.scrollTop;
  const pct = st.stats.selectedBytes > 0 ? Math.min(100, Math.round((st.stats.localBytes / st.stats.selectedBytes) * 100)) : 0;

  // cartao pasta
  let folderCard: string;
  if (!st.rootPath) {
    folderCard = `<div class="stat-card card folder-card empty-root">
      <div class="stat-label">${ic('folder', 13)} Pasta local</div>
      <div class="stat-value small">Escolha onde o Merlin Driver vai guardar os arquivos</div>
      <div class="stat-sub">Sugestão: ${esc(st.defaultRootSuggestion)}${isLinux() ? ' — ou outra pasta na sua área de usuário.' : ' — ou outro disco NTFS (F:, G:…).'}</div>
      <button class="btn btn-primary btn-sm" data-action="root-choose">${ic('folderPlus', 14)} Escolher pasta</button>
    </div>`;
  } else {
    const drv = st.drive;
    const linux = isLinux();
    const driveSub = linux
      ? 'Pasta sincronizada no Linux — sem placeholder nativo nesta etapa: arquivo não baixado só aparece aqui no app e no painel web.'
      : drv?.mounted
        ? `Unidade virtual <b>${esc(drv.letter)}:</b> “${esc(drv.label)}” no Windows Explorer${drv.persistent ? '' : ' (temporária)'}`
        : drv?.error
          ? `Unidade virtual: ${esc(drv.error)}`
          : 'Montando unidade virtual na primeira letra livre do Windows…';
    folderCard = `<div class="stat-card card folder-card">
      <div class="stat-label">${ic('folder', 13)} ${linux ? 'Pasta sincronizada' : 'Pasta local e unidade virtual'}</div>
      <div class="stat-value" title="${esc(st.rootPath)}">${esc(st.rootPath)}</div>
      <div class="stat-sub">${linux
        ? (st.helperReady ? 'Pasta sincronizada ativa · download sob demanda pelo app/painel' : st.helperError ? 'Pasta sincronizada com erro' : 'Preparando pasta sincronizada…')
        : (st.helperReady ? 'Provedor CfAPI conectado · placeholders ativos' : st.helperError ? 'Provedor CfAPI com erro' : 'Iniciando provedor CfAPI…')}</div>
      <div class="stat-sub" style="margin-top:4px">${ic('drive', 12)} ${driveSub}</div>
      <div class="stat-sub" style="margin-top:4px">${ic('info', 12)} ${linux
        ? 'Arquivos colocados aqui são enviados à nuvem do provedor escolhido e a cópia local é mantida, organizada na pasta da categoria. Use <b>Liberar espaço</b> para apagar a cópia local sem tocar na nuvem.'
        : 'Arquivos colocados aqui são enviados à nuvem do provedor escolhido e a cópia dentro do Merlin Driver é apagada após o envio — seu original fora daqui não é afetado. <b>Copiar e colar</b> é o recomendado para manter o original; recortar e colar também funciona.'}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:2px">
        <button class="btn btn-primary btn-sm" data-action="open-drive" ${drv?.mounted ? '' : 'disabled'}>${ic('drive', 14)} ${linux ? 'Abrir pasta' : `Abrir ${drv?.mounted ? `${esc(drv.letter)}:` : 'unidade'}`}</button>
        <button class="btn btn-ghost btn-sm" data-action="root-choose">${ic('folderPlus', 14)} Alterar pasta</button>
      </div>
    </div>`;
  }

  // cartao saude
  let healthClass = 'ok';
  let healthText = 'Tudo sincronizado';
  let healthSub = st.channel ? `Canal “${st.channel.title}”` : 'Preparando canal de armazenamento…';
  if (st.syncError) {
    healthClass = 'bad';
    healthText = 'Erro na sincronização';
    healthSub = st.syncError;
  } else if (st.syncingManual) {
    healthClass = 'busy';
    healthText = 'Sincronizando metadados…';
    healthSub = 'Lendo apenas as legendas do canal';
  } else if (st.helperError) {
    healthClass = 'bad';
    healthText = isLinux() ? 'Pasta sincronizada inacessível' : 'Provedor CfAPI inativo';
    healthSub = st.helperError;
  } else if (st.rootPath && !st.helperReady) {
    healthClass = 'busy';
    healthText = isLinux() ? 'Preparando pasta…' : 'Iniciando provedor…';
    healthSub = isLinux() ? 'Criando as pastas de categoria' : 'Conectando o filtro de nuvem do Windows';
  } else if (!st.rootPath) {
    healthClass = 'warn';
    healthText = 'Escolha uma pasta';
    healthSub = isLinux() ? 'A sincronização começa depois disso' : 'Os placeholders aparecem depois disso';
  } else if (st.stats.downloading > 0) {
    healthClass = 'busy';
    healthText = `Baixando ${st.stats.downloading} ${st.stats.downloading === 1 ? 'arquivo' : 'arquivos'}…`;
    healthSub = 'Sob demanda, direto do provedor de origem';
  }

  const hero = `<div class="hero-grid">
    ${folderCard}
    <div class="stat-card card">
      <div class="stat-label">${ic('file', 13)} Arquivos</div>
      <div class="stat-value">${st.stats.files}</div>
      <div class="stat-sub">${fmtBytes(st.stats.totalBytes)} no canal · ${st.folders.length} ${st.folders.length === 1 ? 'pasta' : 'pastas'}</div>
    </div>
    <div class="stat-card card">
      <div class="stat-label">${ic('drive', 13)} Conteúdo local</div>
      <div class="stat-value">${fmtBytes(st.stats.localBytes)}</div>
      <div class="bar ${pct > 60 ? 'amber' : ''}"><i style="width:${pct}%"></i></div>
      <div class="stat-sub">${st.stats.selectedBytes > 0 ? `${pct}% de ${fmtBytes(st.stats.selectedBytes)} selecionados · ${st.stats.pinned} fixados` : 'Nada baixado ainda — só metadados'}</div>
    </div>
    <div class="stat-card card">
      <div class="stat-label">${ic('cloud', 13)} Estado</div>
      <div class="health ${healthClass}"><span class="dot"></span>${esc(healthText)}</div>
      <div class="stat-sub" title="${esc(healthSub)}">${esc(healthSub)}</div>
    </div>
  </div>`;

  // lista
  const rootFiles = st.files.filter((f) => !f.topFolder);
  const folderByName = new Map(st.folders.map((f) => [f.name, f]));
  let listHtml = '';
  if (!st.files.length && !st.folders.length) {
    listHtml = `<div class="empty-state">
      <div class="empty-art">${ic('cloud', 34)}</div>
      <h3 class="empty-title">Nenhum arquivo no Merlin Driver ainda</h3>
      <p class="empty-text">Importe arquivos ou uma pasta inteira. O Merlin Driver separa tudo automaticamente em <b>Fotos</b>, <b>Vídeos</b>, <b>Músicas</b>, <b>Documentos</b>, <b>Aplicativos</b>, <b>Compactados</b> e <b>Outros</b> — os arquivos vão para o provedor escolhido (Telegram ou Google Drive) e aparecem aqui como placeholders; o conteúdo só é baixado quando você abrir.</p>
      <div class="empty-actions">
        <button class="btn btn-primary" data-action="import-files" ${importingBusy || !st.helperReady ? 'disabled' : ''}>${ic('plus', 15)} Importar arquivos</button>
        <button class="btn btn-ghost" data-action="import-folder" ${importingBusy || !st.helperReady ? 'disabled' : ''}>${ic('folderPlus', 15)} Importar pasta</button>
      </div>
    </div>`;
  } else {
    const head = `<div class="file-head"><div>Nome</div><div>Tamanho</div><div>Estado</div><div style="text-align:right">Ações</div></div>`;
    let blocks = '';
    if (rootFiles.length) blocks += `<div class="folder-block" style="padding-top:2px">${rootFiles.map(fileRow).join('')}</div>`;
    for (const fv of st.folders) {
      const files = st.files.filter((f) => f.topFolder === fv.name);
      blocks += folderBlock(fv, files);
    }
    // arquivos de pastas que porventura nao estejam em st.folders (nao deve ocorrer)
    const known = new Set(st.folders.map((f) => f.name));
    const orphans = st.files.filter((f) => f.topFolder && !known.has(f.topFolder));
    if (orphans.length) blocks += `<div class="folder-block">${orphans.map(fileRow).join('')}</div>`;
    listHtml = head + `<div class="file-list">${blocks}</div>`;
  }

  const uploadBanner = renderUploadBanner(upload);

  const web = st.web;
  const webCard = `<section class="card workspace" style="margin-top:14px">
      <div class="workspace-head">
        <div class="ws-title-wrap"><div>
          <h2 class="ws-title">${ic('globe', 15)} Painel web local</h2>
          <div class="ws-sub">Veja, busque, baixe, assista e ouça seus arquivos pelo navegador — e renomeie ou mova para a lixeira. Por padrão só neste computador (127.0.0.1), protegido por token. <b>Atenção: o painel enxerga os arquivos de TODAS as contas conectadas</b> — quem tiver o token vê tudo.</div>
        </div></div>
        <div class="ws-actions">
          ${web.running ? `<button class="btn btn-primary" data-action="web-open">${ic('open', 14)} Abrir painel</button>` : ''}
          <button class="btn ${web.enabled ? 'btn-danger-soft' : 'btn-primary'}" data-action="web-toggle">${web.enabled ? 'Desligar painel' : 'Ligar painel'}</button>
        </div>
      </div>
      <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:end;padding:0 18px 16px">
        <label style="display:flex;flex-direction:column;gap:6px;font-size:12.5px;color:var(--muted)">Porta
          <input id="web-port" type="number" min="1024" max="65535" value="${web.port}" style="width:110px;padding:9px 11px;border-radius:10px;border:1px solid var(--line-strong);background:rgba(10,18,38,.6);color:inherit" />
        </label>
        <label class="toggle" title="Permite abrir o painel de outros aparelhos da sua rede local (o token continua obrigatório)">
          <input type="checkbox" id="web-lan" ${web.lan ? 'checked' : ''} />
          <span class="track"></span><span>Acesso pela rede local</span>
        </label>
        <button class="btn btn-ghost btn-sm" data-action="web-apply">Aplicar porta/rede</button>
        ${web.running ? `<span class="ws-sub">Endereço: <b>${esc(web.url)}</b>${web.lan ? ' (rede local liberada — use o IP deste PC na mesma porta)' : ''}<br>Token: <code>${esc(web.token)}</code> <button class="btn btn-soft btn-sm" data-action="web-token">Gerar novo token</button></span>` : web.error ? `<span class="ws-sub" style="color:#ffb3bf">${esc(web.error)}</span>` : '<span class="ws-sub">Desligado. Ligue para acessar pelo navegador.</span>'}
      </div>
    </section>`;

  content.innerHTML = `<div class="container">
    ${updateBanner(st.update)}
    ${hero}
    ${providersCard(st)}
    ${freyaCard(st)}
    ${webCard}
    <section class="card workspace">
      <div class="workspace-head">
        <div class="ws-title-wrap">
          <div>
            <h2 class="ws-title">Arquivos no Merlin Driver</h2>
            <div class="ws-sub">${st.stats.files ? `${st.stats.files} ${st.stats.files === 1 ? 'arquivo' : 'arquivos'} · ${fmtBytes(st.stats.totalBytes)} · ${fmtBytes(st.stats.localBytes)} locais · separados por tipo` : isLinux() ? 'Pasta sincronizada — o conteúdo baixa sob demanda ao abrir ou fixar' : 'Placeholders nativos do Windows — ocupam ~1 KB cada, sem conteúdo'}</div>
          </div>
        </div>
        <div class="ws-actions">
          <button class="btn btn-ghost" data-action="sync" ${st.syncingManual || !st.rootPath ? 'disabled' : ''} title="Sincronizar agora (a verificação automática a cada 15s continua em segundo plano)">${st.syncingManual ? '<span class="spin"></span> Sincronizando…' : `${ic('refresh', 15)} Sincronizar`}</button>
          <button class="btn btn-ghost" data-action="import-folder" ${importingBusy || st.uploading || !st.helperReady ? 'disabled' : ''}>${ic('folderPlus', 15)} Importar pasta</button>
          <button class="btn btn-primary" data-action="import-files" ${importingBusy || st.uploading || !st.helperReady ? 'disabled' : ''}>${ic('plus', 15)} Importar arquivos</button>
          <button class="btn btn-ghost" data-action="free-all" ${!st.helperReady || st.stats.localBytes === 0 ? 'disabled' : ''} title="Apagar todas as cópias locais não fixadas (a nuvem não muda)">${ic('erase', 15)} Liberar espaço</button>
        </div>
      </div>
      ${uploadBanner}
      ${listHtml}
    </section>
  </div>`;

  // statusbar
  const okDot = st.helperReady ? '' : 'off';
  const chLabel = st.channel ? `#${esc(st.channel.title)}` : 'canal pendente';
  $('#statusbar').innerHTML = `
    <div class="sb-group">
      <span class="sb-item" title="${esc(st.helperError || (isLinux() ? 'Pasta sincronizada ativa' : 'Provedor CfAPI conectado'))}"><span class="sb-dot ${okDot}"></span>${isLinux() ? (st.helperReady ? 'Pasta sincronizada ativa' : st.helperError ? 'Pasta sincronizada com erro' : 'Pasta sincronizada preparando') : (st.helperReady ? 'Provedor CfAPI ativo' : st.helperError ? 'Provedor CfAPI inativo' : 'Provedor CfAPI iniciando')}</span>
      <span class="sb-item">${ic('cloud', 12)} ${chLabel}</span>
      ${st.drive?.mounted ? `<button class="btn btn-soft btn-sm" data-action="open-drive" style="height:24px;padding:0 8px;font-size:11.5px" title="${isLinux() ? 'Abrir a pasta sincronizada do Merlin Driver' : 'Abrir a unidade virtual do Merlin Driver no Explorer'}">${ic('drive', 11)} ${isLinux() ? 'Pasta' : `${esc(st.drive.letter)}:`}</button>` : ''}
      <span class="sb-item">${st.syncingManual ? 'Sincronizando metadados…' : st.syncing ? 'Verificação automática…' : st.stats.downloading ? `Baixando ${st.stats.downloading}…` : 'Sem downloads em andamento'}</span>
    </div>
    <div class="sb-group">
      <button class="btn btn-soft btn-sm" data-action="rebuild" style="height:24px;padding:0 8px;font-size:11.5px" title="Relê as legendas do canal e reconstrói o índice local (não baixa conteúdo)">${ic('refresh', 11)} Reconstruir índice</button>
      <span class="sb-item" title="Conceito de painel web inspirado no NebulaFTP de samucamg (licença MIT); código original do Merlin Driver">Painel web inspirado no NebulaFTP (samucamg, MIT)</span>
      <span class="sb-item">v${esc(st.version)} · índice em ${isLinux() ? '~/.config/Merlin Driver' : '%APPDATA%\\Merlin Driver'}</span>
    </div>`;
  content.scrollTop = prevScroll;
}

// ---------- acoes ----------
async function act(action: string, el: HTMLElement): Promise<void> {
  const rel = el.dataset.rel || '';
  switch (action) {
    case 'account-add-telegram': {
      const res = await invoke('account:add-telegram');
      if (res?.ok && res.id) {
        authTargetId = res.id;
        addingAccount = true;
        qrStarted = false; authError = ''; authTab = 'qr';
        lastLoginKey = '';
        await refresh(true);
      } else toast('error', res?.message || 'Não foi possível adicionar a conta.');
      return;
    }
    case 'account-login': {
      authTargetId = el.dataset.provider || 'telegram';
      addingAccount = authTargetId !== 'telegram' || !(S?.loggedIn);
      qrStarted = false; authError = ''; authTab = 'qr'; lastLoginKey = '';
      await refresh(true);
      return;
    }
    case 'account-back': {
      invoke('auth:qr:cancel', authTargetId).catch(() => undefined);
      addingAccount = false;
      authTargetId = 'telegram';
      qrStarted = false;
      await refresh(true);
      return;
    }
    case 'account-add-drive': {
      toast('info', 'Abrindo o navegador para autorizar a outra conta do Google Drive…');
      const res = await invoke('account:add-drive');
      toast(res?.ok ? 'ok' : 'error', res?.ok ? 'Outra conta do Google Drive conectada.' : res?.message || 'Não foi possível conectar.');
      await refresh(true);
      return;
    }
    case 'account-disconnect': {
      const id = el.dataset.provider || '';
      const prov = S?.providers.find((p) => p.id === id);
      const ok = await showModal({ title: 'Desconectar esta conta', text: `Só a conta ${prov?.label || ''} ${prov?.accountLabel || ''} será desconectada: sessão/token e registros locais dela são apagados deste computador. Os arquivos remotos ficam, e as outras contas não são tocadas.`, confirmLabel: 'Desconectar só esta conta', danger: true });
      if (!ok) return;
      const res = await invoke('account:disconnect', id);
      toast(res?.ok ? 'ok' : 'error', res?.ok ? 'Conta desconectada.' : res?.message || 'Falha ao desconectar.');
      await refresh(true);
      return;
    }
    case 'freya-on': {
      const res = await invoke('freya:set', true);
      toast(res?.ok ? 'ok' : 'error', res?.ok ? 'Freya ligada.' : res?.message || 'Falha.');
      await refresh(true);
      return;
    }
    case 'freya-off': {
      await invoke('freya:set', false);
      freyaResult = '';
      toast('info', 'Freya desligada. O Merlin Driver continua igual sem ela.');
      await refresh(true);
      return;
    }
    case 'freya-busca': {
      const pedido = document.querySelector<HTMLInputElement>('#freya-pedido')?.value || '';
      if (!pedido.trim()) { toast('error', 'Escreva o que você está procurando.'); return; }
      freyaBusy = true; lastMainJson = ''; await refresh(true);
      const res = await invoke('freya:busca', pedido);
      freyaBusy = false;
      freyaResult = res?.ok ? res.resposta : (res?.message || 'A Freya não respondeu agora.');
      lastMainJson = ''; await refresh(true);
      return;
    }
    case 'freya-organizacao': {
      freyaBusy = true; lastMainJson = ''; await refresh(true);
      const res = await invoke('freya:organizacao');
      freyaBusy = false;
      freyaResult = res?.ok ? res.resposta : (res?.message || 'A Freya não respondeu agora.');
      lastMainJson = ''; await refresh(true);
      return;
    }
    case 'provider-connect': {
      const id = el.dataset.provider || '';
      toast('info', 'Abrindo o navegador para autorizar o provedor…');
      const res = await invoke('provider:connect', id);
      if (res?.ok) toast('ok', 'Provedor conectado e sincronizado.');
      else toast('error', res?.message || 'Não foi possível conectar o provedor.');
      await refresh(true);
      return;
    }
    case 'provider-disconnect': {
      const id = el.dataset.provider || '';
      const ok = await showModal({ title: 'Desconectar provedor', text: 'O token guardado neste computador será apagado. Os arquivos continuam no provedor e voltam a aparecer ao reconectar.', confirmLabel: 'Desconectar' });
      if (!ok) return;
      const res = await invoke('provider:disconnect', id);
      toast(res?.ok ? 'ok' : 'error', res?.ok ? 'Provedor desconectado.' : res?.message || 'Falha ao desconectar.');
      await refresh(true);
      return;
    }
    case 'provider-default': {
      const res = await invoke('provider:set-default', el.dataset.provider || '');
      toast(res?.ok ? 'ok' : 'error', res?.ok ? 'Provedor padrão atualizado.' : res?.message || 'Falha.');
      await refresh(true);
      return;
    }
    case 'root-choose': {
      if (S?.rootPath) {
        const ok = await showModal({
          title: 'Alterar pasta do Merlin Driver',
          text: isLinux() ? 'A pasta antiga continua como está (nada é apagado do Telegram nem do disco). O catálogo será remontado na nova pasta e os arquivos fixados serão baixados de novo.' : 'Os placeholders da pasta antiga serão removidos e a pasta será desregistrada do filtro de nuvem do Windows. Arquivos já baixados viram arquivos normais e continuam lá; nada é apagado do Telegram. O catálogo será remontado na nova pasta.',
          confirmLabel: 'Escolher nova pasta',
        });
        if (!ok) return;
      }
      try {
        const res = await invoke('root:choose');
        if (res?.ok) {
          toast('ok', `Pasta do Merlin Driver: ${res.rootPath}`);
        } else if (res?.message && res.message !== 'cancelado') {
          toast('error', res.message);
        }
      } catch (e) {
        toast('error', cleanErr(e));
      }
      await refresh();
      break;
    }
    case 'open-drive': {
      try {
        const res = await invoke('drive:open');
        if (!res?.ok) toast('error', res?.message || 'Não foi possível abrir a unidade virtual.');
      } catch (e) {
        toast('error', cleanErr(e));
      }
      break;
    }
    case 'sync': {
      try {
        await invoke('sync:now');
        if (S?.syncError) toast('error', S.syncError);
      } catch (e) {
        toast('error', cleanErr(e));
      }
      await refresh();
      break;
    }
    case 'rebuild': {
      const ok = await showModal({
        title: 'Reconstruir índice local',
        text: 'O app relê todas as legendas do canal do Telegram e remonta o catálogo de arquivos. Nenhum conteúdo é baixado. Útil se o índice local sumir ou ficar inconsistente.',
        confirmLabel: 'Reconstruir',
      });
      if (!ok) return;
      try {
        const res = await invoke('index:rebuild');
        if (res?.ok) toast('ok', 'Índice reconstruído a partir do canal.');
        else toast('error', res?.message || 'Falha ao reconstruir o índice.');
      } catch (e) {
        toast('error', cleanErr(e));
      }
      await refresh();
      break;
    }
    case 'import-files':
    case 'import-folder': {
      if (importingBusy) return;
      importingBusy = true;
      renderMain(S!, true);
      try {
        const res = await invoke(action === 'import-files' ? 'import:files' : 'import:folder');
        if (res?.ok) {
          toast('ok', `${res.imported} ${res.imported === 1 ? 'arquivo importado' : 'arquivos importados'} para o Telegram.`);
          if (res.failed) toast('error', `${res.failed} falhou(ram): ${res.errors?.[0] || ''}`);
        } else if (res?.message && res.message !== 'cancelado') {
          toast('error', res.message);
        }
      } catch (e) {
        toast('error', cleanErr(e));
      }
      importingBusy = false;
      lastUpload = null;
      await refresh(true);
      break;
    }
    case 'open': {
      try {
        const res = await invoke('file:open', rel);
        if (!res?.ok) toast('error', res?.message || 'Não foi possível abrir o arquivo.');
      } catch (e) {
        toast('error', cleanErr(e));
      }
      await refresh();
      break;
    }
    case 'pin':
    case 'unpin': {
      try {
        const res = await invoke('file:pin', rel, action === 'pin');
        if (!res?.ok) toast('error', res?.message || 'Não foi possível alterar o fixamento.');
      } catch (e) {
        toast('error', cleanErr(e));
      }
      await refresh();
      break;
    }
    case 'pin-folder': {
      try {
        const files = S?.files.filter((f) => f.topFolder === rel || f.path === rel || f.path.startsWith(rel + '/')) || [];
        const notSelected = S?.folders.find((f) => f.name === rel && !f.selected);
        if (notSelected) {
          toast('info', 'Marque a pasta como sincronizada antes de mantê-la no dispositivo.');
          return;
        }
        const res = await invoke('file:pin', rel, true);
        if (res?.ok) toast('ok', `${res.count} ${res.count === 1 ? 'arquivo marcado' : 'arquivos marcados'} como fixados — download iniciado.`);
        else toast('error', res?.message || 'Não foi possível fixar a pasta.');
        void files;
      } catch (e) {
        toast('error', cleanErr(e));
      }
      await refresh();
      break;
    }
    case 'free-file': {
      try {
        const res = await invoke('free:space', { kind: 'file', rel });
        if (res?.ok) {
          if (res.freed > 0) toast('ok', 'Cópia local removida. O arquivo continua no Telegram.');
          else if (res.skippedPinned > 0) toast('info', 'Arquivo fixado: desafixe antes de liberar espaço.');
          else toast('info', 'Nada local para liberar neste arquivo.');
        } else toast('error', res?.message || 'Não foi possível liberar espaço.');
      } catch (e) {
        toast('error', cleanErr(e));
      }
      await refresh();
      break;
    }
    case 'free-folder': {
      try {
        const res = await invoke('free:space', { kind: 'folder', rel });
        if (res?.ok) {
          const extra = res.skippedPinned ? ` ${res.skippedPinned} fixado(s) preservado(s).` : '';
          toast(res.freed > 0 ? 'ok' : 'info', res.freed > 0 ? ` Espaço liberado em ${res.freed} arquivo(s).${extra}` : `Nada para liberar.${extra}`);
        } else toast('error', res?.message || 'Não foi possível liberar espaço.');
      } catch (e) {
        toast('error', cleanErr(e));
      }
      await refresh();
      break;
    }
    case 'free-all': {
      const ok = await showModal({
        title: 'Liberar espaço local',
        text: 'As cópias locais dos arquivos não fixados serão apagadas do disco. Os arquivos continuam no Telegram e podem ser abertos de novo sob demanda. Arquivos fixados (“Manter neste dispositivo”) são preservados.',
        confirmLabel: 'Liberar espaço',
      });
      if (!ok) return;
      try {
        const res = await invoke('free:space', { kind: 'all' });
        if (res?.ok) {
          const extra = res.skippedPinned ? ` ${res.skippedPinned} fixado(s) preservado(s).` : '';
          toast(res.freed > 0 ? 'ok' : 'info', res.freed > 0 ? `${res.freed} arquivo(s) voltaram a ocupar só metadados.${extra}` : `Nada para liberar.${extra}`);
        } else toast('error', res?.message || 'Não foi possível liberar espaço.');
      } catch (e) {
        toast('error', cleanErr(e));
      }
      await refresh();
      break;
    }
    case 'file-rename': {
      const current = el.dataset.name || rel.split('/').pop() || '';
      const novo = await showPromptModal({
        title: 'Renomear arquivo',
        text: 'O novo nome vale no app, no painel web e nos outros computadores da sua conta. O arquivo no Telegram não é reenviado.',
        value: current,
        confirmLabel: 'Renomear',
      });
      if (!novo || novo === current) return;
      try {
        const res = await invoke('file:rename', rel, novo);
        if (res?.ok) toast('ok', `Renomeado para “${novo}”.`);
        else toast('error', res?.message || 'Não foi possível renomear.');
      } catch (e) {
        toast('error', cleanErr(e));
      }
      await refresh(true);
      break;
    }
    case 'file-trash': {
      const ok = await showModal({
        title: 'Mover para a lixeira?',
        text: 'O arquivo sai da lista principal e vai para a pasta <b>Lixeira</b>. Nada é apagado do Telegram — você pode restaurar quando quiser.',
        confirmLabel: 'Mover para a lixeira',
      });
      if (!ok) return;
      try {
        const res = await invoke('file:trash', rel);
        if (res?.ok) toast('ok', 'Arquivo movido para a lixeira.');
        else toast('error', res?.message || 'Não foi possível mover para a lixeira.');
      } catch (e) {
        toast('error', cleanErr(e));
      }
      await refresh(true);
      break;
    }
    case 'file-restore': {
      try {
        const res = await invoke('file:restore', rel);
        if (res?.ok) toast('ok', 'Arquivo restaurado.');
        else toast('error', res?.message || 'Não foi possível restaurar.');
      } catch (e) {
        toast('error', cleanErr(e));
      }
      await refresh(true);
      break;
    }
    case 'file-delete': {
      const ok = await showModal({
        title: 'Excluir de vez?',
        text: 'As mensagens deste arquivo serão <b>apagadas do Telegram</b> e ele some do Merlin Driver em todos os computadores da conta. Não há como recuperar.',
        confirmLabel: 'Excluir de vez',
        danger: true,
      });
      if (!ok) return;
      try {
        const res = await invoke('file:delete', rel);
        if (res?.ok) toast('ok', 'Arquivo excluído de vez.');
        else toast('error', res?.message || 'Não foi possível excluir.');
      } catch (e) {
        toast('error', cleanErr(e));
      }
      await refresh(true);
      break;
    }
    case 'web-toggle': {
      try {
        const res = await invoke('web:set', { enabled: !S?.web.enabled });
        if (res?.ok) toast('ok', res.web?.running ? `Painel web ligado em ${res.web.url}` : 'Painel web desligado.');
        else toast('error', res?.message || 'Não foi possível alterar o painel web.');
      } catch (e) {
        toast('error', cleanErr(e));
      }
      await refresh(true);
      break;
    }
    case 'web-apply': {
      const port = Number(document.querySelector<HTMLInputElement>('#web-port')?.value || 0);
      const lan = !!document.querySelector<HTMLInputElement>('#web-lan')?.checked;
      if (lan && !S?.web.lan) {
        const ok = await showModal({
          title: 'Liberar o painel na rede local?',
          text: 'Outros aparelhos da sua rede (celular, outro PC) poderão abrir o painel com o token. Quem tiver o token vê, baixa, renomeia e exclui arquivos. Não compartilhe o token.',
          confirmLabel: 'Liberar na rede local',
        });
        if (!ok) return;
      }
      try {
        const res = await invoke('web:set', { port, lan });
        if (res?.ok) toast('ok', 'Configuração do painel web aplicada.');
        else toast('error', res?.message || 'Não foi possível aplicar.');
      } catch (e) {
        toast('error', cleanErr(e));
      }
      await refresh(true);
      break;
    }
    case 'web-open': {
      try {
        const res = await invoke('web:open');
        if (!res?.ok) toast('error', res?.message || 'Não foi possível abrir o painel web.');
      } catch (e) {
        toast('error', cleanErr(e));
      }
      break;
    }
    case 'web-token': {
      const ok = await showModal({
        title: 'Gerar novo token do painel?',
        text: 'O token atual deixa de funcionar na hora; links antigos do painel param de abrir.',
        confirmLabel: 'Gerar novo token',
      });
      if (!ok) return;
      try {
        const res = await invoke('web:set', { regenerateToken: true });
        if (res?.ok) toast('ok', 'Novo token gerado.');
        else toast('error', res?.message || 'Não foi possível gerar o token.');
      } catch (e) {
        toast('error', cleanErr(e));
      }
      await refresh(true);
      break;
    }
    case 'logout': {
      const ok = await showModal({
        title: 'Sair da conta do Telegram?',
        text: `A sessão salva (${isLinux() ? (S?.sessionSecure ? 'cifrada pelo chaveiro do sistema' : 'em arquivo só seu, permissão 0600') : 'cifrada pelo cofre do Windows'}) será apagada. Os arquivos já baixados continuam na pasta; para abrir arquivos ainda na nuvem será preciso entrar de novo.`,
        confirmLabel: 'Sair',
      });
      if (!ok) return;
      try {
        await invoke('auth:logout');
      } catch (e) {
        toast('error', cleanErr(e));
      }
      resetLocalUi();
      await refresh();
      void startQr();
      break;
    }
    case 'collapse': {
      const folder = el.dataset.folder || '';
      if (collapsed.has(folder)) collapsed.delete(folder);
      else collapsed.add(folder);
      lastMainJson = '';
      renderMain(S!, true);
      break;
    }
    case 'update-panel': {
      openUpdatePanel();
      break;
    }
    case 'update-install': {
      await installUpdateFlow();
      break;
    }
    default:
      break;
  }
}

// ---------- atualizacoes (painel + fluxo) ----------
function openUpdatePanel(): void {
  updatePanelOpen = true;
  lastPanelJson = '';
  if (S) renderUpdatePanel(S, true);
}

function closeUpdatePanel(): void {
  updatePanelOpen = false;
  lastPanelJson = '';
  const el = document.querySelector<HTMLElement>('#update-modal');
  if (el) {
    el.classList.add('hidden');
    el.innerHTML = '';
  }
}

async function installUpdateFlow(): Promise<void> {
  if (!S) return;
  const u = S.update;
  if (!u.available) return;
  const kindLabel = installerKindLabel(u.kind);
  const ok = await showModal({
    title: `Instalar a atualização v${u.latest}?`,
    text: `O instalador (${kindLabel}, ${fmtBytes(u.size)}) será baixado do seu canal no Telegram e conferido pelo SHA-256. Depois o Merlin Driver fecha, instala a nova versão em silêncio e reabre sozinho. Seus arquivos, conta e configurações são mantidos.`,
    confirmLabel: 'Baixar e instalar',
  });
  if (!ok) return;
  try {
    const res = await invoke<any>('update:install');
    if (res?.ok) {
      toast('info', `Instalando v${res.version}… o app vai fechar e reabrir.`);
    } else if (res?.simulated) {
      toast('ok', res.message || 'Download e verificação concluídos.');
    } else {
      toast('error', res?.message || 'Não foi possível instalar a atualização.');
    }
  } catch (e) {
    toast('error', cleanErr(e));
  }
  await refresh(true);
}

async function publishUpdateFlow(): Promise<void> {
  try {
    const pick = await invoke<any>('update:pick');
    if (!pick?.ok) {
      if (pick?.message && pick.message !== 'cancelado') toast('error', pick.message);
      return;
    }
    const kindLabel = installerKindLabel(pick.kind);
    const ok = await showModal({
      title: `Publicar a versão v${pick.version}?`,
      text: `O instalador <b>${esc(pick.name)}</b> (${kindLabel}, ${fmtBytes(pick.size)}) será enviado para a área reservada do seu canal no Telegram — fora da lista de arquivos. Os outros computadores com este Merlin Driver verão o aviso de atualização e instalarão com um clique. Instaladores de versões anteriores publicados pelo app são removidos do canal.`,
      confirmLabel: 'Publicar atualização',
    });
    if (!ok) return;
    const res = await invoke<any>('update:publish', pick.path, '');
    if (res?.ok) {
      toast('ok', `Atualização v${pick.version} publicada no canal.`);
    } else {
      toast('error', res?.message || 'Não foi possível publicar a atualização.');
    }
  } catch (e) {
    toast('error', cleanErr(e));
  }
  await refresh(true);
}

function updatePanelKey(st: UiState): string {
  return JSON.stringify([st.update, updateChecking, st.uploading, st.upload, st.channel, st.user?.id]);
}

function renderUpdatePanel(st: UiState, force = false): void {
  const root = document.querySelector<HTMLElement>('#update-modal');
  if (!root) return;
  if (!updatePanelOpen) {
    if (!root.classList.contains('hidden')) {
      root.classList.add('hidden');
      root.innerHTML = '';
    }
    return;
  }
  const key = updatePanelKey(st);
  if (!force && key === lastPanelJson) return;
  lastPanelJson = key;
  root.classList.remove('hidden');
  const u = st.update;
  const busy = ['downloading', 'verifying', 'ready', 'deferred', 'waiting-close', 'installing'].includes(u.phase);
  const kindLabel = installerKindLabel(u.kind);
  let status: string;
  if (u.phase === 'downloading') {
    const total = u.progressTotal || u.size || 0;
    const pct = total > 0 ? Math.min(100, Math.round((u.progressDone / total) * 100)) : 0;
    status = `<div class="up-card busy">
      <div class="up-card-head"><span class="up-badge">${ic('update', 14)} Baixando</span><b>v${esc(u.latest || '')}</b></div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <div class="up-card-sub">${fmtBytes(u.progressDone)} de ${fmtBytes(total)} · ${pct}% · direto do canal no Telegram</div>
    </div>`;
  } else if (u.phase === 'verifying' || u.phase === 'installing' || u.phase === 'ready' || u.phase === 'deferred' || u.phase === 'waiting-close') {
    const badge = u.phase === 'verifying' ? 'Conferindo SHA-256' : u.phase === 'waiting-close' ? 'Fechando para instalar' : u.phase === 'deferred' ? 'Instalação adiada' : u.phase === 'ready' ? 'Pronta para instalar' : 'Instalando';
    status = `<div class="up-card busy">
      <div class="up-card-head"><span class="up-badge"><span class="spin"></span> ${badge}</span><b>v${esc(u.latest || '')}</b></div>
      <div class="up-card-sub">${esc(u.autoStatus)} O login salvo, as configurações e a pasta de arquivos são mantidos; só a versão antiga do programa é removida.</div>
    </div>`;
  } else if (u.available) {
    const err = u.phase === 'error' && u.error ? `<div class="alert alert-error" style="margin:12px 0 0">${ic('alert', 15)}<div>${esc(u.error)}</div></div>` : '';
    status = `<div class="up-card available">
      <div class="up-card-head"><span class="up-badge ok">${ic('rocket', 14)} Atualização disponível</span><b>v${esc(u.latest || '')}</b></div>
      <div class="up-card-sub">Você tem a v${esc(u.current)} instalada. O instalador (${esc(kindLabel)}, ${fmtBytes(u.size)}) foi publicado${u.publishedAt ? ` em ${esc(fmtDate(u.publishedAt))}` : ''} no canal ${st.channel ? `“${esc(st.channel.title)}”` : 'do Telegram'}.</div>
      ${u.notes ? `<div class="up-notes">${esc(u.notes)}</div>` : ''}
      <div class="up-card-actions">
        <button class="btn btn-primary" data-uaction="install">${ic('update', 15)} Baixar e instalar v${esc(u.latest || '')}</button>
      </div>
      ${err}
    </div>`;
  } else if (u.hasManifest) {
    status = `<div class="up-card latest">
      <div class="up-card-head"><span class="up-badge ok">${ic('check', 14)} Em dia</span><b>v${esc(u.current)}</b></div>
      <div class="up-card-sub">Você está na versão mais recente. O canal ${st.channel ? `“${esc(st.channel.title)}”` : 'do Telegram'} tem o manifesto v${esc(u.latest || '')}${u.publishedAt ? `, publicado em ${esc(fmtDate(u.publishedAt))}` : ''}.</div>
    </div>`;
  } else {
    status = `<div class="up-card">
      <div class="up-card-head"><span class="up-badge">${ic('info', 14)} Sem atualizações publicadas</span><b>v${esc(u.current)}</b></div>
      <div class="up-card-sub">Nenhum manifesto de atualização foi encontrado no canal. Ao publicar um instalador novo, ele aparece aqui e no aviso da tela principal.</div>
    </div>`;
  }
  const up = st.upload && st.upload.purpose === 'update' ? st.upload : null;
  let publishProgress = '';
  if (up || (st.uploading && lastUpload && lastUpload.purpose === 'update')) {
    const cur = up || lastUpload!;
    const pct = cur.total > 0 ? Math.min(100, Math.round((cur.done / cur.total) * 100)) : 0;
    const phaseLabel = cur.phase === 'hash' ? 'Calculando SHA-256 do instalador' : cur.phase === 'upload' ? 'Enviando para o Telegram' : cur.phase === 'done' ? 'Enviado' : 'Falhou';
    publishProgress = `<div class="up-pub-progress">
      <div class="ub-line"><span class="ub-rel">${esc(cur.label || cur.rel)}</span><span class="ub-meta">${phaseLabel} · ${pct}%</span></div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      ${cur.phase === 'error' && cur.message ? `<div class="up-pub-err">${esc(cur.message)}</div>` : ''}
    </div>`;
  }
  root.innerHTML = `<div class="modal update-panel" role="dialog" aria-modal="true" aria-label="Atualizações do Merlin Driver">
    <div class="up-head">
      <div class="up-head-left">
        <img src="logo-mark.png" alt="" class="up-logo" />
        <div>
          <div class="up-kicker">Atualizações</div>
          <h3>Merlin Driver <span>v${esc(u.current)}</span></h3>
        </div>
      </div>
      <button class="up-close" data-uaction="close" title="Fechar" aria-label="Fechar">${ic('close', 18)}</button>
    </div>
    <p class="up-desc">As atualizações viajam pelo <b>próprio canal do Telegram</b>: o instalador fica em uma área reservada (fora da lista de arquivos). Com a autoatualização ligada, a nova versão é baixada em segundo plano, conferida pelo SHA-256 e instalada em silêncio, removendo a antiga — <b>seu login salvo, configurações, índice e arquivos são mantidos</b>.</p>
    <div class="up-auto">
      <label class="toggle" title="Baixar e instalar novas versões automaticamente">
        <input type="checkbox" data-uaction-change="auto-toggle" ${u.autoUpdate ? 'checked' : ''} />
        <span class="track"></span><span><b>Autoatualização silenciosa</b></span>
      </label>
      <div class="up-auto-status">${esc(u.autoStatus)}</div>
    </div>
    ${status}
    <div class="up-actions">
      <button class="btn btn-ghost" data-uaction="check" ${updateChecking || busy || st.uploading ? 'disabled' : ''}>${updateChecking ? '<span class="spin"></span> Verificando…' : `${ic('refresh', 15)} Verificar atualizações`}</button>
      <span class="up-hint">Checagem ao sincronizar e a cada 30 minutos</span>
    </div>
    <div class="up-publish">
      <div class="up-publish-title">${ic('update', 15)} Publicar uma atualização</div>
      <p>Para o dono do canal: escolha um instalador novo (${isLinux() ? '<code>MerlinDriver-&lt;versão&gt;.AppImage</code> ou <code>.deb</code>' : '<code>MerlinDriver-Setup-&lt;versão&gt;.exe</code> ou <code>.msi</code>'}) gerado em <code>release/</code>. Ele é enviado ao canal e passa a ser oferecido automaticamente aos computadores ${isLinux() ? 'Linux' : 'Windows'} com esta conta (o manifesto do outro sistema não é afetado).</p>
      <button class="btn btn-soft btn-sm" data-uaction="publish" ${st.uploading || !st.loggedIn ? 'disabled' : ''}>${ic('update', 13)} Escolher instalador…</button>
      ${publishProgress}
    </div>
  </div>`;
}

async function handleUpdateAction(kind: string): Promise<void> {
  if (kind === 'close') {
    closeUpdatePanel();
    return;
  }
  if (kind === 'check') {
    if (updateChecking || !S) return;
    updateChecking = true;
    lastPanelJson = '';
    renderUpdatePanel(S, true);
    try {
      const res = await invoke<any>('update:check');
      const u: UpdateView | undefined = res?.update;
      if (res?.ok) {
        if (u?.available) toast('ok', `Atualização v${u.latest} disponível para instalar.`);
        else if (u?.hasManifest) toast('ok', `Você está na versão mais recente (v${u.current}).`);
        else toast('info', 'Nenhuma atualização foi publicada no canal ainda.');
      } else {
        toast('error', res?.message || 'Não foi possível verificar atualizações.');
      }
    } catch (e) {
      toast('error', cleanErr(e));
    }
    updateChecking = false;
    lastPanelJson = '';
    await refresh(true);
    return;
  }
  if (kind === 'install') {
    await installUpdateFlow();
    return;
  }
  if (kind === 'publish') {
    await publishUpdateFlow();
    return;
  }
  if (kind === 'close-install' || kind === 'close-postpone') {
    hideCloseRequest();
    await invoke('update:close-response', kind === 'close-postpone' ? 'postpone' : 'install').catch(() => undefined);
  }
}

function resetLocalUi(): void {
  lastMainJson = '';
  lastLoginKey = '';
  authError = '';
  authBusy = false;
  authTab = 'qr';
  phoneSent = false;
  codeSent = false;
  qrStarted = false;
  collapsed = new Set();
  importingBusy = false;
  lastUpload = null;
  updateChecking = false;
  closeUpdatePanel();
}

// Aviso de fechamento da autoatualizacao: contagem regressiva + adiar.
let closeCountdownTimer: number | null = null;
function hideCloseRequest(): void {
  if (closeCountdownTimer) {
    window.clearInterval(closeCountdownTimer);
    closeCountdownTimer = null;
  }
  const root = document.querySelector<HTMLElement>('#modal');
  if (root) {
    root.classList.add('hidden');
    root.innerHTML = '';
  }
}
function showCloseRequest(version: string, seconds: number): void {
  const root = document.querySelector<HTMLElement>('#modal');
  if (!root) return;
  let remain = Math.max(1, Math.floor(seconds));
  const draw = () => {
    root.classList.remove('hidden');
    root.innerHTML = `<div class="modal" role="alertdialog" aria-modal="true" aria-label="Atualização pronta para instalar">
      <h3>Atualização v${esc(version)} pronta</h3>
      <p>O Merlin Driver precisa fechar para instalar a nova versão e remover a antiga. Ele fecha sozinho em <b>${remain}s</b> e reabre atualizado. <b>Seu login salvo, configurações e arquivos são mantidos.</b></p>
      <div class="modal-actions">
        <button class="btn btn-ghost" data-uaction="close-postpone">Adiar 1 hora</button>
        <button class="btn btn-primary" data-uaction="close-install">Fechar e instalar agora</button>
      </div>
    </div>`;
  };
  draw();
  if (closeCountdownTimer) window.clearInterval(closeCountdownTimer);
  closeCountdownTimer = window.setInterval(() => {
    remain -= 1;
    if (remain <= 0) {
      hideCloseRequest();
      return;
    }
    draw();
  }, 1000);
}

// ---------- eventos do processo principal ----------
function wireEvents(): void {
  document.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (!target) return;
    const uel = target.closest<HTMLElement>('[data-uaction]');
    if (uel) {
      if (uel.hasAttribute('disabled')) return;
      void handleUpdateAction(uel.dataset.uaction || '');
      return;
    }
    const el = target.closest<HTMLElement>('[data-action]');
    if (!el) return;
    if (el.tagName === 'INPUT') return; // checkbox tratado no change
    const action = el.dataset.action;
    if (!action || action === 'folder-toggle') return;
    if (el.hasAttribute('disabled')) return;
    void act(action, el);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && updatePanelOpen) {
      const modal = document.querySelector('#modal');
      if (modal && modal.classList.contains('hidden')) closeUpdatePanel();
    }
  });
  const updateBackdrop = document.querySelector<HTMLElement>('#update-modal');
  updateBackdrop?.addEventListener('click', (e) => {
    if (e.target === updateBackdrop) closeUpdatePanel();
  });

  document.addEventListener('change', async (e) => {
    const input = e.target as HTMLInputElement;
    if (input && input.dataset.uactionChange === 'auto-toggle') {
      try {
        await invoke('update:set-auto', input.checked);
        toast('info', input.checked ? 'Autoatualização silenciosa ligada.' : 'Autoatualização desligada. Você instala manualmente pelo painel.');
      } catch (err) {
        toast('error', cleanErr(err));
      }
      lastPanelJson = '';
      await refresh(true);
      return;
    }
    const sel = e.target as HTMLSelectElement;
    if (sel && sel.dataset.action === 'provider-category') {
      const res = await invoke('provider:set-category', sel.dataset.category || '', sel.value);
      toast(res?.ok ? 'ok' : 'error', res?.ok ? 'Destino da categoria atualizado.' : res?.message || 'Falha.');
      await refresh(true);
      return;
    }
    if (!input || input.dataset.action !== 'folder-toggle') return;
    const folder = input.dataset.folder || '';
    const selected = input.checked;
    const fv = S?.folders.find((f) => f.name === folder);
    if (!selected && fv && fv.localBytes > 0) {
      const ok = await showModal({
        title: `Desmarcar a pasta “${folder}”?`,
        text: `A sincronização desta pasta será desligada neste computador e os placeholders e cópias locais dela (${fmtBytes(fv.localBytes)} baixados) serão removidos. Os arquivos continuam no Telegram e voltam ao remarcar.`,
        confirmLabel: 'Desmarcar e remover cópia local',
        danger: true,
      });
      if (!ok) {
        input.checked = true;
        return;
      }
    }
    try {
      await invoke('folder:select', folder, selected);
    } catch (err) {
      toast('error', cleanErr(err));
    }
    await refresh(true);
  });

  window.merlin.onEvent((evt: any) => {
    if (!evt || !evt.type) return;
    switch (evt.type) {
      case 'auth:qr': {
        if (S) {
          S.auth.qrUrl = evt.url;
          S.auth.qrDataUrl = evt.dataUrl;
          S.auth.qrExpires = evt.expires;
          S.auth.qrActive = true;
        }
        authError = '';
        renderLogin();
        break;
      }
      case 'auth:password-required': {
        authError = '';
        if (S) {
          S.auth.waitingPassword = true;
          S.auth.passwordScope = evt.scope;
          S.auth.passwordHint = evt.hint || '';
          if (evt.scope === 'phone') {
            S.auth.waitingCode = false;
            codeSent = true;
          }
        }
        renderLogin(true);
        setTimeout(() => {
          const sel = evt.scope === 'phone' ? '#phone-pw' : '#qr-pw';
          document.querySelector<HTMLInputElement>(sel)?.focus();
        }, 30);
        break;
      }
      case 'auth:code-required': {
        authError = '';
        if (S) {
          S.auth.waitingCode = true;
          S.auth.codeViaApp = !!evt.viaApp;
        }
        codeSent = true;
        renderLogin(true);
        break;
      }
      case 'auth:error': {
        authError = evt.message || 'Erro no login.';
        renderLogin(true);
        break;
      }
      case 'auth:success': {
        addingAccount = false;
        authTargetId = 'telegram';
        resetLocalUi();
        void refresh(true);
        break;
      }
      case 'auth:status': {
        if (S && evt.phase === 'idle') {
          S.auth.qrActive = false;
          S.auth.qrUrl = null;
          S.auth.qrDataUrl = null;
          renderLogin();
        }
        break;
      }
      case 'auth:reset': {
        authError = '';
        codeSent = false;
        phoneSent = false;
        authBusy = false;
        if (S) {
          S.auth.waitingCode = false;
          S.auth.waitingPassword = false;
          S.auth.passwordScope = '';
          S.auth.passwordHint = '';
          S.auth.phone = '';
        }
        renderLogin(true);
        break;
      }
      case 'upload': {
        const u: UploadSnapshot = {
          rel: evt.rel,
          label: evt.label || evt.rel,
          purpose: evt.purpose === 'update' ? 'update' : 'import',
          phase: evt.phase,
          done: evt.done,
          total: evt.total,
          index: evt.index,
          count: evt.count,
          message: evt.message,
        };
        lastUpload = u;
        if (S) S.upload = u;
        if (u.purpose === 'update') {
          lastPanelJson = '';
          if (updatePanelOpen && S) renderUpdatePanel(S, true);
        }
        if (u.phase === 'error') {
          toast('error', `${u.label || u.rel}: ${u.message || (u.purpose === 'update' ? 'falha ao publicar' : 'falha ao importar')}`);
        }
        break;
      }
      case 'toast': {
        toast(evt.kind || 'info', evt.message || '');
        break;
      }
      case 'update:close-request': {
        showCloseRequest(String(evt.version || ''), Number(evt.seconds || 30));
        break;
      }
      case 'state': {
        void refresh();
        break;
      }
      case 'log': {
        console.log('[merlin]', evt.message);
        break;
      }
      default:
        break;
    }
  });
}

// Estado vindo de versao antiga/incompleto nao pode quebrar a tela:
// completa os campos novos (provedores etc.) com padroes seguros.
function normalizeState(raw: any): UiState {
  const st = (raw && typeof raw === 'object' ? raw : {}) as UiState;
  if (!Array.isArray(st.providers)) st.providers = [];
  if (!st.categoryProviders || typeof st.categoryProviders !== 'object') st.categoryProviders = {};
  if (typeof st.defaultProvider !== 'string' || !st.defaultProvider) st.defaultProvider = 'telegram';
  if (!Array.isArray(st.files)) st.files = [];
  if (!Array.isArray(st.folders)) st.folders = [];
  if (!st.stats || typeof st.stats !== 'object') {
    st.stats = { files: 0, totalBytes: 0, localBytes: 0, pinned: 0, downloading: 0, selectedBytes: 0 };
  }
  if (!st.auth || typeof st.auth !== 'object') {
    st.auth = {
      qrUrl: null, qrDataUrl: null, qrExpires: 0, qrActive: false, waitingPassword: false,
      passwordHint: '', passwordScope: '', waitingCode: false, codeViaApp: false, phone: '',
    };
  }
  return st;
}

function renderBootError(e: unknown): void {
  const boot = document.querySelector('#boot-view');
  if (!boot) return;
  // Se alguma tela ja esta visivel, nao cobre o app: so registra.
  const loginVisible = !document.querySelector('#login-view')?.classList.contains('hidden');
  const mainVisible = !document.querySelector('#main-view')?.classList.contains('hidden');
  if (loginVisible || mainVisible) return;
  boot.classList.remove('hidden');
  boot.innerHTML = `
    <img class="boot-logo" src="logo-mark.png" alt="" draggable="false" />
    <div class="boot-title">Merlin Driver</div>
    <div class="boot-sub">Não foi possível carregar a tela inicial.<br/>${esc(cleanErr(e))}</div>
    <button class="btn btn-primary" id="boot-retry">Tentar de novo</button>`;
  boot.querySelector('#boot-retry')?.addEventListener('click', () => {
    boot.innerHTML = `
      <img class="boot-logo" src="logo-mark.png" alt="" draggable="false" />
      <div class="boot-title">Merlin Driver</div>
      <div class="boot-sub">Carregando…</div>`;
    void refresh(true);
  });
}

async function refresh(force = false): Promise<void> {
  if (refreshing) return;
  refreshing = true;
  try {
    const st: UiState = normalizeState(await invoke('state:get'));
    S = st;
    if (addingAccount) {
      renderLogin(force);
      if (authTab === 'qr' && st.apiConfigured && !qrStarted && !st.auth.qrActive && !st.auth.waitingPassword) void startQr();
    } else if (st.loggedIn || st.providers?.some((p) => p.connected)) {
      if (st.upload) lastUpload = st.upload;
      else if (!st.uploading) lastUpload = null;
      renderMain(st, force);
      if (updatePanelOpen) renderUpdatePanel(st);
    } else {
      lastMainJson = '';
      if (updatePanelOpen) closeUpdatePanel();
      renderLogin(force);
      if (authTab === 'qr' && st.apiConfigured && !qrStarted && !st.auth.qrActive && !st.auth.waitingPassword) {
        void startQr();
      }
    }
  } catch (e) {
    console.error('refresh falhou', e);
    // Nunca deixar a janela escura/vazia: mostra o erro com opcao de tentar de novo.
    renderBootError(e);
  } finally {
    refreshing = false;
  }
}

window.addEventListener('DOMContentLoaded', () => {
  wireEvents();
  void refresh(true);
  setInterval(() => {
    if (S?.loggedIn || S?.providers?.some((p) => p.connected)) void refresh();
  }, 2000);
});
