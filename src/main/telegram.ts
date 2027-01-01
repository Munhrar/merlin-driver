import { Api, TelegramClient, errors } from 'teleproto';
import { StringSession } from 'teleproto/sessions';
import { randomBytes } from 'node:crypto';
import fsp from 'node:fs/promises';
import type { ChannelRef } from './config';

export interface UserInfo {
  id: string;
  firstName: string;
  lastName: string;
  username: string;
  phone?: string;
}

export interface SentDoc {
  msgId: number;
  docId: string;
  accessHash: string;
  fileRef: string;
  dcId: number;
}

export interface HistoryPartDoc {
  docId: string;
  accessHash: string;
  fileRef: string;
  dcId: number;
  kind?: 'doc' | 'photo';
  thumb?: string;
  fileName?: string;
  size?: number;
  mime?: string;
}

export interface HistoryMessage {
  id: number;
  date: number;
  text: string;
  doc: HistoryPartDoc | null;
}

export interface FileChunkLocation {
  docId: string;
  accessHash: string;
  fileRef: string;
  dcId: number;
  kind?: 'doc' | 'photo';
  thumb?: string;
}

export interface ChannelListItem {
  id: string;
  accessHash: string;
  title: string;
  broadcast: boolean;
  creator: boolean;
}

export const CHANNEL_TITLE = 'Merlin Driver';
export const INDEX_CHANNEL_TITLE = 'Merlin Driver Índice';
const LEGACY_CHANNEL_TITLE = 'Merlin Drive';
const LEGACY_INDEX_CHANNEL_TITLE = 'Merlin Drive Índice';
const CHANNEL_ABOUT = 'Armazenamento do Merlin Driver. Nao apague mensagens deste canal: o indice do app e reconstruido a partir delas.';
const INDEX_CHANNEL_ABOUT = 'Indice interno do Merlin Driver (arquivos multiparte e atualizacoes). Nao apague: o app usa estas mensagens para remontar o catalogo.';
const CHUNK = 512 * 1024;
const SMALL_LIMIT = 10 * 1024 * 1024;
const PART_MAX = 1900 * 1024 * 1024;

export function partMax(): number {
  return PART_MAX;
}

