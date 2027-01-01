import { app, BrowserWindow, ipcMain, Menu, Notification, Tray } from 'electron';
import { spawn } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MerlinCore, validateRootFolder, type PreparedUpdate } from './core';
import { buildLinuxAppImageScript, buildWindowsInstallerScript } from './update';
import { IS_LINUX, IS_WINDOWS, buildAutostartDesktop, currentAppImagePath } from './platform';
import { userDataDir } from './config';

let win: BrowserWindow | null = null;
let core: MerlinCore;
let cleanedUp = false;
let tray: Tray | null = null;
let quitting = false;
// Iniciado pelo logon/segundo plano: fica na bandeja e observa a pasta sem janela aberta.
const startHidden = process.argv.includes('--background') || process.argv.includes('--hidden');

// Em desenvolvimento (ou em modo mock, mesmo no app empacotado) usa um userData separado
// para nunca misturar com os dados reais do app instalado.
const devUserData = !app.isPackaged || process.env.MERLIN_DEV_MOCK === '1';
if (devUserData) {
  app.setPath('userData', join(app.getPath('appData'), 'MerlinDriver-Dev'));
}

// Migra os dados da versao anterior (nome antigo "Merlin Drive") na primeira execucao com o nome novo.
function migrateOldUserData(): void {
  try {
    const appData = app.getPath('appData');
    const newDir = app.getPath('userData');
    const oldDir = join(appData, devUserData ? 'MerlinDrive-Dev' : 'Merlin Drive');
    if (oldDir.toLowerCase() === newDir.toLowerCase()) return;
    if (existsSync(join(newDir, 'settings.json')) || !existsSync(oldDir)) return;
    mkdirSync(newDir, { recursive: true });
    for (const f of ['settings.json', 'session.bin', 'index.db', 'index.db-wal', 'index.db-shm']) {
      const src = join(oldDir, f);
      if (existsSync(src)) copyFileSync(src, join(newDir, f));
    }
  } catch {
    // migracao e melhor esforco; o app segue funcionando sem ela
  }
}
migrateOldUserData();

// Depois que o app fechar, executa o instalador baixado em modo silencioso e reabre o
// Merlin Driver. O script (update.ts) espera o fechamento gracioso e, se o processo nao
// sair, encerra SOMENTE processos do proprio Merlin (app + MerlinCf.exe desta instalacao).
// O upgrade substitui/remove a versao anterior; em falha, mantem a atual e reabre.
// Nunca toca %APPDATA% (login session.bin/settings.json/index.db) nem a pasta de placeholders.
function launchInstallerAfterExit(u: PreparedUpdate, background: boolean): { ok: boolean; message?: string } {
  if (IS_LINUX) return launchAppImageAfterExit(u, background);
  if (!IS_WINDOWS) return { ok: false, message: 'Atualização automática indisponível nesta plataforma.' };
  try {
    const script = buildWindowsInstallerScript({
      installer: u.file,
      kind: u.kind,
      version: u.version,
      appExe: process.execPath,
      pid: process.pid,
      userDataDir: userDataDir(),
      rootPath: core.settings.rootPath,
      background,
    });
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', script],
      { detached: true, stdio: 'ignore', windowsHide: true },
    );
    child.on('error', () => undefined);
    child.unref();
    return { ok: true };
  } catch (e: any) {
    return { ok: false, message: 'Não foi possível iniciar o instalador: ' + String(e?.message || e) };
  }
}

// Linux/AppImage: script sh espera o app fechar, substitui o AppImage antigo pelo
// novo (rename atomico na mesma pasta, apagando a velha), grava o resultado e reabre.
// Sem AppImage (ex.: .deb) ou sem permissao de escrita na pasta dele, nao substitui
// nada e avisa: atualize manualmente. Nunca toca ~/.config (login/dados) nem a pasta.
function launchAppImageAfterExit(u: PreparedUpdate, background: boolean): { ok: boolean; message?: string } {
  const current = currentAppImagePath();
  if (!current) {
    return { ok: false, message: 'Este Merlin não está rodando como AppImage (ex.: pacote .deb), então não se atualiza sozinho. Baixe o AppImage novo ou atualize o pacote manualmente — seu login e seus arquivos são mantidos.' };
  }
  try {
    const script = buildLinuxAppImageScript({
      installer: u.file,
      version: u.version,
      currentAppImage: current,
      pid: process.pid,
      userDataDir: userDataDir(),
      rootPath: core.settings.rootPath,
      background,
    });
    const child = spawn('/bin/sh', ['-c', script], { detached: true, stdio: 'ignore' });
    child.on('error', () => undefined);
    child.unref();
    return { ok: true };
  } catch (e: any) {
    return { ok: false, message: 'Não foi possível preparar a atualização: ' + String(e?.message || e) };
  }
}

