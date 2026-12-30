// Ponte com o MerlinCf.exe (provedor CfAPI nativo). Protocolo por linhas em stdin/stdout.
import { app } from 'electron';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import readline from 'node:readline';

export interface PlaceholderItem {
  rel: string;
  size: number;
  isDir: boolean;
  mtime: number;
}

export interface PlaceholderStat {
  exists: boolean;
  onDisk: number;
  pinState: number;
  inSync: number;
}

export interface FetchRequest {
  id: number;
  rel: string;
  offset: number;
  length: number;
}

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
const unb64 = (s: string) => Buffer.from(s, 'base64').toString('utf8');

export function helperPath(): string {
  const candidates: string[] = [];
  if (app.isPackaged) candidates.push(join(process.resourcesPath, 'MerlinCf.exe'));
  candidates.push(join(__dirname, '..', 'build', 'MerlinCf.exe'));
  candidates.push(join(process.cwd(), 'build', 'MerlinCf.exe'));
  for (const c of candidates) if (existsSync(c)) return c;
  throw new Error('MerlinCf.exe nao encontrado. Rode "npm run build:native".');
}

interface Pending {
  resolve: (payload: string[]) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout | null;
}

export class CfBridge extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private rx = 0;
  root = '';
  ready = false;

  async start(root: string): Promise<void> {
    if (this.proc) await this.stop();
    this.root = root;
    this.ready = false;
    const exe = helperPath();
    const proc = spawn(exe, ['--root', root], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.proc = proc;
    // Se o helper encerrar enquanto ainda escrevemos no stdin, o pipe gera EPIPE; sem este
    // listener o Electron mostra um dialogo de erro nao tratado no processo principal.
    proc.stdin.on('error', () => {
      // o evento 'exit' do processo limpa o estado e as requisicoes pendentes
    });
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (d: string) => {
      const t = String(d).trim();
      if (t) this.emit('log', '[stderr] ' + t);
    });
    proc.on('exit', (code, signal) => {
      if (this.proc === proc) {
        this.ready = false;
        this.proc = null;
        for (const [, p] of this.pending) {
          if (p.timer) clearTimeout(p.timer);
          p.reject(new Error('Helper CfAPI encerrou.'));
        }
        this.pending.clear();
        this.emit('exit', { code, signal });
      }
    });

    const rl = readline.createInterface({ input: proc.stdout });
    let fatal: string | null = null;
    const readyPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('MerlinCf.exe nao respondeu (timeout).')), 20000);
      this.once('_ready', () => {
        clearTimeout(timer);
        resolve();
      });
      this.once('_fatal', (msg: string) => {
        clearTimeout(timer);
        fatal = msg;
        reject(new Error(msg));
      });
    });

    rl.on('line', (line: string) => {
      if (line.startsWith('READY')) {
        this.ready = true;
        this.emit('log', 'READY ' + line.slice(6));
        this.emit('_ready');
        return;
      }
      if (line.startsWith('FATAL ')) {
        const msg = unb64(line.split(' ')[1] || '');
        this.emit('_fatal', msg);
        return;
      }
      if (line.startsWith('OK ')) {
        const [, idStr, ...rest] = line.split(' ');
        const p = this.pending.get(Number(idStr));
        if (p) {
          this.pending.delete(Number(idStr));
          if (p.timer) clearTimeout(p.timer);
          p.resolve(rest);
        }
        return;
      }
      if (line.startsWith('ERR ')) {
        const [, idStr, msgB64] = line.split(' ');
        const p = this.pending.get(Number(idStr));
        if (p) {
          this.pending.delete(Number(idStr));
          if (p.timer) clearTimeout(p.timer);
          p.reject(new Error(unb64(msgB64 || '')));
        }
        return;
      }
      if (line.startsWith('FETCH ')) {
        const [, id, relB64, off, len] = line.split(' ');
        const req: FetchRequest = { id: Number(id), rel: unb64(relB64), offset: Number(off), length: Number(len) };
        this.rx = req.id;
        this.emit('fetch', req);
        return;
      }
      if (line.startsWith('CANCEL ')) {
        this.emit('cancel', Number(line.split(' ')[1]));
        return;
      }
      if (line.startsWith('PROGRESS ')) {
        const [, id, done, total] = line.split(' ');
        this.emit('progress', { id: Number(id), done: Number(done), total: Number(total) });
        return;
      }
      if (line.startsWith('FETCHED ')) {
        const [, id, sent, total, received, status] = line.split(' ');
        this.emit('fetched', {
          id: Number(id),
          sent: Number(sent),
          total: Number(total),
          received: Number(received),
          status: Number(status),
        });
        return;
      }
      if (line.startsWith('LOG ')) {
        this.emit('log', unb64(line.slice(4)));
        return;
      }
      if (line.startsWith('BYE')) {
        this.emit('log', 'BYE');
        return;
      }
    });

    try {
      await readyPromise;
    } catch (e) {
      if (fatal) {
        try {
          proc.kill();
        } catch {
          // ignora
        }
      }
      throw e;
    }
  }

  private rawWrite(line: string): boolean {
    const proc = this.proc;
    if (!proc || proc.stdin.destroyed || proc.stdin.writableEnded) return false;
    try {
      return proc.stdin.write(line + '\n');
    } catch {
      return false;
    }
  }

  // Para linhas grandes (DATA) respeitando backpressure do pipe.
  async writeLine(line: string): Promise<void> {
    const proc = this.proc;
    if (!proc || proc.stdin.destroyed || proc.stdin.writableEnded) throw new Error('Helper CfAPI encerrado.');
    let ok: boolean;
    try {
      ok = proc.stdin.write(line + '\n');
    } catch {
      throw new Error('Helper CfAPI encerrado.');
    }
    if (!ok) {
      await new Promise<void>((resolve, reject) => {
        const onDrain = () => {
          proc.stdin.off('error', onErr);
          resolve();
        };
        const onErr = (e: Error) => {
          proc.stdin.off('drain', onDrain);
          reject(e);
        };
        proc.stdin.once('drain', onDrain);
        proc.stdin.once('error', onErr);
      });
    }
  }

  private request(cmd: string, args: string, timeoutMs: number | null = 30000): Promise<string[]> {
    const id = this.nextId++;
    return new Promise<string[]>((resolve, reject) => {
      const entry: Pending = { resolve, reject, timer: null };
      const label = cmd;
      if (timeoutMs && timeoutMs > 0) {
        entry.timer = setTimeout(() => {
          if (this.pending.has(id)) {
            this.pending.delete(id);
            reject(new Error(`Helper CfAPI: timeout em ${label}`));
          }
        }, timeoutMs);
      }
      this.pending.set(id, entry);
      const line = args ? `${cmd} ${id} ${args}` : `${cmd} ${id}`;
      if (!this.rawWrite(line)) {
        if (entry.timer) clearTimeout(entry.timer);
        this.pending.delete(id);
        reject(new Error('Helper CfAPI indisponivel.'));
      }
    });
  }

  async ping(): Promise<void> {
    await this.request('PING', '', 5000);
  }

  async createItems(items: PlaceholderItem[]): Promise<{ created: number; skipped: number; failed: number }> {
    if (!items.length) return { created: 0, skipped: 0, failed: 0 };
    const id = this.nextId++;
    const payload = new Promise<string[]>((resolve, reject) => {
      const entry: Pending = {
        resolve,
        reject,
        timer: setTimeout(() => {
          if (this.pending.has(id)) {
            this.pending.delete(id);
            reject(new Error('Helper CfAPI: timeout em CREATE'));
          }
        }, 120000),
      };
      this.pending.set(id, entry);
    });
    // Cabecalho + linhas de item sao escritos juntos para nao intercalar com DATA.
    const lines = [`CREATE ${id} ${items.length}`];
    for (const it of items) {
      lines.push(`${b64(it.rel)} ${Math.max(0, Math.floor(it.size))} ${it.isDir ? 1 : 0} ${Math.max(0, Math.floor(it.mtime))}`);
    }
    if (!this.rawWrite(lines.join('\n'))) {
      this.pending.delete(id);
      throw new Error('Helper CfAPI indisponivel.');
    }
    const rest = await payload;
    return { created: Number(rest[0] || 0), skipped: Number(rest[1] || 0), failed: Number(rest[2] || 0) };
  }

  async dehydrate(rel: string): Promise<void> {
    await this.request('DEHYDRATE', b64(rel), 60000);
  }

  // Hydrate pode demorar (arquivo inteiro); sem timeout curto.
  hydrate(rel: string): Promise<void> {
    return this.request('HYDRATE', b64(rel), 0).then(() => undefined);
  }

  async setPin(rel: string, pinned: boolean): Promise<void> {
    await this.request('PIN', `${b64(rel)} ${pinned ? 1 : 2}`, 20000);
  }

  async stat(rel: string): Promise<PlaceholderStat> {
    const rest = await this.request('STAT', b64(rel), 15000);
    const onDisk = Number(rest[0]);
    const pinState = Number(rest[1]);
    const inSync = Number(rest[2]);
    return { exists: onDisk >= 0, onDisk: onDisk >= 0 ? onDisk : 0, pinState, inSync };
  }

  async remove(rel: string): Promise<void> {
    await this.request('DELETE', b64(rel), 20000);
  }

  async unregister(): Promise<void> {
    try {
      await this.request('UNREGISTER', '', 20000);
    } catch {
      // helper pode encerrar antes de responder
    }
    await this.stop();
  }

  sendData(id: number, chunk: Buffer): Promise<void> {
    return this.writeLine(`DATA ${id} ${chunk.toString('base64')}`);
  }

  sendEnd(id: number): void {
    this.rawWrite(`END ${id}`);
  }

  sendFail(id: number, message: string): void {
    this.rawWrite(`FAIL ${id} ${b64(message)}`);
  }

  async stop(): Promise<void> {
    const proc = this.proc;
    if (!proc) return;
    try {
      this.rawWrite('QUIT');
    } catch {
      // ignora
    }
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        try {
          proc.kill();
        } catch {
          // ignora
        }
        resolve();
      }, 1500);
      proc.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
    });
    if (this.proc === proc) this.proc = null;
    this.ready = false;
  }
}
