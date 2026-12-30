// OAuth 2.0 Authorization Code + PKCE com redirect loopback, refresh de
// token e utilidades HTTP compartilhadas pelos provedores externos.
//
// Nada aqui importa Electron: abrir o navegador e responsabilidade de quem
// injeta `openExternal`, e persistir tokens e do `TokenStore` injetado.
// Usa apenas fetch nativo e modulos do Node.

import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { FetchFn, FetchInit, OpenExternal, ProviderTokens, TokenStore } from './types';

// ---------------------------------------------------------------------------
// PKCE (RFC 7636)
// ---------------------------------------------------------------------------

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Gera um code_verifier aleatorio (43+ caracteres, charset da RFC 7636). */
export function generateCodeVerifier(): string {
  return base64Url(randomBytes(48));
}

/** code_challenge S256 = base64url(sha256(verifier)). */
export function computeCodeChallenge(verifier: string): string {
  return base64Url(createHash('sha256').update(verifier, 'ascii').digest());
}

export interface PkcePair {
  verifier: string;
  challenge: string;
  method: 'S256';
}

export function createPkcePair(): PkcePair {
  const verifier = generateCodeVerifier();
  return { verifier, challenge: computeCodeChallenge(verifier), method: 'S256' };
}

export function generateState(): string {
  return base64Url(randomBytes(24));
}

// ---------------------------------------------------------------------------
// HTTP: retry com backoff, erros em pt-BR sem vazar token
// ---------------------------------------------------------------------------

export const defaultFetch: FetchFn = (url, init) =>
  globalThis.fetch(url, init as RequestInit);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfter(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const when = Date.parse(header);
  if (!Number.isNaN(when)) return Math.max(0, when - Date.now());
  return null;
}

export interface RetryOptions {
  /** Tentativas extras alem da primeira (padrao 3). */
  retries?: number;
  /** Repetir tambem quando o fetch lanca (rede). So p/ operacoes idempotentes. */
  retryNetwork?: boolean;
  /** Teto do atraso entre tentativas, em ms (padrao 60s). */
  maxDelayMs?: number;
}

/**
 * Fetch com retry em 429/5xx, respeitando `Retry-After` e com backoff
 * exponencial + jitter quando o cabecalho nao vem.
 */
export async function fetchWithRetry(
  fetchFn: FetchFn,
  url: string,
  init: FetchInit = {},
  opts: RetryOptions = {},
): Promise<Response> {
  const retries = opts.retries ?? 3;
  const maxDelay = opts.maxDelayMs ?? 60_000;
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    let res: Response;
    try {
      res = await fetchFn(url, init);
    } catch (err) {
      lastError = err;
      if (!opts.retryNetwork || attempt === retries) throw err;
      await sleep(Math.min(maxDelay, 500 * 2 ** attempt + Math.random() * 250));
      continue;
    }
    const retryable = res.status === 429 || (res.status >= 500 && res.status <= 599);
    if (!retryable || attempt === retries) return res;
    const retryAfter = parseRetryAfter(res.headers.get('retry-after'));
    // Consome o corpo para liberar a conexao antes de repetir.
    await res.text().catch(() => '');
    const backoff = 500 * 2 ** attempt + Math.random() * 250;
    await sleep(Math.min(maxDelay, retryAfter ?? backoff));
  }
  throw lastError instanceof Error ? lastError : new Error('Falha de rede inesperada.');
}

/** Remove qualquer coisa parecida com token de uma mensagem de erro. */
export function sanitizeErrorDetail(detail: string): string {
  return detail
    .replace(/Bearer\s+[A-Za-z0-9._\-~+/=]+/gi, 'Bearer [oculto]')
    .replace(/"(access_token|refresh_token|id_token)"\s*:\s*"[^"]*"/gi, '"$1":"[oculto]"')
    .slice(0, 300)
    .trim();
}

async function readErrorDetail(res: Response): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return '';
    try {
      const json = JSON.parse(text) as Record<string, unknown>;
      const err = json.error as Record<string, unknown> | string | undefined;
      const candidates = [
        typeof err === 'object' && err ? err.message : undefined,
        json.error_description,
        typeof err === 'string' ? err : undefined,
        json.message,
      ];
      for (const c of candidates) {
        if (typeof c === 'string' && c.trim()) return sanitizeErrorDetail(c);
      }
    } catch {
      /* corpo nao era JSON */
    }
    return sanitizeErrorDetail(text);
  } catch {
    return '';
  }
}

/**
 * Lanca erro em pt-BR se a resposta nao for de sucesso.
 * `serviceLabel` ex.: "Google Drive"; `action` ex.: "listar arquivos".
 */