export function randomLong(): bigint {
  const b = randomBytes(8);
  b[0] &= 0x7f;
  return BigInt('0x' + b.toString('hex'));
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function floodWaitMs(err: any): number | null {
  if (!err) return null;
  const msg = String(err.errorMessage || err.message || '');
  if (err instanceof errors.FloodWaitError || /FLOOD_WAIT_/.test(msg)) {
    const secs = Number(err.seconds || (msg.match(/FLOOD_WAIT_(\d+)/) || [])[1] || 0);
    if (secs > 0) return Math.min(secs + 1, 600) * 1000;
  }
  return null;
}

export function humanError(err: any): string {
  const msg = String(err?.errorMessage || err?.message || err || 'erro desconhecido');
  if (err?.name === 'AbortError' || msg === 'AUTH_USER_CANCEL') return 'Operação cancelada.';
  if (/PHONE_NUMBER_INVALID/.test(msg)) return 'Número de telefone inválido. Use o formato +55DDNNNNNNNNN.';
  if (/PHONE_CODE_INVALID/.test(msg)) return 'Código inválido. Confira e tente de novo.';
  if (/PHONE_CODE_EXPIRED/.test(msg)) return 'Código expirado. Peça um novo código.';
  if (/PHONE_CODE_EMPTY/.test(msg)) return 'Digite o código.';
  if (/PASSWORD_HASH_INVALID/.test(msg)) return 'Senha 2FA incorreta.';
  if (/SESSION_PASSWORD_NEEDED/.test(msg)) return 'Sua conta tem senha em dois fatores (2FA).';
  if (/PHONE_PASSWORD_FLOOD/.test(msg)) return 'Muitas tentativas de senha. Tente mais tarde.';
  if (/AUTH_KEY_UNREGISTERED|SESSION_REVOKED|AUTH_KEY_INVALID/.test(msg)) return 'Sessão expirada. Entre novamente.';
  if (/API_ID_INVALID|API_ID_PUBLISHED_FLOOD|API_HASH_INVALID/.test(msg)) {
    return `O Telegram recusou as credenciais do app (${msg.split(':')[0]}). Confira api_id e api_hash no config.local.json (https://my.telegram.org) e gere o instalador de novo.`;
  }
  if (/PHONE_NUMBER_BANNED|PHONE_NUMBER_FLOOD/.test(msg)) return 'O Telegram bloqueou temporariamente este número. Tente mais tarde.';
  if (/USER_DEACTIVATED/.test(msg)) return 'Conta desativada no Telegram.';
  if (/FLOOD_WAIT_/.test(msg)) {
    const s = (msg.match(/FLOOD_WAIT_(\d+)/) || [])[1];
    return `O Telegram pediu uma pausa de ${s || '?'}s. Tente novamente.`;
  }
  if (/CHANNEL_INVALID|CHANNEL_PRIVATE/.test(msg)) return 'Canal de armazenamento inválido ou sem acesso. Reconfigure o canal nas configurações.';
  if (/CHAT_WRITE_FORBIDDEN|CHAT_ADMIN_REQUIRED/.test(msg)) return 'Sem permissão para publicar no canal.';
  if (/TIMEOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|socket/.test(msg)) return 'Sem conexão com o Telegram. Verifique a internet.';
  if (/AUTH_RESTART/.test(msg)) return 'O Telegram pediu para reiniciar o login.';
  return msg;
}

function docToLocation(doc: any): HistoryPartDoc {
  let fileName = '';
  for (const a of doc.attributes || []) {
    if (a && (a.className === 'DocumentAttributeFilename' || typeof a.fileName === 'string') && a.fileName) {
      fileName = String(a.fileName);
      break;
    }
  }
  return {
    docId: String(doc.id),
    accessHash: String(doc.accessHash),
    fileRef: Buffer.from(doc.fileReference || []).toString('base64'),
    dcId: Number(doc.dcId || 0),
    kind: 'doc',
    thumb: '',
    fileName,
    size: Number(doc.size || 0),
    mime: String(doc.mimeType || ''),
  };
}

function photoToLocation(photo: any, msgId: number, date: number): HistoryPartDoc | null {
  if (!photo || photo.id === undefined) return null;
  let best: { type: string; size: number; area: number } | null = null;
  for (const s of photo.sizes || []) {
    if (!s) continue;
    const cls = String(s.className || '');
    let size = 0;
    let type = String(s.type || '');
    if (cls === 'PhotoSize' || (s.size !== undefined && s.w !== undefined)) {
      size = Number(s.size || 0);
    } else if (cls === 'PhotoSizeProgressive' || Array.isArray(s.sizes)) {
      const arr = Array.isArray(s.sizes) ? s.sizes : [];
      size = arr.length ? Number(arr[arr.length - 1] || 0) : 0;
    } else {
      continue;
    }
    if (!type || !(size > 0)) continue;
    const area = Number(s.w || 0) * Number(s.h || 0);
    if (!best || area > best.area || (area === best.area && size > best.size)) best = { type, size, area };
  }
  if (!best) return null;
  const d = new Date((date || Math.floor(Date.now() / 1000)) * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return {
    docId: String(photo.id),
    accessHash: String(photo.accessHash),
    fileRef: Buffer.from(photo.fileReference || []).toString('base64'),
    dcId: Number(photo.dcId || 0),
    kind: 'photo',
    thumb: best.type,
    fileName: `foto-${stamp}-${msgId}.jpg`,
    size: best.size,
    mime: 'image/jpeg',
  };
}

export class TelegramService {
  readonly client: TelegramClient;
  sessionString: string;
  private apiId: number;
  private apiHash: string;
  private connected = false;
  me: UserInfo | null = null;
  private channel: ChannelRef | null = null;

  // estado do login por telefone
  private phone: string | null = null;
  private phoneCodeHash: string | null = null;

  constructor(apiId: number, apiHash: string, session: string) {
    this.apiId = apiId;
    this.apiHash = apiHash;
    this.sessionString = session || '';
    this.client = new TelegramClient(new StringSession(this.sessionString), apiId, apiHash, {
      connectionRetries: 5,
      retryDelay: 1000,
      autoReconnect: true,
      deviceModel: 'Merlin Driver Desktop',
      systemVersion: 'Windows 10',
      appVersion: '1.4.0',
      langCode: 'pt',
    } as any);
  }

  get creds() {
    return { apiId: this.apiId, apiHash: this.apiHash };
  }

  async ensureConnected(): Promise<void> {
    if (this.connected) return;
    await this.client.connect();
    this.connected = true;
  }

  async disconnect(): Promise<void> {
    try {
      await this.client.disconnect();
    } catch {
      // ignora
    }
    this.connected = false;
  }

  async destroy(): Promise<void> {
    try {
      await this.client.destroy();
    } catch {
      // ignora
    }
    this.connected = false;
  }

  async isAuthorized(): Promise<boolean> {
    await this.ensureConnected();
    try {
      const ok = await this.client.checkAuthorization();
      if (ok) {
        const me: any = await this.client.getMe();
        this.me = this.mapUser(me);
      }
      return !!ok;
    } catch {
      return false;
    }
  }

  private mapUser(me: any): UserInfo {
    return {
      id: String(me.id),
      firstName: String(me.firstName || me.first_name || ''),
      lastName: String(me.lastName || me.last_name || ''),
      username: String(me.username || ''),
      phone: me.phone ? '+' + String(me.phone).replace(/^\+/, '') : undefined,
    };
  }

  private captureSession(): void {
    try {
      const saved = this.client.session.save();
      if (typeof saved === 'string' && saved.length > 0) this.sessionString = saved;
    } catch {
      // ignora
    }
  }

  private async finishLogin(user: any): Promise<UserInfo> {
    this.captureSession();
    this.me = this.mapUser(user);
    return this.me;
  }

  // ----- login por QR Code -----
  async loginQr(opts: {
    onQr: (url: string, expires: number) => void;
    onPassword: () => Promise<string>;
    onPasswordError: (message: string) => void;
    onError: (message: string) => void;
    abortSignal: AbortSignal;
  }): Promise<UserInfo> {
    await this.ensureConnected();
    let lastPwdErr = '';
    const user = await this.client.signInUserWithQrCode(this.creds, {
      qrCode: async (qr: { token: Buffer; expires: number }) => {
        const url = 'tg://login?token=' + Buffer.from(qr.token).toString('base64url');
        opts.onQr(url, Number(qr.expires));
      },
      password: async () => {
        lastPwdErr = '';
        return opts.onPassword();
      },
      onError: async (err: any) => {
        const m = String(err?.errorMessage || err?.message || '');
        if (/PASSWORD/.test(m)) {
          lastPwdErr = humanError(err);
          opts.onPasswordError(lastPwdErr);
          return opts.abortSignal.aborted;
        }
        opts.onError(humanError(err));
        return opts.abortSignal.aborted;
      },
      abortSignal: opts.abortSignal,
    } as any);
    return this.finishLogin(user);
  }

  // ----- login por telefone + codigo oficial -----
  async sendLoginCode(phone: string): Promise<{ isCodeViaApp: boolean }> {
    await this.ensureConnected();
    const res: any = await this.client.sendCode(this.creds, phone);
    this.phone = phone;
    this.phoneCodeHash = res.phoneCodeHash;
    return { isCodeViaApp: !!res.isCodeViaApp };
  }

  async submitLoginCode(code: string): Promise<{ done: boolean; user?: UserInfo; needPassword?: boolean; hint?: string }> {
    if (!this.phone || !this.phoneCodeHash) throw new Error('Peça um código antes de confirmar.');
    try {
      const res: any = await this.client.invoke(
        new Api.auth.SignIn({ phoneNumber: this.phone, phoneCodeHash: this.phoneCodeHash, phoneCode: code }),
      );
      if (res && res.className === 'auth.Authorization' && res.user) {
        const user = await this.finishLogin(res.user);
        return { done: true, user };
      }
      throw new Error('Resposta inesperada do Telegram: ' + (res?.className || '?'));
    } catch (err: any) {
      const m = String(err?.errorMessage || err?.message || '');
      if (m === 'SESSION_PASSWORD_NEEDED') {
        let hint = '';
        try {
          const pwd: any = await this.client.invoke(new Api.account.GetPassword());
          hint = String(pwd.hint || '');
        } catch {
          hint = '';
        }
        return { done: false, needPassword: true, hint };
      }
      throw err;
    }
  }

  async submitPassword(password: string): Promise<UserInfo> {
    let lastErr: any = null;
    try {
      const user: any = await this.client.signInWithPassword(this.creds, {
        password: async () => password,
        onError: async (err: any) => {
          lastErr = err;
          return true; // interrompe o loop para devolver o erro real
        },
      });
      return this.finishLogin(user);
    } catch (err: any) {
      throw lastErr || err;
    }
  }

  async logout(): Promise<void> {
    try {
      await this.client.logOut();
    } catch {
      // mesmo se falhar, encerramos localmente
    }
    this.sessionString = '';
    this.me = null;
    this.channel = null;
    this.connected = false;
  }

  // ----- canal de armazenamento -----
  async listChannels(): Promise<ChannelListItem[]> {
    const res: any = await this.client.invoke(
      new Api.messages.GetDialogs({
        offsetPeer: new Api.InputPeerEmpty(),
        offsetId: 0,
        offsetDate: 0,
        limit: 100,
        hash: BigInt(0),
      } as any),
    );
    const chats: any[] = res?.chats || [];
    return chats
      .filter((c) => c && c.className === 'Channel')
      .map((c) => ({
        id: String(c.id),
        accessHash: String(c.accessHash),
        title: String(c.title || ''),
        broadcast: !!c.broadcast,
        creator: !!c.creator,
      }));
  }

  setChannel(ref: ChannelRef | null): void {
    this.channel = ref;
  }

  getChannel(): ChannelRef | null {
    return this.channel;
  }

  private peerFor(ref?: ChannelRef | null): any {
    const ch = ref || this.channel;
    if (!ch) throw new Error('Canal ainda não configurado.');
    return new Api.InputPeerChannel({ channelId: BigInt(ch.id), accessHash: BigInt(ch.accessHash) });
  }

  async findOrCreateChannel(): Promise<ChannelRef> {
    const channels = await this.listChannels();
    // so reaproveita canal proprio: evita publicar em um canal de terceiro com o mesmo titulo.
    // aceita o titulo legado "Merlin Drive" para nao orfanar arquivos de versoes anteriores.
    let found = channels.find((c) => c.broadcast && c.creator && c.title === CHANNEL_TITLE)
      || channels.find((c) => c.broadcast && c.creator && c.title === LEGACY_CHANNEL_TITLE);
    if (!found) {
      const created: any = await this.client.invoke(
        new Api.channels.CreateChannel({ title: CHANNEL_TITLE, about: CHANNEL_ABOUT, broadcast: true, megagroup: false } as any),
      );
      const chats: any[] = created?.chats || [];
      const ch = chats.find((c) => c && c.className === 'Channel') || chats[0];
      if (!ch) throw new Error('Não foi possível criar o canal de armazenamento.');
      found = {
        id: String(ch.id),
        accessHash: String(ch.accessHash),
        title: String(ch.title || CHANNEL_TITLE),
        broadcast: true,
        creator: true,
      };
    }
    this.channel = { id: found.id, accessHash: found.accessHash, title: found.title || CHANNEL_TITLE };
    return this.channel;
  }

  // Canal separado para metadados (multiparte e atualizacoes); o canal principal fica so com os arquivos.
  async findOrCreateIndexChannel(create = true): Promise<ChannelRef | null> {
    const channels = await this.listChannels();
    let found = channels.find((c) => c.broadcast && c.creator && c.title === INDEX_CHANNEL_TITLE)
      || channels.find((c) => c.broadcast && c.creator && c.title === LEGACY_INDEX_CHANNEL_TITLE);
    if (!found) {
      if (!create) return null;
      const created: any = await this.client.invoke(
        new Api.channels.CreateChannel({ title: INDEX_CHANNEL_TITLE, about: INDEX_CHANNEL_ABOUT, broadcast: true, megagroup: false } as any),
      );
      const chats: any[] = created?.chats || [];
      const ch = chats.find((c) => c && c.className === 'Channel') || chats[0];
      if (!ch) throw new Error('Não foi possível criar o canal de índice.');
      found = {
        id: String(ch.id),
        accessHash: String(ch.accessHash),
        title: String(ch.title || INDEX_CHANNEL_TITLE),
        broadcast: true,
        creator: true,
      };
    }
    return { id: found.id, accessHash: found.accessHash, title: found.title || INDEX_CHANNEL_TITLE };
  }

  // Renomeia o canal legado "Merlin Drive" para "Merlin Driver" (melhor esforco).
  async renameChannel(ref: ChannelRef, title: string): Promise<ChannelRef> {
    if (ref.title === title) return ref;
    try {
      await this.client.invoke(new Api.channels.EditTitle({ channel: this.peerFor(ref), title } as any));
      return { ...ref, title };
    } catch {
      return ref;
    }
  }

  async deleteMessages(ids: number[], target?: ChannelRef | null): Promise<void> {
    const clean = Array.from(new Set(ids.filter((n) => Number.isFinite(n) && n > 0)));
    if (!clean.length) return;
    for (let i = 0; i < clean.length; i += 100) {
      try {
        await this.client.invoke(new Api.channels.DeleteMessages({ channel: this.peerFor(target), id: clean.slice(i, i + 100) } as any));
      } catch (e: any) {
        // mensagem ja apagada nao impede o fluxo
        if (!/MESSAGE_ID_INVALID|MESSAGE_DELETE_FORBIDDEN/.test(String(e?.errorMessage || ''))) throw e;
      }
    }
  }

  async fetchHistory(minId: number, target?: ChannelRef | null): Promise<HistoryMessage[]> {
    const out: HistoryMessage[] = [];
    let offsetId = 0;
    for (let guard = 0; guard < 5000; guard++) {
      const res: any = await this.client.invoke(
        new Api.messages.GetHistory({
          peer: this.peerFor(target),
          offsetId,
          offsetDate: 0,
          addOffset: 0,
          limit: 100,
          maxId: 0,
          minId,
          hash: BigInt(0),
        } as any),
      );
      const msgs: any[] = (res?.messages || []).filter(
        (m: any) => m && typeof m.id === 'number' && m.className !== 'MessageEmpty' && Number.isFinite(m.id),
      );
      if (!msgs.length) break;
      for (const m of msgs) {
        if (m.id <= minId) continue;
        out.push(this.mapHistoryMessage(m));
      }
      const smallest = Math.min(...msgs.map((m: any) => Number(m.id)));
      if (msgs.length < 100 || smallest <= minId + 1) break;
      if (smallest === offsetId) break;
      offsetId = smallest;
    }
    out.sort((a, b) => a.id - b.id);
    return out;
  }

  mapHistoryMessage(m: any): HistoryMessage {
    let doc: HistoryPartDoc | null = null;
    const date = Number(m?.date || 0);
    const msgId = Number(m?.id || 0);
    const d = m?.media?.document;
    if (d && d.id !== undefined) {
      try {
        doc = docToLocation(d);
      } catch {
        doc = null;
      }
    } else if (m?.media?.photo && m.media.photo.id !== undefined) {
      try {
        doc = photoToLocation(m.media.photo, msgId, date);
      } catch {
        doc = null;
      }
    }
    const text = typeof m.message === 'string' ? m.message : typeof m.text === 'string' ? m.text : '';
    return { id: msgId, date, text, doc };
  }

  // Troca a legenda de uma mensagem de midia (usado para limpar as legendas JSON antigas).
  async editMessageCaption(msgId: number, caption: string, target?: ChannelRef | null): Promise<void> {
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        await this.client.invoke(
          new Api.messages.EditMessage({ peer: this.peerFor(target), id: msgId, message: caption } as any),
        );
        return;
      } catch (e: any) {
        const msg = String(e?.errorMessage || e?.message || '');
        if (/MESSAGE_NOT_MODIFIED/.test(msg)) return;
        const wait = floodWaitMs(e);
        if (wait !== null && attempt < 6) {
          await sleep(wait);
          continue;
        }
        throw e;
      }
    }
  }

  async getMessagesHistory(ids: number[], target?: ChannelRef | null): Promise<HistoryMessage[]> {
    const clean = Array.from(new Set(ids.filter((n) => Number.isInteger(n) && n > 0)));
    const out: HistoryMessage[] = [];
    for (let i = 0; i < clean.length; i += 100) {
      const chunk = clean.slice(i, i + 100);
      const res: any = await this.client.invoke(
        new Api.channels.GetMessages({ channel: this.peerFor(target), id: chunk.map((id) => new Api.InputMessageID({ id })) } as any),
      );
      for (const m of res?.messages || []) {
        if (!m || typeof m.id !== 'number' || m.className === 'MessageEmpty') continue;
        out.push(this.mapHistoryMessage(m));
      }
    }
    return out;
  }

  // Atualiza fileReference/accessHash de uma parte a partir da mensagem original.
  async refreshPartLocation(msgId: number, target?: ChannelRef | null): Promise<HistoryPartDoc | null> {
    try {
      const msgs = await this.getMessagesHistory([msgId], target);
      for (const m of msgs) {
        if (m.doc) return m.doc;
      }
    } catch {
      // tenta de novo via historico se a mensagem foi movida
    }
    return null;
  }

  // ----- upload -----
  async postDocument(
    filePath: string,
    fileName: string,
    fileOffset: number,
    length: number,
    caption: string,
    onProgress: (sentBytes: number) => void,
    target?: ChannelRef | null,
  ): Promise<SentDoc> {
    const size = length;
    if (size <= 0) throw new Error('Arquivos vazios não são suportados.');
    const totalParts = Math.ceil(size / CHUNK);
    const big = size > SMALL_LIMIT;
    const fileId = randomLong();
    const fh = await fsp.open(filePath, 'r');
    try {
      let nextPart = 0;
      let doneBytes = 0;
      let firstErr: any = null;
      const worker = async (): Promise<void> => {
        for (;;) {
          if (firstErr) return;
          const i = nextPart++;
          if (i >= totalParts) return;
          const start = i * CHUNK;
          const len = Math.min(CHUNK, size - start);
          const buf = Buffer.allocUnsafe(len);
          const r = await fh.read(buf, 0, len, fileOffset + start);
          if (r.bytesRead !== len) throw new Error('leitura curta no arquivo local');
          let ok = false;
          let lastErr: any = null;
          for (let attempt = 0; attempt < 8 && !ok; attempt++) {
            try {
              if (big) {
                await this.client.invoke(
                  new Api.upload.SaveBigFilePart({ fileId, filePart: i, fileTotalParts: totalParts, bytes: buf } as any),
                );
              } else {
                await this.client.invoke(new Api.upload.SaveFilePart({ fileId, filePart: i, bytes: buf } as any));
              }
              ok = true;
            } catch (e: any) {
              lastErr = e;
              const wait = floodWaitMs(e);
              await sleep(wait !== null ? wait : Math.min(8000, 600 * (attempt + 1)));
            }
          }
          if (!ok) {
            firstErr = lastErr || new Error('falha ao enviar parte do arquivo');
            return;
          }
          doneBytes += len;
          onProgress(doneBytes);
        }
      };
      const conc = Math.min(3, totalParts);
      await Promise.all(Array.from({ length: conc }, () => worker()));
      if (firstErr) throw firstErr;
    } finally {
      await fh.close().catch(() => undefined);
    }

    const inputFile = big
      ? new Api.InputFileBig({ id: fileId, parts: totalParts, name: fileName } as any)
      : new Api.InputFile({ id: fileId, parts: totalParts, name: fileName, md5Checksum: '' } as any);
    const media = new Api.InputMediaUploadedDocument({
      file: inputFile,
      mimeType: 'application/octet-stream',
      attributes: [new Api.DocumentAttributeFilename({ fileName })],
      forceFile: true,
    } as any);

    let upd: any = null;
    let lastErr: any = null;
    for (let attempt = 0; attempt < 7; attempt++) {
      try {
        upd = await this.client.invoke(
          new Api.messages.SendMedia({ peer: this.peerFor(target), media, message: caption, randomId: randomLong() } as any),
        );
        lastErr = null;
        break;
      } catch (e: any) {
        lastErr = e;
        const wait = floodWaitMs(e);
        await sleep(wait !== null ? wait : Math.min(10000, 1000 * (attempt + 1)));
      }
    }
    if (lastErr) throw lastErr;
    const msg = this.extractSentMessage(upd);
    if (!msg) throw new Error('O Telegram não retornou a mensagem enviada.');
    const d = msg?.media?.document;
    if (!d || d.id === undefined) throw new Error('O Telegram não retornou o documento enviado.');
    const loc = docToLocation(d);
    return { msgId: Number(msg.id), docId: loc.docId, accessHash: loc.accessHash, fileRef: loc.fileRef, dcId: loc.dcId };
  }

  private extractSentMessage(upd: any): any {
    if (!upd) return null;
    const updates: any[] = upd.updates || [];
    for (const u of updates) {
      if (u && u.message && typeof u.message.id === 'number') return u.message;
    }
    if (upd.message && typeof upd.message.id === 'number') return upd.message;
    return null;
  }

  // Mensagem de texto no canal de indice (registros de multiparte / manifesto de atualizacao).
  async sendText(text: string, target?: ChannelRef | null): Promise<number> {
    let lastErr: any = null;
    let upd: any = null;
    for (let attempt = 0; attempt < 7; attempt++) {
      try {
        upd = await this.client.invoke(
          new Api.messages.SendMessage({ peer: this.peerFor(target), message: text, randomId: randomLong() } as any),
        );
        lastErr = null;
        break;
      } catch (e: any) {
        lastErr = e;
        const wait = floodWaitMs(e);
        await sleep(wait !== null ? wait : Math.min(10000, 1000 * (attempt + 1)));
      }
    }
    if (lastErr) throw lastErr;
    const msg = this.extractSentMessage(upd);
    if (msg && typeof msg.id === 'number') return Number(msg.id);
    // UpdateShortSentMessage nao traz o objeto da mensagem, mas traz o id.
    if (upd && upd.id !== undefined) return Number(upd.id);
    throw new Error('O Telegram não retornou a mensagem de texto enviada.');
  }

  // ----- download por faixa -----
  async getFileChunk(loc: FileChunkLocation | HistoryPartDoc, offset: number, limit: number): Promise<Buffer> {
    for (let attempt = 0; ; attempt++) {
      try {
        const ref = Buffer.from(loc.fileRef || '', 'base64');
        const location =
          loc.kind === 'photo'
            ? new Api.InputPhotoFileLocation({
                id: BigInt(loc.docId),
                accessHash: BigInt(loc.accessHash),
                fileReference: ref,
                thumbSize: String((loc as any).thumb || ''),
              })
            : new Api.InputDocumentFileLocation({
                id: BigInt(loc.docId),
                accessHash: BigInt(loc.accessHash),
                fileReference: ref,
                thumbSize: '',
              });
        const res: any = await this.client.invoke(
          new Api.upload.GetFile({
            location,
            offset: BigInt(offset),
            limit,
            cdnSupported: false,
          } as any),
        );
        if (res && (res.className === 'upload.File' || res.bytes)) {
          return Buffer.from(res.bytes || []);
        }
        throw new Error('upload.getFile retornou ' + (res?.className || typeof res));
      } catch (e: any) {
        const wait = floodWaitMs(e);
        if (wait !== null && attempt < 30) {
          await sleep(wait);
          continue;
        }
        throw e;
      }
    }
  }
}
