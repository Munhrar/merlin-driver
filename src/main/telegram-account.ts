// Conta do Telegram (etapa 1 do multi-contas): concentra, por conta, o
// servico, canais, cursores, login e FLOOD_WAIT. Nesta etapa existe UMA
// conta (id "telegram", a principal) e nada muda para o usuario: mesma
// sessao (session.bin), mesmos canais em settings, mesmas chaves de cursor
// no indice. Contas novas (telegram-2...) entram na etapa 2 reusando esta
// classe, cada uma com suas dependencias (sessao/canais/cursores proprios).
import type { ChannelRef } from './config';
import { floodWaitMs, sleep, TelegramService, type HistoryPartDoc, type UserInfo } from './telegram';

export interface AuthSnapshot {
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

export function emptyAuthSnapshot(): AuthSnapshot {
  return {
    qrUrl: null,
    qrDataUrl: null,
    qrExpires: 0,
    qrActive: false,
    waitingPassword: false,
    passwordHint: '',
    passwordScope: '',
    waitingCode: false,
    codeViaApp: false,
    phone: '',
  };
}

// Dependencias injetadas pelo nucleo (sem import circular com core.ts).
// Para a conta principal, canal/indice leem e gravam nos campos atuais de
// settings e os cursores nas chaves atuais do db — formato inalterado.
export interface TelegramAccountDeps {
  getChannel: () => ChannelRef | null;
  setChannel: (ref: ChannelRef | null) => void;
  getIndexChannel: () => ChannelRef | null;
  setIndexChannel: (ref: ChannelRef | null) => void;
  getCursor: () => number;
  setCursor: (v: number) => void;
  getIdxCursor: () => number;
  setIdxCursor: (v: number) => void;
  loadSession: () => string;
  saveSession: (session: string) => void;
  clearSession: () => void;
}

export class TelegramAccount {
  readonly id: string;
  service: TelegramService | null = null;
  loggedIn = false;
  user: UserInfo | null = null;

  // estado/fluxo de login desta conta
  authAbort: AbortController | null = null;
  authFlow: 'qr' | 'phone' | 'none' = 'none';
  pendingPwResolve: ((pwd: string) => void) | null = null;
  auth: AuthSnapshot = emptyAuthSnapshot();

  // caches/registros ligados aos canais desta conta
  indexRecordMsgs = new Map<string, number>(); // fileId -> msgId do registro k:"m" no canal de indice
  manifestMsgId = 0;
  indexLookupDone = false; // ja procurou canal de indice existente nesta sessao
  mainDocsCache = new Map<number, HistoryPartDoc>();
  indexDocsCache = new Map<number, HistoryPartDoc>();

  // FLOOD_WAIT proprio: uma conta limitada nao trava as outras (etapa 2+).
  private floodUntil = 0;

  constructor(id: string, private deps: TelegramAccountDeps) {
    this.id = id;
  }

  get channel(): ChannelRef | null {
    return this.deps.getChannel();
  }
  set channel(ref: ChannelRef | null) {
    this.deps.setChannel(ref);
  }
  get indexChannel(): ChannelRef | null {
    return this.deps.getIndexChannel();
  }
  set indexChannel(ref: ChannelRef | null) {
    this.deps.setIndexChannel(ref);
  }

  get cursor(): number {
    return this.deps.getCursor();
  }
  set cursor(v: number) {
    this.deps.setCursor(v);
  }
  get idxCursor(): number {
    return this.deps.getIdxCursor();
  }
  set idxCursor(v: number) {
    this.deps.setIdxCursor(v);
  }

  loadSession(): string {
    return this.deps.loadSession();
  }
  saveSession(session: string): void {
    this.deps.saveSession(session);
  }
  clearSession(): void {
    this.deps.clearSession();
  }

  createService(apiId: number, apiHash: string, session: string): TelegramService {
    return new TelegramService(apiId, apiHash, session);
  }

  // Registra um FLOOD_WAIT desta conta; devolve a espera em ms (ou null).
  noteFlood(err: any): number | null {
    const wait = floodWaitMs(err);
    if (wait !== null) this.floodUntil = Math.max(this.floodUntil, Date.now() + wait);
    return wait;
  }

  async waitFlood(): Promise<void> {
    const rest = this.floodUntil - Date.now();
    if (rest > 0) await sleep(rest);
  }

  // Chamada ao Telegram com FLOOD_WAIT desta conta: espera o limite proprio
  // antes e, se tomar FLOOD_WAIT, registra e tenta de novo (outras contas
  // nao sao afetadas). Erro que nao e flood sobe na hora.
  async call<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      await this.waitFlood();
      try {
        return await fn();
      } catch (e) {
        const wait = this.noteFlood(e);
        if (wait === null || attempt >= tries - 1) throw e;
      }
    }
  }
}