export async function assertOk(
  res: Response,
  serviceLabel: string,
  action: string,
): Promise<Response> {
  if (res.ok || res.status === 206) return res;
  const detail = await readErrorDetail(res);
  const suffix = detail ? `: ${detail}` : '';
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      `${serviceLabel}: sem autorizacao para ${action} (HTTP ${res.status})${suffix}. ` +
        'Reconecte a conta nas configuracoes.',
    );
  }
  if (res.status === 404) {
    throw new Error(`${serviceLabel}: nao encontrado ao ${action} (HTTP 404)${suffix}.`);
  }
  if (res.status === 429) {
    throw new Error(
      `${serviceLabel}: limite de requisicoes atingido ao ${action} (HTTP 429)${suffix}. ` +
        'Tente de novo em alguns minutos.',
    );
  }
  throw new Error(`${serviceLabel}: falha ao ${action} (HTTP ${res.status})${suffix}.`);
}

// ---------------------------------------------------------------------------
// Entrega de download por faixa (Range)
// ---------------------------------------------------------------------------

/**
 * Entrega o corpo de `res` recortado para [start, start+length).
 * Se o servidor respondeu 206, o corpo ja e a faixa pedida; se respondeu 200
 * (ignorou o Range), os primeiros `start` bytes sao descartados aqui.
 * Para na hora se `onChunk` retornar `false`.
 */
export async function deliverRange(
  res: Response,
  start: number,
  length: number,
  onChunk: (piece: Buffer) => Promise<boolean | void> | boolean | void,
): Promise<void> {
  if (length <= 0) return;
  let toSkip = res.status === 206 ? 0 : start;
  let remaining = length;

  const feed = async (chunk: Buffer): Promise<boolean> => {
    let piece = chunk;
    if (toSkip > 0) {
      if (piece.length <= toSkip) {
        toSkip -= piece.length;
        return true;
      }
      piece = piece.subarray(toSkip);
      toSkip = 0;
    }
    if (piece.length > remaining) piece = piece.subarray(0, remaining);
    if (piece.length === 0) return remaining > 0;
    remaining -= piece.length;
    const keepGoing = await onChunk(Buffer.from(piece));
    return keepGoing !== false && remaining > 0;
  };

  const body = res.body as ReadableStream<Uint8Array> | null;
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.length > 0) {
          if (!(await feed(Buffer.from(value)))) {
            await reader.cancel().catch(() => undefined);
            break;
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  } else {
    const buf = Buffer.from(await res.arrayBuffer());
    await feed(buf);
  }
}

// ---------------------------------------------------------------------------
// Caminhos relativos
// ---------------------------------------------------------------------------

/** Normaliza um relPath: barras '/', sem barra inicial/final, sem '.'/'..'. */
export function normalizeRelPath(relPath: string): string {
  const parts = relPath
    .replace(/\\/g, '/')
    .split('/')
    .filter((p) => p !== '' && p !== '.');
  if (parts.some((p) => p === '..')) {
    throw new Error(`Caminho invalido: "${relPath}" nao pode conter "..".`);
  }
  return parts.join('/');
}

export function splitRelPath(relPath: string): { dir: string; name: string } {
  const normalized = normalizeRelPath(relPath);
  const idx = normalized.lastIndexOf('/');
  if (idx === -1) return { dir: '', name: normalized };
  return { dir: normalized.slice(0, idx), name: normalized.slice(idx + 1) };
}

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp',
  '.mp4': 'video/mp4', '.mkv': 'video/x-matroska', '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown',
  '.json': 'application/json', '.zip': 'application/zip',
};

export function guessMimeType(name: string): string {
  const idx = name.lastIndexOf('.');
  if (idx === -1) return 'application/octet-stream';
  return MIME_BY_EXT[name.slice(idx).toLowerCase()] ?? 'application/octet-stream';
}

// ---------------------------------------------------------------------------
// Listener loopback para receber o code do OAuth
// ---------------------------------------------------------------------------

export interface LoopbackListener {
  redirectUri: string;
  waitForCode(expectedState: string, timeoutMs?: number): Promise<string>;
  close(): void;
}

const CALLBACK_HTML = (ok: boolean, message: string): string =>
  '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' +
  '<title>Merlin Driver</title></head><body style="font-family:sans-serif;' +
  'text-align:center;padding:3rem"><h1>Merlin Driver</h1><p>' +
  (ok
    ? 'Conta conectada com sucesso. Pode fechar esta aba e voltar ao aplicativo.'
    : `Nao foi possivel conectar: ${message} Feche esta aba e tente de novo no aplicativo.`) +
  '</p></body></html>';

/**
 * Sobe um servidor HTTP temporario em 127.0.0.1 numa porta livre para receber
 * o redirect do OAuth. `host` permite usar "localhost" quando o servico
 * exige esse nome e `path` o caminho do redirect ("/" ou "/oauth2callback").
 */
