// Contas simultaneas do Merlin Driver (multi-contas, v1.4.0).
//
// Modelo: cada conta e um provedor na lista unica.
// - Telegram: "telegram" (principal, legado: session.bin, canais em
//   settings.channel/indexChannel, cursores 'cursor'/'idxCursor', arquivos
//   nas pastas de categoria da raiz), "telegram-2", "telegram-3"...
// - Google Drive: "google-drive" (principal, legado), "google-drive-2"...
//   (o id historico e google-drive; nao renomear quebraria token/indice).
//
// Contas novas tem pasta propria na raiz escolhida:
//   "Arquivos do <telefone>" (Telegram) / "Email <endereco>" (Drive),
// e os arquivos delas vivem sob essa pasta no indice e no disco
// (ex.: "Arquivos do +5592999998888/Fotos/x.jpg"). O roteamento de envio
// e decidido pela pasta-raiz: arquivo dentro da pasta de uma conta vai
// para aquela conta, nunca para outra. A conta principal mantem o layout
// legado (categorias na raiz) para nao mover placeholders existentes nem
// provocar reenvio duplicado pelo observador local; a pasta dela tambem
// e criada como destino de envio quando o telefone/e-mail e conhecido.
//
// Este modulo e puro (sem Electron) para ser testado fora do app.

export type AccountKind = 'telegram' | 'google-drive';

export interface AccountEntry {
  id: string;
  kind: AccountKind;
  /** Telefone (Telegram) ou e-mail (Drive), como pedido por Daniel, sem mascarar. */
  label: string;
  /** Pasta da conta na raiz ('' = layout legado da conta principal). */
  folder: string;
  channel?: { id: string; accessHash: string; title: string } | null;
  indexChannel?: { id: string; accessHash: string; title: string } | null;
}

export const TELEGRAM_MAIN = 'telegram';
export const DRIVE_MAIN = 'google-drive';

export function isTelegramId(id: string): boolean {
  return id === TELEGRAM_MAIN || /^telegram-\d+$/.test(id);
}
export function isDriveId(id: string): boolean {
  return id === DRIVE_MAIN || /^google-drive-\d+$/.test(id);
}
export function kindOfId(id: string): AccountKind | null {
  if (isTelegramId(id)) return 'telegram';
  if (isDriveId(id)) return 'google-drive';
  return null;
}
export function isMainAccount(id: string): boolean {
  return id === TELEGRAM_MAIN || id === DRIVE_MAIN;
}

/** Proximo id livre: telegram -> telegram-2 -> telegram-3 (idem Drive). */
export function nextAccountId(kind: AccountKind, existing: Iterable<string>): string {
  const taken = new Set(existing);
  const base = kind === 'telegram' ? TELEGRAM_MAIN : DRIVE_MAIN;
  if (!taken.has(base)) return base;
  for (let n = 2; n < 1000; n++) {
    const id = `${base}-${n}`;
    if (!taken.has(id)) return id;
  }
  throw new Error('Limite de contas atingido.');
}

// Nome de pasta seguro no Windows/Linux, preservando telefone/e-mail legiveis.
export function sanitizeFolderName(name: string): string {
  return String(name || '')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 120);
}

export function telegramFolder(phoneOrLabel: string): string {
  const label = String(phoneOrLabel || '').trim();
  return sanitizeFolderName(label ? `Arquivos do ${label}` : 'Arquivos do Telegram');
}
export function driveFolder(emailOrLabel: string): string {
  const label = String(emailOrLabel || '').trim();
  return sanitizeFolderName(label ? `Email ${label}` : 'Email Google Drive');
}
export function folderForAccount(kind: AccountKind, label: string): string {
  return kind === 'telegram' ? telegramFolder(label) : driveFolder(label);
}

/** Garante pasta unica entre contas (duas contas com mesmo rotulo ganham sufixo). */
export function uniqueFolder(desired: string, takenFolders: Iterable<string>): string {
  const taken = new Set(Array.from(takenFolders, (f) => f.toLowerCase()));
  if (!taken.has(desired.toLowerCase())) return desired;
  for (let n = 2; n < 1000; n++) {
    const cand = `${desired} (${n})`;
    if (!taken.has(cand.toLowerCase())) return cand;
  }
  return `${desired} (${Date.now()})`;
}

export function topFolder(rel: string): string {
  const norm = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const i = norm.indexOf('/');
  return i >= 0 ? norm.slice(0, i) : '';
}

/**
 * Conta dona de um caminho, pela pasta-raiz. Devolve null quando o caminho
 * nao esta dentro da pasta de nenhuma conta (layout legado/categoria:
 * quem decide e o provedor padrao/categoria, como antes).
 */
export function accountForRel(rel: string, accounts: AccountEntry[]): AccountEntry | null {
  const top = topFolder(rel).toLowerCase();
  if (!top) return null;
  for (const a of accounts) {
    if (a.folder && a.folder.toLowerCase() === top) return a;
  }
  return null;
}

/** Remove o prefixo da pasta da conta (caminho interno da conta). */
export function stripAccountFolder(rel: string, account: AccountEntry | null): string {
  const norm = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!account?.folder) return norm;
  const prefix = account.folder + '/';
  return norm.toLowerCase().startsWith(prefix.toLowerCase()) ? norm.slice(prefix.length) : norm;
}

/** Prefixa o caminho interno com a pasta da conta (contas novas). */
export function withAccountFolder(innerRel: string, account: AccountEntry | null): string {
  const norm = String(innerRel || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!account?.folder || isMainAccount(account.id)) return norm;
  if (norm.toLowerCase().startsWith((account.folder + '/').toLowerCase())) return norm;
  return `${account.folder}/${norm}`;
}

/** Sufixo visivel em colisao de nome: "foto.jpg" -> "foto (2).jpg". */
export function suffixedPath(rel: string, n: number): string {
  const slash = rel.lastIndexOf('/');
  const dir = slash >= 0 ? rel.slice(0, slash + 1) : '';
  const name = slash >= 0 ? rel.slice(slash + 1) : rel;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  return `${dir}${stem} (${n})${ext}`;
}

/** Id de arquivo novo com prefixo do provedor/conta. */
export function prefixedFileId(providerId: string, rawId: string): string {
  return rawId.startsWith(providerId + ':') ? rawId : `${providerId}:${rawId}`;
}
