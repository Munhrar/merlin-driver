// Painel web local do Merlin Driver (codigo original).
// Inspirado no conceito de painel no navegador do NebulaFTP (samucamg, MIT) — ver NOTICE.md.
// Servidor HTTP embutido, sem dependencias: lista/busca arquivos do indice, baixa com
// suporte a Range (streaming de video/audio e preview de imagem) e permite renomear,
// mover para a lixeira, restaurar e excluir (com confirmacao no navegador).
// Seguranca: por padrao escuta somente em 127.0.0.1; acesso exige token aleatorio
// (cabecalho x-merlin-token ou ?token=). A exposicao na rede local e opcional (LAN)
// e continua exigindo o mesmo token.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';

export interface WebFile {
  id: string;
  path: string;
  name: string;
  folder: string;
  size: number;
  mtime: number;
  trashed: boolean;
  account?: string;
}

export interface WebPanelDeps {
  listFiles: () => WebFile[];
  // Entrega os bytes de [start, end] (inclusivo). onChunk devolve false para interromper.
  streamRange: (id: string, start: number, end: number, onChunk: (piece: Buffer) => Promise<boolean>) => Promise<void>;
  rename: (path: string, newName: string) => Promise<{ ok: boolean; message?: string; path?: string }>;
  trash: (path: string) => Promise<{ ok: boolean; message?: string; path?: string }>;
  restore: (path: string) => Promise<{ ok: boolean; message?: string; path?: string }>;
  deletePermanent: (path: string) => Promise<{ ok: boolean; message?: string }>;
  logoPath?: string;
  version: string;
}

export interface WebPanelStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  lan: boolean;
  url: string;
  error: string;
}

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif', ico: 'image/x-icon',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac', aac: 'audio/aac',
  pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8',
  json: 'application/json', zip: 'application/zip',
};

export function mimeFor(name: string): string {
  const ext = String(name || '').split('.').pop()?.toLowerCase() || '';
  return MIME[ext] || 'application/octet-stream';
}

// Interpreta um cabecalho Range simples (bytes=a-b, bytes=a-, bytes=-n).
// Devolve null para "sem range" e 'invalid' para range insatisfazivel/malformado.
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'invalid' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!m) return 'invalid';
  const [, a, b] = m;
  if (a === '' && b === '') return 'invalid';
  if (size <= 0) return 'invalid';
  let start: number;
  let end: number;
  if (a === '') {
    const suffix = Number(b);
    if (!Number.isFinite(suffix) || suffix <= 0) return 'invalid';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(a);
    end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= size) return 'invalid';
  return { start, end };
}