export function startLoopbackListener(
  opts: { host?: string; path?: string } = {},
): Promise<LoopbackListener> {
  const host = opts.host ?? '127.0.0.1';
  const path = opts.path ?? '/oauth2callback';
  return new Promise((resolve, reject) => {
    let settle: ((code: string) => void) | null = null;
    let fail: ((err: Error) => void) | null = null;
    let expectedState = '';
    let timer: NodeJS.Timeout | null = null;

    const server: Server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', `http://${host}`);
      if (url.pathname !== path) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Nao encontrado.');
        return;
      }
      const error = url.searchParams.get('error');
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      const finish = (ok: boolean, message: string, err?: Error): void => {
        res.writeHead(ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8' });
        res.end(CALLBACK_HTML(ok, message));
        if (timer) clearTimeout(timer);
        server.close();
        if (err) fail?.(err);
        else if (code) settle?.(code);
      };
      if (error) {
        const desc = url.searchParams.get('error_description') ?? error;
        finish(false, sanitizeErrorDetail(desc), new Error(`Login cancelado ou negado: ${sanitizeErrorDetail(desc)}`));
      } else if (!code) {
        finish(false, 'resposta sem codigo de autorizacao.', new Error('O servico nao devolveu o codigo de autorizacao.'));
      } else if (expectedState && state !== expectedState) {
        finish(false, 'resposta de login invalida (state nao confere).', new Error('Resposta de login invalida (state nao confere). Tente conectar de novo.'));
      } else {
        finish(true, '');
      }
    });

    server.on('error', reject);
    // Sem host fixo: escuta em todas as interfaces locais (IPv4+IPv6), para o
    // redirect funcionar tanto com 127.0.0.1 quanto com localhost.
    server.listen(0, () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Nao foi possivel abrir a porta local para o login.'));
        return;
      }
      resolve({
        redirectUri: `http://${host}:${address.port}${path}`,
        waitForCode(state: string, timeoutMs = 5 * 60_000): Promise<string> {
          expectedState = state;
          return new Promise<string>((res2, rej2) => {
            settle = res2;
            fail = rej2;
            timer = setTimeout(() => {
              server.close();
              rej2(new Error('Tempo esgotado aguardando o login no navegador. Tente conectar de novo.'));
            }, timeoutMs);
          });
        },
        close(): void {
          if (timer) clearTimeout(timer);
          server.close();
        },
      });
    });
  });
}

// ---------------------------------------------------------------------------
// Troca de code / refresh no token endpoint
// ---------------------------------------------------------------------------

export interface TokenEndpointOptions {
  tokenEndpoint: string;
  clientId: string;
  clientSecret?: string;
  fetchFn?: FetchFn;
  serviceLabel: string;
}

interface TokenResponseJson {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
}

function parseTokenResponse(json: TokenResponseJson, previous?: ProviderTokens): ProviderTokens {
  if (!json.access_token) {
    throw new Error('O servico nao devolveu um token de acesso. Tente conectar de novo.');
  }
  const expiresIn = typeof json.expires_in === 'number' ? json.expires_in : 3600;
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? previous?.refreshToken,
    expiresAt: Date.now() + expiresIn * 1000,
    accountLabel: previous?.accountLabel,
  };
}