// Aviso de fechamento para a autoatualizacao: mostra a janela + notificacao da bandeja,
// contagem regressiva de 30s e opcao de adiar. Sem resposta, fecha e instala sozinho.
let closeResponseResolve: ((v: 'install' | 'postpone') => void) | null = null;
function requestCloseForUpdate(version: string): Promise<'install' | 'postpone'> {
  const seconds = 30;
  core.markWaitingClose(seconds);
  try {
    if (Notification.isSupported()) {
      new Notification({
        title: 'Merlin Driver — atualização pronta',
        body: `A v${version} será instalada em silêncio. O app vai fechar e reabrir sozinho; seu login e seus arquivos são mantidos.`,
      }).show();
    }
  } catch {
    // notificacao e melhor esforco
  }
  try {
    if (IS_WINDOWS) tray?.displayBalloon?.({
      title: 'Merlin Driver — atualização pronta',
      content: `Instalando a v${version}: o app fecha e reabre sozinho em ${seconds}s. Abra a janela para adiar.`,
    });
  } catch {
    // bandeja sem balao
  }
  showMainWindow();
  if (win && !win.isDestroyed()) {
    win.webContents.send('evt', { type: 'update:close-request', version, seconds });
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      closeResponseResolve = null;
      resolve('install');
    }, seconds * 1000);
    closeResponseResolve = (v) => {
      clearTimeout(timer);
      closeResponseResolve = null;
      resolve(v);
    };
  });
}

async function installPreparedUpdate(u: PreparedUpdate, auto: boolean): Promise<{ ok: boolean; message?: string; version?: string; restarting?: boolean; postponed?: boolean }> {
  if (IS_LINUX && !currentAppImagePath()) {
    const message = 'Atualização baixada e conferida, mas este Merlin não roda como AppImage (ex.: .deb): instale a nova versão manualmente. Login e arquivos são mantidos.';
    core.markUpdateError(u.version, message);
    return { ok: false, version: u.version, message };
  }
  if (auto) {
    const answer = await requestCloseForUpdate(u.version);
    if (answer === 'postpone') {
      core.postponeAutoUpdate(60);
      return { ok: false, postponed: true, version: u.version, message: 'Atualização adiada por 60 minutos.' };
    }
  }
  const background = startHidden || !win || win.isDestroyed() || !win.isVisible();
  core.markInstalling(u.version);
  const launched = launchInstallerAfterExit(u, background);
  if (!launched.ok) { core.markUpdateError(u.version, launched.message || 'Não foi possível iniciar o instalador.'); return launched; }
  // fechamento gracioso: nucleo, helper CfAPI e processo principal, sem perder login/dados
  cleanedUp = true;
  quitting = true;
  try {
    await Promise.race([
      core.shutdown(),
      new Promise((r) => setTimeout(r, 15000)),
    ]);
  } catch (err) {
    console.error('shutdown', err);
  }
  setTimeout(() => app.exit(0), 300);
  return { ok: true, version: u.version, restarting: true };
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });
  app.whenReady().then(() => {
    boot().catch((e) => {
      console.error('boot falhou', e);
      app.quit();
    });
  });
}

async function boot(): Promise<void> {
  Menu.setApplicationMenu(null);
  core = new MerlinCore();
  core.setAutoUpdateHandler(async (u) => { await installPreparedUpdate(u, true); });
  setupTray();
  setupAutoStart();
  core.setWindowGetter(() => win);
  core.setEmitter((evt) => {
    if (win && !win.isDestroyed()) win.webContents.send('evt', evt);
    if (process.env.MERLIN_DEV_LOG) {
      try {
        const { dataUrl: _d, ...rest } = evt as any;
        appendFileSync(process.env.MERLIN_DEV_LOG, JSON.stringify({ t: Date.now(), ...rest }) + '\n');
      } catch {
        // ignora
      }
    }
  });
  registerIpc();
  // A sessao e os servicos sobem antes da janela: evita a tela de login/QR piscar (ou
  // iniciar um QR em segundo plano) quando o app ja esta logado, inclusive no --background.
  await core.init().catch((e) => console.error('init falhou', e));
  createWindow(!startHidden);
}