function tokenOk(expected: string, given: string | null): boolean {
  if (!expected || !given) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function sendJson(res: ServerResponse, status: number, obj: unknown): void {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

async function readJsonBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    total += chunk.length;
    if (total > 64 * 1024) throw new Error('corpo muito grande');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  return text ? JSON.parse(text) : {};
}

export class WebPanel {
  private server: Server | null = null;
  private token = '';
  private port = 0;
  private lan = false;
  private error = '';

  constructor(private deps: WebPanelDeps) {}

  get running(): boolean {
    return !!this.server;
  }

  status(enabled: boolean): WebPanelStatus {
    return {
      enabled,
      running: this.running,
      port: this.port,
      lan: this.lan,
      url: this.running ? `http://127.0.0.1:${this.port}/` : '',
      error: this.error,
    };
  }

  async start(opts: { port: number; lan: boolean; token: string }): Promise<WebPanelStatus> {
    await this.stop();
    this.token = opts.token;
    this.port = opts.port;
    this.lan = opts.lan;
    this.error = '';
    const host = opts.lan ? '0.0.0.0' : '127.0.0.1';
    const server = createServer((req, res) => {
      void this.handle(req, res).catch((e: any) => {
        if (!res.headersSent) sendJson(res, 500, { ok: false, message: String(e?.message || e) });
        else res.destroy();
      });
    });
    try {
      await new Promise<void>((resolveP, rejectP) => {
        server.once('error', rejectP);
        server.listen(opts.port, host, () => resolveP());
      });
    } catch (e: any) {
      this.error = e?.code === 'EADDRINUSE'
        ? `A porta ${opts.port} já está em uso. Escolha outra porta para o painel web.`
        : String(e?.message || e);
      this.server = null;
      return this.status(true);
    }
    // porta 0 = efemera (testes): guarda a porta real
    const addr = server.address();
    if (addr && typeof addr === 'object') this.port = addr.port;
    this.server = server;
    return this.status(true);
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (!server) return;
    await new Promise<void>((resolveP) => {
      server.close(() => resolveP());
      // nao espera conexoes keep-alive travadas
      setTimeout(resolveP, 800).unref?.();
    });
  }

  private authorized(req: IncomingMessage, url: URL): boolean {
    const header = req.headers['x-merlin-token'];
    const given = (Array.isArray(header) ? header[0] : header) || url.searchParams.get('token');
    return tokenOk(this.token, given || null);
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = (req.method || 'GET').toUpperCase();

    if (path === '/' && method === 'GET') {
      // A pagina em si nao expoe dados; o token vai na URL aberta pelo app e a
      // pagina o usa nas chamadas de API. Sem token valido, a API responde 401.
      const html = panelHtml(this.deps.version);
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'self'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
        'referrer-policy': 'no-referrer',
      });
      res.end(html);
      return;
    }
    if (path === '/logo.png' && method === 'GET') {
      if (this.deps.logoPath) {
        try {
          const buf = readFileSync(this.deps.logoPath);
          res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'private, max-age=3600' });
          res.end(buf);
          return;
        } catch {
          // sem logo: 404 abaixo
        }
      }
      res.writeHead(404).end();
      return;
    }

    if (!this.authorized(req, url)) {
      sendJson(res, 401, { ok: false, message: 'Token do painel web ausente ou inválido. Abra o painel pelo botão do Merlin Driver.' });
      return;
    }

    if (path === '/api/files' && method === 'GET') {
      const q = (url.searchParams.get('q') || '').toLowerCase();
      let files = this.deps.listFiles();
      if (q) files = files.filter((f) => f.path.toLowerCase().includes(q));
      sendJson(res, 200, { ok: true, version: this.deps.version, files });
      return;
    }

    if ((path === '/api/download' || path === '/api/stream') && method === 'GET') {
      await this.serveFile(req, res, url, path === '/api/download');
      return;
    }

    if (path.startsWith('/api/') && method === 'POST') {
      const body = await readJsonBody(req);
      const rel = String(body?.path || '');
      if (!rel) {
        sendJson(res, 400, { ok: false, message: 'Caminho ausente.' });
        return;
      }
      let result: { ok: boolean; message?: string; path?: string };
      switch (path) {
        case '/api/rename':
          result = await this.deps.rename(rel, String(body?.newName || ''));
          break;
        case '/api/trash':
          result = await this.deps.trash(rel);
          break;
        case '/api/restore':
          result = await this.deps.restore(rel);
          break;
        case '/api/delete':
          result = await this.deps.deletePermanent(rel);
          break;
        default:
          sendJson(res, 404, { ok: false, message: 'Rota desconhecida.' });
          return;
      }
      sendJson(res, result.ok ? 200 : 400, result);
      return;
    }

    sendJson(res, 404, { ok: false, message: 'Não encontrado.' });
  }

  private async serveFile(req: IncomingMessage, res: ServerResponse, url: URL, download: boolean): Promise<void> {
    const id = url.searchParams.get('id') || '';
    const file = this.deps.listFiles().find((f) => f.id === id);
    if (!file) {
      sendJson(res, 404, { ok: false, message: 'Arquivo não encontrado no índice.' });
      return;
    }
    const range = parseRange(req.headers.range, file.size);
    if (range === 'invalid') {
      res.writeHead(416, { 'content-range': `bytes */${file.size}` });
      res.end();
      return;
    }
    const start = range ? range.start : 0;
    const end = range ? range.end : file.size - 1;
    const length = Math.max(0, end - start + 1);
    const safeName = file.name.replace(/["\r\n]/g, '_');
    const headers: Record<string, string> = {
      'content-type': mimeFor(file.name),
      'content-length': String(length),
      'accept-ranges': 'bytes',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'content-disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(safeName)}`,
    };
    if (range) headers['content-range'] = `bytes ${start}-${end}/${file.size}`;
    res.writeHead(range ? 206 : 200, headers);
    if (length === 0) {
      res.end();
      return;
    }
    let closed = false;
    res.on('close', () => {
      closed = true;
    });
    try {
      await this.deps.streamRange(file.id, start, end, async (piece) => {
        if (closed || res.writableEnded) return false;
        if (!res.write(piece)) {
          await new Promise<void>((resolveP) => {
            res.once('drain', resolveP);
            res.once('close', resolveP);
          });
        }
        return !closed;
      });
      if (!res.writableEnded) res.end();
    } catch (e: any) {
      // cabecalhos ja enviados: encerra a resposta truncada
      res.destroy(e instanceof Error ? e : undefined);
    }
  }
}

// Pagina do painel: identidade Merlin (logo/nome) com um toque "nebula"
// (gradiente espacial e cards translucidos), sem copiar layout de terceiros.
export function panelHtml(version: string): string {
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Merlin Driver — Painel web</title>
<link rel="icon" href="/logo.png">
<style>
  :root{color-scheme:dark;--bg:#070d1d;--card:rgba(20,32,58,.72);--line:rgba(140,170,255,.18);--txt:#eaf1ff;--mut:#9db1d8;--acc:#5ea8ff;--acc2:#b18cff;--danger:#ff7a7a}
  *{box-sizing:border-box}body{margin:0;font-family:Segoe UI,system-ui,sans-serif;color:var(--txt);min-height:100vh;
    background:radial-gradient(900px 500px at 15% -10%,rgba(94,168,255,.28),transparent 60%),
               radial-gradient(800px 480px at 90% 0%,rgba(177,140,255,.24),transparent 60%),
               radial-gradient(700px 600px at 50% 115%,rgba(64,224,208,.14),transparent 60%),var(--bg)}
  header{display:flex;align-items:center;gap:14px;padding:22px 28px 8px;max-width:1080px;margin:0 auto}
  header img{width:52px;height:52px;border-radius:14px}
  h1{font-size:24px;margin:0}h1 b{color:var(--acc)}
  .sub{color:var(--mut);font-size:13px;margin-top:2px}
  main{max-width:1080px;margin:0 auto;padding:14px 28px 40px}
  .toolbar{display:flex;gap:10px;flex-wrap:wrap;margin:14px 0}
  input[type=search]{flex:1;min-width:220px;padding:11px 14px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--txt);font-size:14px}
  .tabs{display:flex;gap:8px}
  button{cursor:pointer;border:1px solid var(--line);background:var(--card);color:var(--txt);border-radius:12px;padding:10px 14px;font-size:13.5px}
  button:hover{border-color:var(--acc)}button.active{background:linear-gradient(135deg,rgba(94,168,255,.35),rgba(177,140,255,.35));border-color:var(--acc)}
  button.danger{color:var(--danger)}button.small{padding:6px 10px;border-radius:9px;font-size:12.5px}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:14px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px;backdrop-filter:blur(8px);display:flex;flex-direction:column;gap:8px}
  .thumb{height:130px;border-radius:12px;background:rgba(10,18,38,.7);display:flex;align-items:center;justify-content:center;overflow:hidden;color:var(--mut);font-size:12px}
  .thumb img,.thumb video{width:100%;height:100%;object-fit:cover}
  .thumb audio{width:92%}
  .name{font-weight:600;font-size:14px;word-break:break-word}
  .meta{color:var(--mut);font-size:12px}
  .actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:auto}
  .empty{color:var(--mut);padding:34px;text-align:center;border:1px dashed var(--line);border-radius:16px}
  footer{max-width:1080px;margin:0 auto;padding:0 28px 30px;color:var(--mut);font-size:12px}
  footer a{color:var(--acc)}
  #msg{min-height:20px;color:var(--mut);font-size:13px;margin:4px 0 10px}
