// Cache local (SQLite via node:sqlite, embutido no Node 24 do Electron 45).
// O canal do Telegram e a fonte da verdade; este banco e reconstruivel.
const { DatabaseSync } = require('node:sqlite');
import { copyFileSync, existsSync } from 'node:fs';
import { suffixedPath } from './accounts';

export interface FileRow {
  id: string;
  path: string;
  size: number;
  sha256: string;
  mtime: number;
  parts: number;
  complete: number;
  headMsgId: number;
  provider: string;
  remoteId: string;
  remoteRev: string;
  trashed: number;
}

export interface PartRow {
  fileId: string;
  idx: number;
  size: number;
  sha256: string;
  msgId: number;
  docId: string;
  accessHash: string;
  fileRef: string;
  dcId: number;
  kind: 'doc' | 'photo';
  thumb: string;
  src: 'main' | 'idx';
}

export interface HeadInput {
  id: string;
  path: string;
  provider?: string;
  size: number;
  sha256: string;
  mtime: number;
  parts: number;
  headMsgId: number;
}

export interface PartInput {
  fileId: string;
  idx: number;
  size: number;
  sha256: string;
  msgId: number;
  docId: string;
  accessHash: string;
  fileRef: string;
  dcId: number;
  kind?: 'doc' | 'photo';
  thumb?: string;
  src?: 'main' | 'idx';
}