function iconFile(): string | undefined {
  const iconCandidates = IS_LINUX
    ? [
        join(process.resourcesPath || '', 'icon.png'),
        join(__dirname, '..', 'build', 'icon.png'),
        join(__dirname, '..', 'brand', 'merlin-driver-icon-256.png'),
      ]
    : [
        join(process.resourcesPath || '', 'icon.ico'),
        join(__dirname, '..', 'build', 'icon.ico'),
        join(__dirname, '..', 'build', 'icon.png'),
      ];
  return iconCandidates.find((p) => p && existsSync(p));
}

function createWindow(show = true): void {
  const icon = iconFile();
  win = new BrowserWindow({
    width: 1240,
    height: 840,
    minWidth: 1020,
    minHeight: 700,
    backgroundColor: '#0b1220',
    title: 'Merlin Driver',
    ...(icon ? { icon } : {}),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => {
    if (show) win?.show();
  });
  if (process.env.MERLIN_CAPTURE_PATH) {
    const capturePath = process.env.MERLIN_CAPTURE_PATH;
    const delay = Number(process.env.MERLIN_CAPTURE_DELAY || '2500');
    win.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        win?.webContents
          .capturePage()
          .then((img) => writeFileSync(capturePath, img.toPNG()))
          .catch((e) => console.error('capture falhou', e));
      }, delay);
    });
  }
  // Com a bandeja ativa, fechar a janela apenas esconde: o observador continua sincronizando.
  win.on('close', (e) => {
    if (!quitting && tray) {
      e.preventDefault();
      win?.hide();
    }
  });
  win.on('closed', () => {
    win = null;
  });
  // impede navegacao para fora do app
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  void win.loadFile(join(__dirname, 'renderer', 'index.html'));
}