</style>
</head>
<body>
<header>
  <img src="/logo.png" alt="">
  <div>
    <h1>Merlin <b>Driver</b> · Painel web</h1>
    <div class="sub">Arquivos de TODAS as contas conectadas, direto no navegador — quem tem o token vê tudo · v${version}</div>
  </div>
</header>
<main>
  <div class="toolbar">
    <input type="search" id="q" placeholder="Buscar arquivo…" aria-label="Buscar arquivo">
    <div class="tabs">
      <button id="tab-files" class="active">Arquivos</button>
      <button id="tab-trash">Lixeira</button>
    </div>
  </div>
  <div id="msg"></div>
  <div id="list" class="grid"></div>
</main>
<footer>Painel local do Merlin Driver. Conceito de painel no navegador inspirado no
<a href="https://github.com/samucamg/NebulaFTP" target="_blank" rel="noreferrer">NebulaFTP</a>
de samucamg (licença MIT) — créditos em NOTICE.md do projeto.</footer>
<script>
const token=new URLSearchParams(location.search).get('token')||'';
let files=[],showTrash=false;
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=n=>{const u=['B','KB','MB','GB','TB'];let i=0;while(n>=1024&&i<u.length-1){n/=1024;i++}return (i?n.toFixed(1).replace('.',','):Math.round(n))+' '+u[i]};
const ext=n=>(n.split('.').pop()||'').toLowerCase();
const isImg=n=>['png','jpg','jpeg','gif','webp','bmp','svg','avif'].includes(ext(n));
const isVid=n=>['mp4','m4v','webm','mov'].includes(ext(n));
const isAud=n=>['mp3','m4a','ogg','opus','wav','flac','aac'].includes(ext(n));
async function api(path,opts){const r=await fetch(path,{...opts,headers:{'x-merlin-token':token,'content-type':'application/json',...(opts&&opts.headers||{})}});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.message||('HTTP '+r.status));return j}
async function load(){try{const j=await api('/api/files');files=j.files;render()}catch(e){$('#msg').textContent=e.message;$('#list').innerHTML=''}}
function media(f){const src='/api/stream?id='+encodeURIComponent(f.id)+'&token='+encodeURIComponent(token);
  if(isImg(f.name))return '<img loading="lazy" src="'+src+'" alt="">';
  if(isVid(f.name))return '<video controls preload="metadata" src="'+src+'"></video>';
  if(isAud(f.name))return '<audio controls preload="metadata" src="'+src+'"></audio>';
  return esc(ext(f.name).toUpperCase()||'ARQUIVO')}
