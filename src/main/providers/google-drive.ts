// Provedor Google Drive do Merlin Driver.
//
// - OAuth desktop (Authorization Code + PKCE, redirect loopback), escopo
//   `drive.file`: o app so enxerga arquivos/pastas que ele mesmo criou.
// - Tudo vive dentro de uma pasta propria "Merlin Driver" na raiz do Drive,
//   com subpastas espelhando o relPath (ex.: "Fotos/x.jpg").
// - Upload multipart ate 5 MiB; acima disso, sessao resumivel em chunks de
//   8 MiB. Re-upload do mesmo caminho atualiza o arquivo existente.
// - Sem Electron: `openExternal` e `tokenStore` sao injetados.

import { open, stat, type FileHandle } from 'node:fs/promises';
import {
  OAuthTokenManager,
  assertOk,
  defaultFetch,
  deliverRange,
  fetchWithRetry,
  guessMimeType,
  normalizeRelPath,
  refreshAccessToken,
  runAuthorizationCodePkceFlow,
  splitRelPath,
  withAuthRetry,
} from './oauth';
import type {
  FetchFn,
  FetchInit,
  OpenExternal,
  ProviderAppConfig,
  ProviderChanges,
  ProviderQuota,
  RemoteFile,
  StorageProvider,
  TokenStore,
} from './types';

const LABEL = 'Google Drive';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const USERINFO_ENDPOINT = 'https://openidconnect.googleapis.com/v1/userinfo';
const SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'openid',
  'email',
  'profile',
];
const ROOT_FOLDER_NAME = 'Merlin Driver';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const MULTIPART_LIMIT = 5 * 1024 * 1024;
const CHUNK_SIZE = 8 * 1024 * 1024;
const FILE_FIELDS =
  'id,name,mimeType,size,modifiedTime,md5Checksum,sha256Checksum,version,trashed,parents';

interface DriveItem {
  id: string;
  name: string;
  mimeType?: string;
  size?: string;
  modifiedTime?: string;
  md5Checksum?: string;
  sha256Checksum?: string;
  version?: string;
  trashed?: boolean;
  parents?: string[];
}

function escapeQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function toRemoteFile(item: DriveItem, path: string): RemoteFile {
  const mtime = item.modifiedTime ? Math.floor(Date.parse(item.modifiedTime) / 1000) : 0;
  return {
    remoteId: item.id,
    path,
    size: Number(item.size ?? 0) || 0,
    mtime: Number.isFinite(mtime) ? mtime : 0,
    rev: item.version ?? item.md5Checksum ?? item.modifiedTime ?? '',
    sha256: item.sha256Checksum?.toLowerCase(),
    trashed: item.trashed === true,
  };
}

async function readSlice(handle: FileHandle, start: number, length: number): Promise<Buffer> {
  const buf = Buffer.alloc(length);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await handle.read(buf, offset, length - offset, start + offset);
    if (bytesRead === 0) break;
    offset += bytesRead;
  }
  return offset === length ? buf : buf.subarray(0, offset);
}

export class GoogleDriveProvider implements StorageProvider {
  readonly id: string;
  readonly label = LABEL;

  private readonly fetchFn: FetchFn;
  private readonly tokens: OAuthTokenManager;
  private rootFolderId: string | null = null;
  private folderCache = new Map<string, string>();

  constructor(
    private readonly config: ProviderAppConfig,
    tokenStore: TokenStore,
    private readonly openExternal: OpenExternal,
    fetchFn?: FetchFn,
    id = 'google-drive',
  ) {
    this.id = id;
    this.fetchFn = fetchFn ?? defaultFetch;
    this.tokens = new OAuthTokenManager(this.id, LABEL, tokenStore, (refreshToken, previous) =>
      refreshAccessToken(
        {
          tokenEndpoint: TOKEN_ENDPOINT,
          clientId: this.requireClientId(),
          clientSecret: this.config.googleClientSecret,
          fetchFn: this.fetchFn,
          serviceLabel: LABEL,
          refreshToken,
        },
        previous,
      ),
    );
  }

  // -- conexao -------------------------------------------------------------

  isConnected(): boolean {
    return this.tokens.isConnected();
  }

  accountLabel(): string {
    return this.tokens.accountLabel();
  }

  private requireClientId(): string {
    if (!this.config.googleClientId) {
      throw new Error(
        'Google Drive: falta o campo "googleClientId" em config.local.json. ' +
          'Crie um cliente OAuth do tipo "App para computador" no Google Cloud e preencha esse campo.',
      );
    }
    return this.config.googleClientId;
  }