function showMainWindow(): void {
  if (!win || win.isDestroyed()) {
    createWindow(true);
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// Icone na bandeja (somente no app real; em mock/dev o fechar encerra normalmente).
function setupTray(): void {
  if (devUserData) return;
  try {
    const icon = iconFile();
    if (!icon) return;
    tray = new Tray(icon);
    tray.setToolTip('Merlin Driver — sincronizando em segundo plano');
    const menu = Menu.buildFromTemplate([
      { label: 'Abrir Merlin Driver', click: () => showMainWindow() },
      {
        label: 'Sincronizar agora',
        click: () => {
          void core.syncNow(true).catch(() => undefined);
        },
      },
      { type: 'separator' },
      {
        label: 'Sair do Merlin Driver',
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(menu);
    tray.on('click', () => showMainWindow());
    tray.on('double-click', () => showMainWindow());
  } catch (e: any) {
    tray = null;
    console.error('tray falhou', e?.message || e);
  }
}

// Inicia junto com o sistema em segundo plano (sem janela) para observar a pasta:
// Windows = login item; Linux = entrada XDG em ~/.config/autostart.
function setupAutoStart(): void {
  if (devUserData || !app.isPackaged) return;
  try {
    if (IS_LINUX) {
      const execPath = currentAppImagePath() || process.execPath;
      const dir = join(app.getPath('home'), '.config', 'autostart');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'merlin-driver.desktop'), buildAutostartDesktop(execPath, iconFile()), 'utf8');
      return;
    }
    if (IS_WINDOWS) {
      app.setLoginItemSettings({ openAtLogin: true, path: process.execPath, args: ['--background'] });
    }
  } catch {
    // sem inicio automatico o app continua funcionando quando aberto manualmente
  }
}

function registerIpc(): void {
  const h = (channel: string, fn: (...args: any[]) => any) => {
    ipcMain.handle(channel, async (_evt, ...args: any[]) => fn(...args));
  };

  h('state:get', () => core.getState());

  // auth
  h('auth:qr:start', (accountId?: string) => core.startQr(accountId || 'telegram').catch((e: any) => ({ ok: false, message: String(e?.message || e) })));
  h('auth:qr:cancel', (accountId?: string) => core.cancelQr(accountId || 'telegram'));
  h('auth:send-code', (phone: string, accountId?: string) => core.sendLoginCode(phone, accountId || 'telegram'));
  h('auth:submit-code', (code: string, accountId?: string) => core.submitLoginCode(code, accountId || 'telegram'));
  h('auth:submit-password', (password: string, accountId?: string) => core.submitPassword(password, accountId || 'telegram'));
  h('auth:phone:reset', (accountId?: string) => core.resetPhoneLogin(accountId || 'telegram'));
  h('auth:logout', () => core.logout());

  // pasta / unidade virtual / sync
  h('root:choose', () => core.chooseRootFolder());
  h('root:validate', (dir: string) => validateRootFolder(dir));
  h('drive:mount', () => core.mountVirtualDrive());
  h('drive:open', () => core.openVirtualDrive());
  h('sync:now', () => core.syncNow(true).then(() => ({ ok: true })));
  h('index:rebuild', (accountId?: string) => core.rebuildIndex(accountId || 'telegram'));

  // arquivos
  h('file:open', (rel: string) => core.openPath(rel));
  h('file:pin', (rel: string, pinned: boolean) => core.pinPath(rel, pinned));
  h('free:space', (target: { kind: 'all' | 'file' | 'folder'; rel?: string }) => core.freeSpace(target));
  h('folder:select', (name: string, selected: boolean) => core.setFolderSelected(name, selected));
  h('file:rename', (rel: string, newName: string) => core.renameFile(rel, newName));
  h('file:trash', (rel: string) => core.trashFile(rel));
  h('file:restore', (rel: string) => core.restoreFile(rel));
  h('file:delete', (rel: string) => core.deleteFilePermanent(rel));
  h('web:set', (opts: { enabled?: boolean; port?: number; lan?: boolean; regenerateToken?: boolean }) => core.setWebPanel(opts || {}));
  h('web:open', () => core.openWebPanel());
  h('provider:connect', (id: string) => core.connectProvider(id));
  h('provider:disconnect', (id: string) => core.disconnectProvider(id));
  h('provider:set-default', (id: string) => core.setDefaultProvider(id));
  h('provider:set-category', (category: string, id: string) => core.setCategoryProvider(category, id));
  h('account:add-telegram', () => core.addTelegramAccount());
  h('account:add-drive', () => core.addDriveAccount());
  h('account:disconnect', (id: string) => core.disconnectAccount(id));
  h('freya:set', (ligada: boolean) => core.setFreyaNuvem(!!ligada));
  h('freya:busca', (pedido: string) => core.freyaBuscaArquivos(pedido));
  h('freya:organizacao', () => core.freyaSugerirOrganizacao());
  h('freya:erro', (texto: string) => core.freyaExplicarErro(texto));
  h('import:files', () => core.pickImportFiles());
  h('import:folder', () => core.pickImportFolder());

  // atualizacoes pelo proprio canal do Telegram
  h('update:check', () => core.checkForUpdate());
  h('update:pick', () => core.pickUpdateFile());
  h('update:publish', (filePath: string, notes?: string) => core.publishUpdate(filePath, notes));
  h('update:set-auto', (enabled: boolean) => core.setAutoUpdate(!!enabled));
  h('update:close-response', (answer: string) => {
    if (closeResponseResolve) closeResponseResolve(answer === 'postpone' ? 'postpone' : 'install');
    return { ok: true };
  });
  h('update:install', async () => {
    let res: Awaited<ReturnType<MerlinCore['installUpdate']>>;
    try {
      res = await core.installUpdate();
    } catch (e: any) {
      return { ok: false, message: String(e?.message || e) };
    }
    if (!res.ok || !res.file || !res.kind || !res.version) return res;
    return installPreparedUpdate(
      { version: res.version, file: res.file, kind: res.kind, sha256: res.sha256 || '' },
      false,
    );
  });
}

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', (e) => {
  quitting = true;
  if (cleanedUp || !core) return;
  e.preventDefault();
  void (async () => {
    try {
      await core.shutdown();
    } catch (err) {
      console.error('shutdown', err);
    } finally {
      cleanedUp = true;
      app.quit();
    }
  })();
});
