// Interface comum dos provedores externos de armazenamento do Merlin Driver.
//
// Este modulo e propositalmente livre de Electron: quem integra injeta
// `openExternal` (abrir o navegador do sistema) e um `TokenStore` (persistencia
// local dos tokens). Assim os provedores rodam e sao testados fora do Electron.
//
// Convencoes:
// - `relPath`/`path` usam sempre '/' como separador e sao relativos a pasta
//   propria do Merlin Driver dentro de cada servico (ex.: "Fotos/x.jpg").
// - `mtime` e em segundos desde a epoch Unix.
// - `rev` e o identificador de revisao do servico (etag/md5/versionTag/cTag).

export interface ProviderTokens {
  accessToken: string;
  refreshToken?: string;
  /** Epoch em milissegundos em que o access token expira. */
  expiresAt: number;
  accountLabel?: string;
}

export interface TokenStore {
  load(id: string): ProviderTokens | null;
  save(id: string, t: ProviderTokens): void;
  clear(id: string): void;
}

export interface ProviderQuota {
  used: number;
  /** `null` quando o servico nao informa um limite (plano ilimitado). */
  total: number | null;
}

export interface RemoteFile {
  remoteId: string;
  path: string;
  size: number;
  /** Segundos desde a epoch Unix. */
  mtime: number;
  rev: string;
  sha256?: string;
  trashed?: boolean;
}

export interface ProviderChanges {
  /** Cursor opaco para a proxima chamada a `changesSince`. */
  cursor: string;
  files: RemoteFile[];
  deletedRemoteIds: string[];
}

export interface StorageProvider {
  readonly id: string;
  readonly label: string;
  isConnected(): boolean;
  accountLabel(): string;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  quota(): Promise<ProviderQuota>;
  list(): Promise<RemoteFile[]>;
  changesSince(cursor: string): Promise<ProviderChanges>;
  upload(
    absPath: string,
    relPath: string,
    onProgress?: (done: number, total: number) => void,
  ): Promise<RemoteFile>;
  /**
   * Entrega o trecho [start, start+length) do arquivo remoto em pedacos.
   * Se `onChunk` retornar `false`, a entrega para imediatamente.
   */
  downloadRange(
    remoteId: string,
    start: number,
    length: number,
    onChunk: (piece: Buffer) => Promise<boolean | void> | boolean | void,
  ): Promise<void>;
  rename(remoteId: string, newName: string, relPath: string): Promise<void>;
  trash(remoteId: string): Promise<void>;
  restore(remoteId: string, relPath: string): Promise<void>;
  deletePermanent(remoteId: string): Promise<void>;
}

export interface ProviderAppConfig {
  googleClientId?: string;
  googleClientSecret?: string;
}

export type OpenExternal = (url: string) => Promise<void>;

/** Init minimo aceito pelos provedores (corpo pode ser Buffer). */
export interface FetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Buffer | Uint8Array | null;
  redirect?: 'follow' | 'manual' | 'error';
}

/** Assinatura de fetch injetavel (padrao: fetch nativo do Node/Electron). */
export type FetchFn = (url: string, init?: FetchInit) => Promise<Response>;