export class IndexDb {
  private db: any;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS files (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL,
        size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        mtime INTEGER NOT NULL,
        parts INTEGER NOT NULL,
        complete INTEGER NOT NULL DEFAULT 0,
        head_msg_id INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS parts (
        file_id TEXT NOT NULL,
        idx INTEGER NOT NULL,
        size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        msg_id INTEGER NOT NULL,
        doc_id TEXT NOT NULL,
        access_hash TEXT NOT NULL,
        file_ref TEXT NOT NULL,
        dc_id INTEGER NOT NULL,
        kind TEXT NOT NULL DEFAULT 'doc',
        thumb TEXT NOT NULL DEFAULT '',
        src TEXT NOT NULL DEFAULT 'main',
        PRIMARY KEY (file_id, idx)
      );
    `);
    // migracao de bancos criados na v1.1 (sem kind/thumb/src)
    const cols = new Set<string>(this.db.prepare('PRAGMA table_info(parts)').all().map((r: any) => String(r.name)));
    if (!cols.has('kind')) this.db.exec("ALTER TABLE parts ADD COLUMN kind TEXT NOT NULL DEFAULT 'doc'");
    if (!cols.has('thumb')) this.db.exec("ALTER TABLE parts ADD COLUMN thumb TEXT NOT NULL DEFAULT ''");
    if (!cols.has('src')) this.db.exec("ALTER TABLE parts ADD COLUMN src TEXT NOT NULL DEFAULT 'main'");
    // provedores externos (Google Drive e futuros): arquivos antigos sao Telegram
    const fcols = new Set<string>(this.db.prepare('PRAGMA table_info(files)').all().map((r: any) => String(r.name)));
    if (!fcols.has('provider')) this.db.exec("ALTER TABLE files ADD COLUMN provider TEXT NOT NULL DEFAULT 'telegram'");
    if (!fcols.has('remote_id')) this.db.exec("ALTER TABLE files ADD COLUMN remote_id TEXT NOT NULL DEFAULT ''");
    if (!fcols.has('remote_rev')) this.db.exec("ALTER TABLE files ADD COLUMN remote_rev TEXT NOT NULL DEFAULT ''");
    if (!fcols.has('trashed')) this.db.exec('ALTER TABLE files ADD COLUMN trashed INTEGER NOT NULL DEFAULT 0');
    // OneDrive foi removido na v1.3.3: limpa registros orfaos do indice
    // (nenhum usuario real chegou a ter arquivos dele; nada remoto e tocado).
    this.db.exec("DELETE FROM files WHERE provider = 'onedrive'");
    this.migrateProviderPathUnique(file);
  }

  // Multi-contas (v1.4.0): unicidade passa de path global para (provider, path).
  // Backup do arquivo ANTES (index.db.bak-1.3.4, uma vez) e idempotente:
  // se a tabela ja tem UNIQUE(provider, path), nada acontece.
  private migrateProviderPathUnique(file: string): void {
    const row = this.db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='files'").get();
    const sql = String(row?.sql || '');
    if (/UNIQUE\s*\(\s*provider\s*,\s*path\s*\)/i.test(sql)) return;
    if (!/path\s+TEXT\s+UNIQUE/i.test(sql) && sql) {
      // tabela nova ja criada sem unique global: garante o indice composto
      this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS files_provider_path ON files(provider, path)');
      return;
    }
    try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* ignora */ }
    const bak = file + '.bak-1.3.4';
    if (file !== ':memory:' && existsSync(file) && !existsSync(bak)) {
      try { copyFileSync(file, bak); } catch { /* melhor esforco: migracao segue */ }
    }
    this.db.exec(`
      BEGIN;
      CREATE TABLE files_new (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL,
        size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        mtime INTEGER NOT NULL,
        parts INTEGER NOT NULL,
        complete INTEGER NOT NULL DEFAULT 0,
        head_msg_id INTEGER NOT NULL DEFAULT 0,
        provider TEXT NOT NULL DEFAULT 'telegram',
        remote_id TEXT NOT NULL DEFAULT '',
        remote_rev TEXT NOT NULL DEFAULT '',
        trashed INTEGER NOT NULL DEFAULT 0,
        UNIQUE(provider, path)
      );
      INSERT OR IGNORE INTO files_new (id, path, size, sha256, mtime, parts, complete, head_msg_id, provider, remote_id, remote_rev, trashed)
        SELECT id, path, size, sha256, mtime, parts, complete, head_msg_id, provider, remote_id, remote_rev, trashed FROM files;
      DROP TABLE files;
      ALTER TABLE files_new RENAME TO files;
      COMMIT;
    `);
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      // ignora
    }
  }

  getMeta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
    return row ? String(row.value) : null;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  private isComplete(fileId: string, parts: number): boolean {
    const row = this.db.prepare('SELECT COUNT(*) AS c FROM parts WHERE file_id = ? AND idx >= 0 AND idx < ?').get(fileId, parts);
    return row && Number(row.c) === parts;
  }

  upsertPart(p: PartInput): void {
    this.db
      .prepare(
        `INSERT INTO parts (file_id, idx, size, sha256, msg_id, doc_id, access_hash, file_ref, dc_id, kind, thumb, src)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(file_id, idx) DO UPDATE SET
           size = excluded.size, sha256 = excluded.sha256, msg_id = excluded.msg_id,
           doc_id = excluded.doc_id, access_hash = excluded.access_hash,
           file_ref = excluded.file_ref, dc_id = excluded.dc_id,
           kind = excluded.kind, thumb = excluded.thumb, src = excluded.src`,
      )
      .run(p.fileId, p.idx, p.size, p.sha256, p.msgId, p.docId, p.accessHash, p.fileRef, p.dcId, p.kind || 'doc', p.thumb || '', p.src || 'main');
    const f = this.db.prepare('SELECT parts FROM files WHERE id = ?').get(p.fileId);
    if (f && this.isComplete(p.fileId, Number(f.parts))) {
      this.db.prepare('UPDATE files SET complete = 1 WHERE id = ?').run(p.fileId);
    }
  }

  // Insere/atualiza o cabecalho dentro da conta/provedor. Colisao de caminho
  // na MESMA conta com outro id ganha sufixo visivel ("nome (2).ext"), nunca
  // sobrescreve em silencio; caminho igual em OUTRA conta convive.
  // Devolve o caminho final usado.
  upsertHead(h: HeadInput): { oldId: string | null; complete: boolean; path: string } {
    const provider = h.provider || 'telegram';
    let path = h.path;
    const clash = this.getFileByPath(path, provider);
    if (clash && clash.id !== h.id) {
      for (let n = 2; n < 10000; n++) {
        const cand = suffixedPath(h.path, n);
        const c = this.getFileByPath(cand, provider);
        if (!c || c.id === h.id) { path = cand; break; }
      }
    }
    const complete = this.isComplete(h.id, h.parts) ? 1 : 0;
    this.db
      .prepare(
        `INSERT INTO files (id, path, size, sha256, mtime, parts, complete, head_msg_id, provider)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           path = excluded.path, size = excluded.size, sha256 = excluded.sha256,
           mtime = excluded.mtime, parts = excluded.parts, complete = excluded.complete,
           head_msg_id = excluded.head_msg_id, provider = excluded.provider`,
      )
      .run(h.id, path, h.size, h.sha256, h.mtime, h.parts, complete, h.headMsgId, provider);
    return { oldId: null, complete: !!complete, path };
  }

  // Renomeacao logica: muda o caminho no indice (a persistencia no Telegram e feita
  // pelo core com um registro k:"r" no canal de indice).
  renameFile(id: string, newPath: string): void {
    this.db.prepare('UPDATE files SET path = ? WHERE id = ?').run(newPath, id);
  }

  removeFile(id: string): void {
    this.db.prepare('DELETE FROM parts WHERE file_id = ?').run(id);
    this.db.prepare('DELETE FROM files WHERE id = ?').run(id);
  }

  getFileByPath(path: string, provider?: string): FileRow | null {
    const row = provider
      ? this.db.prepare('SELECT * FROM files WHERE path = ? AND provider = ?').get(path, provider)
      : this.db.prepare('SELECT * FROM files WHERE path = ?').get(path);
    return row ? this.mapFile(row) : null;
  }

  getFileById(id: string): FileRow | null {
    const row = this.db.prepare('SELECT * FROM files WHERE id = ?').get(id);
    return row ? this.mapFile(row) : null;
  }

  private mapFile(row: any): FileRow {
    return {
      id: String(row.id),
      path: String(row.path),
      size: Number(row.size),
      sha256: String(row.sha256),
      mtime: Number(row.mtime),
      parts: Number(row.parts),
      complete: Number(row.complete),
      headMsgId: Number(row.head_msg_id),
      provider: String(row.provider || 'telegram'),
      remoteId: String(row.remote_id || ''),
      remoteRev: String(row.remote_rev || ''),
      trashed: Number(row.trashed || 0),
    };
  }

  listCompleteFiles(): FileRow[] {
    return this.db
      .prepare('SELECT * FROM files WHERE complete = 1 ORDER BY path COLLATE NOCASE')
      .all()
      .map((r: any) => this.mapFile(r));
  }

  getPartByMsgId(msgId: number, src: 'main' | 'idx', provider?: string): PartRow | null {
    const r: any = provider
      ? this.db.prepare('SELECT parts.* FROM parts JOIN files ON files.id = parts.file_id WHERE parts.msg_id = ? AND parts.src = ? AND files.provider = ? ORDER BY parts.idx LIMIT 1').get(msgId, src, provider)
      : this.db.prepare('SELECT * FROM parts WHERE msg_id = ? AND src = ? ORDER BY idx LIMIT 1').get(msgId, src);
    if (!r) return null;
    return {
      fileId: String(r.file_id),
      idx: Number(r.idx),
      size: Number(r.size),
      sha256: String(r.sha256),
      msgId: Number(r.msg_id),
      docId: String(r.doc_id),
      accessHash: String(r.access_hash),
      fileRef: String(r.file_ref),
      dcId: Number(r.dc_id),
      kind: r.kind === 'photo' ? 'photo' : 'doc',
      thumb: String(r.thumb || ''),
      src: r.src === 'idx' ? 'idx' : 'main',
    };
  }

  getParts(fileId: string): PartRow[] {
    return this.db
      .prepare('SELECT * FROM parts WHERE file_id = ? ORDER BY idx')
      .all(fileId)
      .map((r: any) => ({
        fileId: String(r.file_id),
        idx: Number(r.idx),
        size: Number(r.size),
        sha256: String(r.sha256),
        msgId: Number(r.msg_id),
        docId: String(r.doc_id),
        accessHash: String(r.access_hash),
        fileRef: String(r.file_ref),
        dcId: Number(r.dc_id),
        kind: r.kind === 'photo' ? 'photo' : 'doc',
        thumb: String(r.thumb || ''),
        src: r.src === 'idx' ? 'idx' : 'main',
      }));
  }

  updatePartLocation(fileId: string, idx: number, loc: { accessHash?: string; fileRef: string; docId?: string; dcId?: number; thumb?: string; kind?: 'doc' | 'photo' }): void {
    if (loc.fileRef !== undefined) this.db.prepare('UPDATE parts SET file_ref = ? WHERE file_id = ? AND idx = ?').run(loc.fileRef, fileId, idx);
    if (loc.accessHash !== undefined) this.db.prepare('UPDATE parts SET access_hash = ? WHERE file_id = ? AND idx = ?').run(loc.accessHash, fileId, idx);
    if (loc.docId !== undefined) this.db.prepare('UPDATE parts SET doc_id = ? WHERE file_id = ? AND idx = ?').run(loc.docId, fileId, idx);
    if (loc.dcId !== undefined) this.db.prepare('UPDATE parts SET dc_id = ? WHERE file_id = ? AND idx = ?').run(loc.dcId, fileId, idx);
    if (loc.thumb !== undefined) this.db.prepare('UPDATE parts SET thumb = ? WHERE file_id = ? AND idx = ?').run(loc.thumb, fileId, idx);
    if (loc.kind !== undefined) this.db.prepare('UPDATE parts SET kind = ? WHERE file_id = ? AND idx = ?').run(loc.kind, fileId, idx);
  }

  // Arquivo de provedor externo: id local estavel "<provider>:<remoteId>", sem partes.
  upsertExternal(f: { provider: string; remoteId: string; path: string; size: number; mtime: number; rev: string; sha256?: string; trashed?: boolean }): { oldPath: string | null; path: string } {
    const id = `${f.provider}:${f.remoteId}`;
    const prev = this.getFileById(id);
    let path = f.path;
    const clash = this.getFileByPath(path, f.provider);
    if (clash && clash.id !== id) {
      for (let n = 2; n < 10000; n++) {
        const cand = suffixedPath(f.path, n);
        const c = this.getFileByPath(cand, f.provider);
        if (!c || c.id === id) { path = cand; break; }
      }
    }
    this.db.prepare(
      `INSERT INTO files (id, path, size, sha256, mtime, parts, complete, head_msg_id, provider, remote_id, remote_rev, trashed)
       VALUES (?, ?, ?, ?, ?, 1, 1, 0, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET path=excluded.path, size=excluded.size, sha256=excluded.sha256,
         mtime=excluded.mtime, complete=1, provider=excluded.provider, remote_id=excluded.remote_id,
         remote_rev=excluded.remote_rev, trashed=excluded.trashed`,
    ).run(id, path, f.size, f.sha256 || '', f.mtime, f.provider, f.remoteId, f.rev || '', f.trashed ? 1 : 0);
    return { oldPath: prev && prev.path !== path ? prev.path : null, path };
  }

  listByProvider(provider: string): FileRow[] {
    return this.db.prepare('SELECT * FROM files WHERE provider = ? ORDER BY path COLLATE NOCASE').all(provider).map((r: any) => this.mapFile(r));
  }

  setTrashed(id: string, trashed: boolean): void {
    this.db.prepare('UPDATE files SET trashed = ? WHERE id = ?').run(trashed ? 1 : 0, id);
  }

  // Limpa o indice de UMA conta (padrao: Telegram principal, comportamento
  // antigo). Outras contas nao sao tocadas.
  clearIndex(provider = 'telegram'): void {
    const rows = this.db.prepare('SELECT id FROM files WHERE provider = ?').all(provider);
    const delPart = this.db.prepare('DELETE FROM parts WHERE file_id = ?');
    for (const r of rows) delPart.run(String(r.id));
    this.db.prepare('DELETE FROM files WHERE provider = ?').run(provider);
    if (provider === 'telegram') {
      this.db.exec("DELETE FROM meta WHERE key IN ('cursor','idxCursor','updateManifest','manifestMsgId');");
      this.setMeta('cursor', '0');
      if (this.getMeta('idxCursor') !== null) this.setMeta('idxCursor', '0');
    } else {
      this.db.prepare('DELETE FROM meta WHERE key IN (?, ?)').run(`cursor:${provider}`, `idxCursor:${provider}`);
    }
  }

  // Remove todos os registros locais de uma conta (desconectar/excluir so ela).
  removeProviderFiles(provider: string): string[] {
    const rows = this.listByProvider(provider);
    for (const r of rows) this.removeFile(r.id);
    return rows.map((r) => r.path);
  }
}