  async connect(): Promise<void> {
    const missing: string[] = [];
    if (!this.config.googleClientId) missing.push('googleClientId');
    if (!this.config.googleClientSecret) missing.push('googleClientSecret');
    if (missing.length > 0) {
      throw new Error(
        `Google Drive: falta preencher ${missing.map((f) => `"${f}"`).join(' e ')} em config.local.json. ` +
          'Crie um cliente OAuth do tipo "App para computador" no Google Cloud Console e copie o ID e o segredo para esse arquivo.',
      );
    }
    const tokens = await runAuthorizationCodePkceFlow({
      authEndpoint: AUTH_ENDPOINT,
      tokenEndpoint: TOKEN_ENDPOINT,
      clientId: this.config.googleClientId as string,
      clientSecret: this.config.googleClientSecret,
      scopes: SCOPES,
      openExternal: this.openExternal,
      fetchFn: this.fetchFn,
      serviceLabel: LABEL,
      extraAuthParams: { access_type: 'offline', prompt: 'consent' },
      redirectPath: '/oauth2callback',
    });
    tokens.accountLabel = await this.fetchAccountLabel(tokens.accessToken).catch(
      () => tokens.accountLabel,
    );
    this.tokens.save(tokens);
    this.rootFolderId = null;
    this.folderCache.clear();
    // Garante a pasta propria ja na conexao (valida o escopo drive.file).
    await this.ensureRootFolder();
  }

  async disconnect(): Promise<void> {
    // So apaga o token local; nenhum arquivo remoto e tocado.
    this.tokens.clear();
    this.rootFolderId = null;
    this.folderCache.clear();
  }