async function postTokenForm(
  opts: TokenEndpointOptions,
  form: Record<string, string>,
  action: string,
  previous?: ProviderTokens,
): Promise<ProviderTokens> {
  const fetchFn = opts.fetchFn ?? defaultFetch;
  const body = new URLSearchParams(form);
  if (opts.clientSecret) body.set('client_secret', opts.clientSecret);
  const res = await fetchWithRetry(fetchFn, opts.tokenEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  await assertOk(res, opts.serviceLabel, action);
  const json = (await res.json()) as TokenResponseJson;
  return parseTokenResponse(json, previous);
}

export function exchangeCodeForTokens(
  opts: TokenEndpointOptions & { code: string; codeVerifier: string; redirectUri: string },
): Promise<ProviderTokens> {
  return postTokenForm(
    opts,
    {
      grant_type: 'authorization_code',
      client_id: opts.clientId,
      code: opts.code,
      code_verifier: opts.codeVerifier,
      redirect_uri: opts.redirectUri,
    },
    'concluir o login',
  );
}

export function refreshAccessToken(
  opts: TokenEndpointOptions & { refreshToken: string; scope?: string },
  previous?: ProviderTokens,
): Promise<ProviderTokens> {
  const form: Record<string, string> = {
    grant_type: 'refresh_token',
    client_id: opts.clientId,
    refresh_token: opts.refreshToken,
  };
  if (opts.scope) form.scope = opts.scope;
  return postTokenForm(opts, form, 'renovar o acesso', previous);
}

// ---------------------------------------------------------------------------
// Fluxo completo Authorization Code + PKCE
// ---------------------------------------------------------------------------

export interface AuthorizationFlowOptions extends TokenEndpointOptions {
  authEndpoint: string;
  scopes: string[];
  openExternal: OpenExternal;
  /** Parametros extras da URL de autorizacao (ex.: access_type=offline). */
  extraAuthParams?: Record<string, string>;
  redirectHost?: string;
  redirectPath?: string;
  timeoutMs?: number;
}

export async function runAuthorizationCodePkceFlow(
  opts: AuthorizationFlowOptions,
): Promise<ProviderTokens> {
  const pkce = createPkcePair();
  const state = generateState();
  const listener = await startLoopbackListener({
    host: opts.redirectHost,
    path: opts.redirectPath,
  });
  try {
    const authUrl = new URL(opts.authEndpoint);
    authUrl.searchParams.set('client_id', opts.clientId);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('redirect_uri', listener.redirectUri);
    authUrl.searchParams.set('scope', opts.scopes.join(' '));
    authUrl.searchParams.set('code_challenge', pkce.challenge);
    authUrl.searchParams.set('code_challenge_method', pkce.method);
    authUrl.searchParams.set('state', state);
    for (const [k, v] of Object.entries(opts.extraAuthParams ?? {})) {
      authUrl.searchParams.set(k, v);
    }
    const codePromise = listener.waitForCode(state, opts.timeoutMs);
    // Evita unhandled rejection se openExternal falhar antes do await abaixo.
    codePromise.catch(() => undefined);
    await opts.openExternal(authUrl.toString());
    const code = await codePromise;
    return await exchangeCodeForTokens({
      ...opts,
      code,
      codeVerifier: pkce.verifier,
      redirectUri: listener.redirectUri,
    });
  } finally {
    listener.close();
  }
}

// ---------------------------------------------------------------------------
// Gerenciador de tokens: leitura, expiracao e refresh coalescido
// ---------------------------------------------------------------------------

export class OAuthTokenManager {
  private refreshing: Promise<ProviderTokens> | null = null;

  constructor(
    private readonly providerId: string,
    private readonly serviceLabel: string,
    private readonly store: TokenStore,
    private readonly doRefresh: (refreshToken: string, previous: ProviderTokens) => Promise<ProviderTokens>,
  ) {}

  tokens(): ProviderTokens | null {
    return this.store.load(this.providerId);
  }

  isConnected(): boolean {
    const t = this.tokens();
    return !!t && !!t.accessToken;
  }

  accountLabel(): string {
    return this.tokens()?.accountLabel ?? '';
  }

  save(tokens: ProviderTokens): void {
    this.store.save(this.providerId, tokens);
  }

  clear(): void {
    this.store.clear(this.providerId);
  }

  /** Access token valido; renova antes se estiver expirado (margem de 60s). */
  async accessToken(): Promise<string> {
    const t = this.tokens();
    if (!t || !t.accessToken) {
      throw new Error(
        `${this.serviceLabel}: conta nao conectada. Conecte nas configuracoes antes de usar.`,
      );
    }
    if (t.expiresAt - Date.now() > 60_000) return t.accessToken;
    if (!t.refreshToken) {
      throw new Error(
        `${this.serviceLabel}: o acesso expirou e nao ha token de renovacao. Reconecte a conta.`,
      );
    }
    const renewed = await this.refresh();
    return renewed.accessToken;
  }

  /** Forca a renovacao usando o refresh token salvo (chamadas simultaneas dividem a mesma). */
  refresh(): Promise<ProviderTokens> {
    if (this.refreshing) return this.refreshing;
    const t = this.tokens();
    if (!t?.refreshToken) {
      return Promise.reject(
        new Error(`${this.serviceLabel}: sem token de renovacao. Reconecte a conta.`),
      );
    }
    const refreshToken = t.refreshToken;
    this.refreshing = this.doRefresh(refreshToken, t)
      .then((renewed) => {
        const merged: ProviderTokens = {
          ...renewed,
          refreshToken: renewed.refreshToken ?? refreshToken,
          accountLabel: renewed.accountLabel ?? t.accountLabel,
        };
        this.save(merged);
        return merged;
      })
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }
}

/**
 * Executa `makeRequest(accessToken)` e, se vier 401, renova o token uma vez
 * e repete. `makeRequest` deve ser repetivel (corpo ja materializado).
 */
export async function withAuthRetry(
  manager: OAuthTokenManager,
  makeRequest: (accessToken: string) => Promise<Response>,
): Promise<Response> {
  const token = await manager.accessToken();
  const res = await makeRequest(token);
  if (res.status !== 401) return res;
  await res.text().catch(() => '');
  const renewed = await manager.refresh();
  return makeRequest(renewed.accessToken);
}