function render(){const q=$('#q').value.toLowerCase();
  const list=files.filter(f=>f.trashed===showTrash&&(!q||f.path.toLowerCase().includes(q)));
  $('#msg').textContent=list.length?list.length+(list.length===1?' arquivo':' arquivos'):'';
  if(!list.length){$('#list').innerHTML='<div class="empty">'+(showTrash?'A lixeira está vazia.':'Nenhum arquivo encontrado.')+'</div>';return}
  $('#list').innerHTML=list.map(f=>{
    const dl='/api/download?id='+encodeURIComponent(f.id)+'&token='+encodeURIComponent(token);
    const acts=f.trashed
      ?'<button class="small" data-a="restore" data-p="'+esc(f.path)+'">Restaurar</button><button class="small danger" data-a="delete" data-p="'+esc(f.path)+'">Excluir de vez</button>'
      :'<a href="'+dl+'"><button class="small">Baixar</button></a><button class="small" data-a="rename" data-p="'+esc(f.path)+'" data-n="'+esc(f.name)+'">Renomear</button><button class="small danger" data-a="trash" data-p="'+esc(f.path)+'">Lixeira</button>';
    return '<div class="card"><div class="thumb">'+media(f)+'</div><div class="name">'+esc(f.name)+'</div><div class="meta">'+esc(f.folder||'Raiz')+(f.account?' · '+esc(f.account):'')+' · '+fmt(f.size)+'</div><div class="actions">'+acts+'</div></div>'}).join('')}
async function act(a,p,n){try{
  if(a==='rename'){const novo=prompt('Novo nome do arquivo:',n);if(!novo||novo===n)return;await api('/api/rename',{method:'POST',body:JSON.stringify({path:p,newName:novo})})}
  else if(a==='trash'){if(!confirm('Mover para a lixeira? Você pode restaurar depois.'))return;await api('/api/trash',{method:'POST',body:JSON.stringify({path:p})})}
  else if(a==='restore'){await api('/api/restore',{method:'POST',body:JSON.stringify({path:p})})}
  else if(a==='delete'){if(!confirm('Excluir de vez? As mensagens do arquivo serão apagadas do Telegram e não há como recuperar.'))return;await api('/api/delete',{method:'POST',body:JSON.stringify({path:p})})}
  await load()}catch(e){alert(e.message)}}
document.addEventListener('click',e=>{const b=e.target.closest('[data-a]');if(b)act(b.dataset.a,b.dataset.p,b.dataset.n)});
$('#q').addEventListener('input',render);
$('#tab-files').onclick=()=>{showTrash=false;$('#tab-files').classList.add('active');$('#tab-trash').classList.remove('active');render()};
$('#tab-trash').onclick=()=>{showTrash=true;$('#tab-trash').classList.add('active');$('#tab-files').classList.remove('active');render()};
load();
</script>
</body>
</html>`;
}