  private async fetchAccountLabel(accessToken: string): Promise<string | undefined> {
    const res = await fetchWithRetry(this.fetchFn, USERINFO_ENDPOINT, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return undefined;
    const json = (await res.json()) as { email?: string; name?: string };
    return json.email ?? json.name;
  }

  // -- HTTP autenticado ------------------------------------------------------

  private async request(
    url: string,
    init: FetchInit = {},
    opts: { retryNetwork?: boolean } = {},
  ): Promise<Response> {
    return withAuthRetry(this.tokens, (accessToken) =>
      fetchWithRetry(
        this.fetchFn,
        url,
        {
          ...init,
          headers: { ...(init.headers ?? {}), authorization: `Bearer ${accessToken}` },
        },
        { retryNetwork: opts.retryNetwork },
      ),
    );
  }

  private async requestJson<T>(
    url: string,
    init: FetchInit,
    action: string,
  ): Promise<T> {
    const res = await this.request(url, init);
    await assertOk(res, LABEL, action);
    return (await res.json()) as T;
  }

  // -- pastas ----------------------------------------------------------------

  private async listChildren(folderId: string): Promise<DriveItem[]> {
    const items: DriveItem[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        q: `'${escapeQueryValue(folderId)}' in parents and trashed = false`,
        fields: `nextPageToken,files(${FILE_FIELDS})`,
        pageSize: '1000',
        spaces: 'drive',
      });
      if (pageToken) params.set('pageToken', pageToken);
      const json = await this.requestJson<{ files?: DriveItem[]; nextPageToken?: string }>(
        `${API}/files?${params.toString()}`,
        {},
        'listar arquivos',
      );
      items.push(...(json.files ?? []));
      pageToken = json.nextPageToken;
    } while (pageToken);
    return items;
  }

  private async findChild(
    parentId: string,
    name: string,
    kind: 'folder' | 'file',
  ): Promise<DriveItem | null> {
    const mimeClause =
      kind === 'folder'
        ? `mimeType = '${FOLDER_MIME}'`
        : `mimeType != '${FOLDER_MIME}'`;
    const params = new URLSearchParams({
      q:
        `name = '${escapeQueryValue(name)}' and '${escapeQueryValue(parentId)}' in parents ` +
        `and trashed = false and ${mimeClause}`,
      fields: `files(${FILE_FIELDS})`,
      pageSize: '10',
      spaces: 'drive',
    });
    const json = await this.requestJson<{ files?: DriveItem[] }>(
      `${API}/files?${params.toString()}`,
      {},
      'localizar arquivo',
    );
    return json.files?.[0] ?? null;
  }

  private async createFolder(parentId: string | null, name: string): Promise<string> {
    const metadata: Record<string, unknown> = { name, mimeType: FOLDER_MIME };
    if (parentId) metadata.parents = [parentId];
    const json = await this.requestJson<{ id: string }>(
      `${API}/files?fields=id`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(metadata),
      },
      'criar pasta',
    );
    return json.id;
  }

  private async ensureRootFolder(): Promise<string> {
    if (this.rootFolderId) return this.rootFolderId;
    const params = new URLSearchParams({
      q:
        `name = '${escapeQueryValue(ROOT_FOLDER_NAME)}' and mimeType = '${FOLDER_MIME}' ` +
        'and trashed = false',
      fields: `files(${FILE_FIELDS})`,
      pageSize: '10',
      spaces: 'drive',
    });
    const json = await this.requestJson<{ files?: DriveItem[] }>(
      `${API}/files?${params.toString()}`,
      {},
      'localizar a pasta do Merlin Driver',
    );
    // Prefere a pasta na raiz (sem pai conhecido ou pai "root").
    const found =
      json.files?.find((f) => !f.parents || f.parents.length === 0) ?? json.files?.[0];
    this.rootFolderId = found ? found.id : await this.createFolder(null, ROOT_FOLDER_NAME);
    this.folderCache.set('', this.rootFolderId);
    return this.rootFolderId;
  }

  /** Garante (criando se preciso) a cadeia de subpastas de `dir` e devolve o id final. */
  private async ensureFolderPath(dir: string): Promise<string> {
    const rootId = await this.ensureRootFolder();
    if (!dir) return rootId;
    const cached = this.folderCache.get(dir);
    if (cached) return cached;
    let parentId = rootId;
    let current = '';
    for (const segment of dir.split('/')) {
      current = current ? `${current}/${segment}` : segment;
      const hit = this.folderCache.get(current);
      if (hit) {
        parentId = hit;
        continue;
      }
      const existing = await this.findChild(parentId, segment, 'folder');
      parentId = existing ? existing.id : await this.createFolder(parentId, segment);
      this.folderCache.set(current, parentId);
    }
    return parentId;
  }

  // -- quota / listagem ------------------------------------------------------

  async quota(): Promise<ProviderQuota> {
    const json = await this.requestJson<{
      storageQuota?: { usage?: string; limit?: string };
    }>(`${API}/about?fields=storageQuota`, {}, 'consultar a cota de armazenamento');
    const used = Number(json.storageQuota?.usage ?? 0) || 0;
    const limit = json.storageQuota?.limit;
    return { used, total: limit === undefined ? null : Number(limit) || null };
  }

  private async traverse(): Promise<{
    files: RemoteFile[];
    folderPaths: Map<string, string>;
  }> {
    const rootId = await this.ensureRootFolder();
    const files: RemoteFile[] = [];
    const folderPaths = new Map<string, string>([[rootId, '']]);
    const queue: Array<{ id: string; path: string }> = [{ id: rootId, path: '' }];
    while (queue.length > 0) {
      const folder = queue.shift() as { id: string; path: string };
      for (const item of await this.listChildren(folder.id)) {
        const path = folder.path ? `${folder.path}/${item.name}` : item.name;
        if (item.mimeType === FOLDER_MIME) {
          folderPaths.set(item.id, path);
          this.folderCache.set(path, item.id);
          queue.push({ id: item.id, path });
        } else {
          files.push(toRemoteFile(item, path));
        }
      }
    }
    return { files, folderPaths };
  }

  async list(): Promise<RemoteFile[]> {
    const { files } = await this.traverse();
    return files;
  }

  async changesSince(cursor: string): Promise<ProviderChanges> {
    if (!cursor) {
      const json = await this.requestJson<{ startPageToken: string }>(
        `${API}/changes/startPageToken`,
        {},
        'iniciar o acompanhamento de mudancas',
      );
      return { cursor: json.startPageToken, files: [], deletedRemoteIds: [] };
    }

    const files: RemoteFile[] = [];
    const deletedRemoteIds: string[] = [];
    let pageToken: string | undefined = cursor;
    let newCursor = cursor;
    let folderPaths: Map<string, string> | null = null;

    while (pageToken) {
      const params = new URLSearchParams({
        pageToken,
        fields:
          `nextPageToken,newStartPageToken,changes(fileId,removed,file(${FILE_FIELDS}))`,
        spaces: 'drive',
        includeRemoved: 'true',
        pageSize: '1000',
      });
      const res = await this.request(`${API}/changes?${params.toString()}`);
      if (res.status === 400 || res.status === 410) {
        // Cursor vencido/invalido: pega um token novo e devolve a lista completa.
        await res.text().catch(() => '');
        const fresh = await this.changesSince('');
        const all = await this.list();
        return { cursor: fresh.cursor, files: all, deletedRemoteIds: [] };
      }
      await assertOk(res, LABEL, 'consultar mudancas');
      const json = (await res.json()) as {
        nextPageToken?: string;
        newStartPageToken?: string;
        changes?: Array<{ fileId: string; removed?: boolean; file?: DriveItem }>;
      };
      for (const change of json.changes ?? []) {
        const file = change.file;
        if (change.removed || !file || file.trashed) {
          deletedRemoteIds.push(change.fileId);
          continue;
        }
        if (file.mimeType === FOLDER_MIME) continue;
        if (!folderPaths) folderPaths = (await this.traverse()).folderPaths;
        const parentId = file.parents?.[0];
        const parentPath = parentId !== undefined ? folderPaths.get(parentId) : undefined;
        if (parentPath === undefined) {
          // Saiu da pasta do Merlin (ou nunca esteve nela): trata como removido.
          deletedRemoteIds.push(change.fileId);
          continue;
        }
        const path = parentPath ? `${parentPath}/${file.name}` : file.name;
        files.push(toRemoteFile(file, path));
      }
      if (json.newStartPageToken) newCursor = json.newStartPageToken;
      pageToken = json.nextPageToken;
    }
    return { cursor: newCursor, files, deletedRemoteIds };
  }

  // -- upload ----------------------------------------------------------------

  async upload(
    absPath: string,
    relPath: string,
    onProgress?: (done: number, total: number) => void,
  ): Promise<RemoteFile> {
    const normalized = normalizeRelPath(relPath);
    const { dir, name } = splitRelPath(normalized);
    if (!name) throw new Error(`Google Drive: caminho de destino invalido: "${relPath}".`);
    const info = await stat(absPath);
    const total = info.size;
    const parentId = await this.ensureFolderPath(dir);
    const existing = await this.findChild(parentId, name, 'file');
    const mimeType = guessMimeType(name);
    onProgress?.(0, total);

    const handle = await open(absPath, 'r');
    try {
      const item =
        total <= MULTIPART_LIMIT
          ? await this.uploadMultipart(handle, total, name, parentId, mimeType, existing?.id)
          : await this.uploadResumable(
              handle, total, name, parentId, mimeType, existing?.id, onProgress,
            );
      onProgress?.(total, total);
      return toRemoteFile(item, normalized);
    } finally {
      await handle.close();
    }
  }

  private async uploadMultipart(
    handle: FileHandle,
    total: number,
    name: string,
    parentId: string,
    mimeType: string,
    existingId?: string,
  ): Promise<DriveItem> {
    const content = await readSlice(handle, 0, total);
    const boundary = `merlin-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const metadata: Record<string, unknown> = { name, mimeType };
    if (!existingId) metadata.parents = [parentId];
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n` +
          `${JSON.stringify(metadata)}\r\n--${boundary}\r\ncontent-type: ${mimeType}\r\n\r\n`,
      ),
      content,
      Buffer.from(`\r\n--${boundary}--`),
    ]);
    const url = existingId
      ? `${UPLOAD_API}/files/${encodeURIComponent(existingId)}?uploadType=multipart&fields=${FILE_FIELDS}`
      : `${UPLOAD_API}/files?uploadType=multipart&fields=${FILE_FIELDS}`;
    const res = await this.request(url, {
      method: existingId ? 'PATCH' : 'POST',
      headers: { 'content-type': `multipart/related; boundary=${boundary}` },
      body,
    });
    await assertOk(res, LABEL, 'enviar arquivo');
    return (await res.json()) as DriveItem;
  }

  private async uploadResumable(
    handle: FileHandle,
    total: number,
    name: string,
    parentId: string,
    mimeType: string,
    existingId: string | undefined,
    onProgress?: (done: number, total: number) => void,
  ): Promise<DriveItem> {
    const metadata: Record<string, unknown> = { name, mimeType };
    if (!existingId) metadata.parents = [parentId];
    const initUrl = existingId
      ? `${UPLOAD_API}/files/${encodeURIComponent(existingId)}?uploadType=resumable&fields=${FILE_FIELDS}`
      : `${UPLOAD_API}/files?uploadType=resumable&fields=${FILE_FIELDS}`;
    const initRes = await this.request(initUrl, {
      method: existingId ? 'PATCH' : 'POST',
      headers: {
        'content-type': 'application/json',
        'x-upload-content-type': mimeType,
        'x-upload-content-length': String(total),
      },
      body: JSON.stringify(metadata),
    });
    await assertOk(initRes, LABEL, 'iniciar o envio do arquivo');
    const sessionUrl = initRes.headers.get('location');
    if (!sessionUrl) {
      throw new Error('Google Drive: o servico nao devolveu a sessao de envio resumivel.');
    }

    let offset = 0;
    while (offset < total) {
      const length = Math.min(CHUNK_SIZE, total - offset);
      const chunk = await readSlice(handle, offset, length);
      const res = await fetchWithRetry(
        this.fetchFn,
        sessionUrl,
        {
          method: 'PUT',
          headers: {
            'content-length': String(chunk.length),
            'content-range': `bytes ${offset}-${offset + chunk.length - 1}/${total}`,
          },
          body: chunk,
        },
        { retryNetwork: true },
      );
      if (res.status === 200 || res.status === 201) {
        onProgress?.(total, total);
        return (await res.json()) as DriveItem;
      }
      if (res.status === 308) {
        // Resume Incomplete: o cabecalho Range diz ate onde o servidor guardou.
        const range = res.headers.get('range');
        await res.text().catch(() => '');
        const match = range ? /bytes=0-(\d+)/.exec(range) : null;
        offset = match ? Number(match[1]) + 1 : offset + chunk.length;
        onProgress?.(Math.min(offset, total), total);
        continue;
      }
      await assertOk(res, LABEL, 'enviar arquivo');
      throw new Error('Google Drive: resposta inesperada durante o envio do arquivo.');
    }
    throw new Error('Google Drive: o envio terminou sem confirmacao do servico.');
  }

  // -- download / operacoes ----------------------------------------------------

  async downloadRange(
    remoteId: string,
    start: number,
    length: number,
    onChunk: (piece: Buffer) => Promise<boolean | void> | boolean | void,
  ): Promise<void> {
    if (length <= 0) return;
    const res = await this.request(
      `${API}/files/${encodeURIComponent(remoteId)}?alt=media`,
      { headers: { range: `bytes=${start}-${start + length - 1}` } },
      { retryNetwork: false },
    );
    await assertOk(res, LABEL, 'baixar arquivo');
    await deliverRange(res, start, length, onChunk);
  }

  async rename(remoteId: string, newName: string, _relPath: string): Promise<void> {
    const res = await this.request(`${API}/files/${encodeURIComponent(remoteId)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: newName }),
    });
    await assertOk(res, LABEL, 'renomear arquivo');
    await res.text().catch(() => '');
  }

  async trash(remoteId: string): Promise<void> {
    const res = await this.request(`${API}/files/${encodeURIComponent(remoteId)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    });
    await assertOk(res, LABEL, 'mover arquivo para a lixeira');
    await res.text().catch(() => '');
  }

  async restore(remoteId: string, relPath: string): Promise<void> {
    const { dir } = splitRelPath(normalizeRelPath(relPath));
    const destFolderId = await this.ensureFolderPath(dir);
    const current = await this.requestJson<DriveItem>(
      `${API}/files/${encodeURIComponent(remoteId)}?fields=${FILE_FIELDS}`,
      {},
      'localizar arquivo na lixeira',
    );
    const params = new URLSearchParams();
    const oldParents = current.parents ?? [];
    if (!oldParents.includes(destFolderId)) {
      params.set('addParents', destFolderId);
      if (oldParents.length > 0) params.set('removeParents', oldParents.join(','));
    }
    const query = params.toString();
    const res = await this.request(
      `${API}/files/${encodeURIComponent(remoteId)}${query ? `?${query}` : ''}`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ trashed: false }),
      },
    );
    await assertOk(res, LABEL, 'restaurar arquivo da lixeira');
    await res.text().catch(() => '');
  }

  async deletePermanent(remoteId: string): Promise<void> {
    const res = await this.request(`${API}/files/${encodeURIComponent(remoteId)}`, {
      method: 'DELETE',
    });
    if (res.status === 404) {
      await res.text().catch(() => '');
      return; // ja nao existe: objetivo alcancado
    }
    await assertOk(res, LABEL, 'excluir arquivo definitivamente');
    await res.text().catch(() => '');
  }
}
