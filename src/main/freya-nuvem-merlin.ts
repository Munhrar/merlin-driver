// Freya na nuvem no Merlin Driver — aplicada na v1.4.0, depois das contas
// simultaneas (ordem pedida por Daniel). Servico publicado em 31/12/2026.
//
// Por que .ts: o Merlin Driver é Electron + TypeScript (src/main/*.ts,
// empacotado com esbuild para Node 22). Este módulo foi feito para viver em
// src/main/ ao lado de categorize.ts/config.ts, sem importar Electron —
// assim ele é testável fora do app e a persistência entra por injeção.
//
// Regras de privacidade (não afrouxar):
// - Desligado por padrão. Só liga depois que a pessoa lê e aceita o aviso.
// - Só envia sob clique explícito da pessoa (quem chama é o botão da tela;
//   nada aqui roda sozinho, em segundo plano ou na sincronização).
// - Só vão nomes de arquivo, categorias e datas — nunca o conteúdo do
//   arquivo, nunca sessão, nunca conta, nunca o telefone/e-mail das pastas
//   de conta ("Arquivos do <telefone>", "Email <endereço>"). O filtro abaixo
//   remove padrões de telefone/e-mail de qualquer texto antes de enviar.
// - Sugerir organização é só sugestão em texto: este módulo não move,
//   renomeia nem apaga arquivo nenhum.
// - Sem chave nenhuma no cliente: quem guarda chave é o serviço.

export const FREYA_NUVEM_URL =
  // URL publicada do serviço (único lugar).
  'https://orion-freya-nuvem.cmteduandrade.workers.dev/freya';

export const AVISO_PRIVACIDADE_FREYA_MERLIN =
  'A Freya é uma ajuda gratuita que funciona na nuvem do Orion, sem você ' +
  'configurar nada e sem chave. Ela vem desligada: só funciona se você ' +
  'aceitar este aviso, e só quando você clicar num botão dela. ' +
  'O que sai do seu computador: apenas os nomes dos arquivos, as categorias ' +
  'e as datas, ou o texto do erro que você pedir para explicar. ' +
  'O que NUNCA sai: o conteúdo dos seus arquivos, suas contas, suas sessões ' +
  'do Telegram e do Google Drive, seu telefone e seu e-mail — os nomes são ' +
  'limpos de telefone e e-mail antes de qualquer envio. ' +
  'A Freya só sugere e explica: ela nunca move, renomeia ou apaga arquivo ' +
  'sozinha. Nada fica guardado no serviço. Você pode desligar quando ' +
  'quiser, e o Merlin Driver continua funcionando igual sem ela.';

const MAX_TEXTO = 11000; // folga abaixo do limite de 12.000 do serviço
const MAX_ITENS = 300;
const TIMEOUT_MS = 30000;

export type AcaoFreyaMerlin =
  | 'busca-arquivos'
  | 'sugerir-organizacao'
  | 'explicar-erro-sync';

export interface ArquivoParaFreya {
  nome: string;
  categoria?: string;
  data?: string; // ISO ou AAAA-MM-DD; só a data é aproveitada
}

export interface EstadoFreyaMerlin {
  ligada: boolean;
  avisoAceito: boolean;
  instalacao: string; // id anônimo, gerado uma vez; não identifica a pessoa
}

export interface OpcoesFreyaMerlin {
  // Persistência injetada pelo app (ex.: campos novos no settings.json via
  // config.ts). Sem ela, o estado vive só na memória — serve para teste.
  carregarEstado?: () => EstadoFreyaMerlin | null;
  salvarEstado?: (estado: EstadoFreyaMerlin) => void;
  // Só para teste/desenvolvimento. No app, não passar: vale FREYA_NUVEM_URL.
  url?: string;
  fetchFn?: typeof fetch;
}

export class ErroFreyaMerlin extends Error {}

// ---------------------------------------------------------------------------
// Filtro de privacidade: remove e-mail, telefone e trechos com cara de
// sessão/token de qualquer texto que fosse sair do computador.
// ---------------------------------------------------------------------------

const RE_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// +55 92 99999-8888, +1 (415) 555-0132 etc.
const RE_FONE_INTERNACIONAL =
  /\+\d{1,3}[\s().-]*\d{2,3}[\s().-]*\d{4,5}[\s.-]*\d{4}\b/g;
// 55 92 99999 8888 (sem o +)
const RE_FONE_COM_DDI = /\b\d{2}\s\d{2}\s9?\d{4}[\s.-]\d{4}\b/g;
// (92) 99999-8888, 92 9999-8888, 92.99999.8888
const RE_FONE_FORMATADO = /\(?\d{2}\)?[\s.-]9?\d{4}[\s.-]\d{4}\b/g;
// 92999998888, 5592999998888 e afins (10 a 13 dígitos seguidos)
const RE_DIGITOS_LONGOS = /\b\d{10,13}\b/g;
// Resto de pasta de conta depois da limpeza: "Arquivos do [telefone removido]"
const RE_PASTA_DE_CONTA =
  /\b(?:arquivos do|e-?mail)\s*[:\-]?\s*\[(?:telefone|e-mail) removido\]/gi;
// Sequência longa sem espaços com cara de sessão/token/chave.
const RE_TOKEN_LONGO = /\b[A-Za-z0-9_-]{40,}\b/g;

export function filtrarTextoPrivado(texto: string): string {
  return String(texto ?? '')
    .replace(RE_EMAIL, '[e-mail removido]')
    .replace(RE_FONE_INTERNACIONAL, '[telefone removido]')
    .replace(RE_FONE_COM_DDI, '[telefone removido]')
    .replace(RE_FONE_FORMATADO, '[telefone removido]')
    .replace(RE_DIGITOS_LONGOS, '[telefone removido]')
    .replace(RE_PASTA_DE_CONTA, '[conta removida]')
    .replace(RE_TOKEN_LONGO, '[removido]');
}

// Só o nome final do arquivo: caminho e pasta de conta ficam para trás.
export function limparNomeArquivo(nome: string): string {
  const partes = String(nome ?? '').replace(/\\/g, '/').split('/').filter(Boolean);
  const base = partes.length ? partes[partes.length - 1] : '';
  return filtrarTextoPrivado(base).trim().slice(0, 200);
}

function limparCategoria(categoria?: string): string {
  return filtrarTextoPrivado(String(categoria ?? '')).trim().slice(0, 40);
}

function limparData(data?: string): string {
  const m = String(data ?? '').match(/\d{4}-\d{2}-\d{2}/);
  return m ? m[0] : '';
}

function linhaDoArquivo(item: ArquivoParaFreya): string | null {
  const nome = limparNomeArquivo(item?.nome ?? '');
  if (!nome) return null;
  const categoria = limparCategoria(item.categoria);
  const data = limparData(item.data);
  const extras = [categoria, data].filter(Boolean).join(' | ');
  return extras ? `- ${nome} | ${extras}` : `- ${nome}`;
}

// Monta a lista respeitando o limite do serviço; diz quantos ficaram fora.
function montarLista(itens: ArquivoParaFreya[], cabecalho: string): string {
  const linhas: string[] = [];
  let tamanho = cabecalho.length;
  let fora = 0;
  for (const item of (itens ?? []).slice(0, MAX_ITENS)) {
    const linha = linhaDoArquivo(item);
    if (!linha) continue;
    if (tamanho + linha.length + 1 > MAX_TEXTO) {
      fora++;
      continue;
    }
    linhas.push(linha);
    tamanho += linha.length + 1;
  }
  fora += Math.max(0, (itens ?? []).length - MAX_ITENS);
  const rodape = fora > 0 ? `\n(+ ${fora} arquivos fora da lista pelo limite)` : '';
  return `${cabecalho}\n${linhas.join('\n')}${rodape}`;
}

// ---------------------------------------------------------------------------
// Cliente
// ---------------------------------------------------------------------------

function estadoPadrao(): EstadoFreyaMerlin {
  return {
    ligada: false, // padrão desligado até o aviso ser aceito
    avisoAceito: false,
    instalacao: 'inst-' + globalThis.crypto.randomUUID(),
  };
}

export function criarFreyaNuvemMerlin(opcoes: OpcoesFreyaMerlin = {}) {
  const url = opcoes.url ?? FREYA_NUVEM_URL;
  const fetchFn = opcoes.fetchFn ?? globalThis.fetch;
  let estado: EstadoFreyaMerlin =
    opcoes.carregarEstado?.() ?? estadoPadrao();
  if (!estado.instalacao) estado = { ...estado, instalacao: estadoPadrao().instalacao };

  function salvar(): void {
    opcoes.salvarEstado?.({ ...estado });
  }

  function exigirLigada(): void {
    if (!estado.avisoAceito || !estado.ligada) {
      throw new ErroFreyaMerlin(
        'A Freya está desligada. Para usar, leia o aviso de privacidade e ligue a Freya nas configurações.',
      );
    }
    if (url.includes('TROCAR')) {
      throw new ErroFreyaMerlin(
        'A Freya na nuvem ainda não foi publicada. Seus arquivos continuam normais sem ela.',
      );
    }
  }

  async function chamar(acao: AcaoFreyaMerlin, texto: string): Promise<string> {
    exigirLigada(); // desligada = nem tenta a rede
    let resposta: Response;
    try {
      resposta = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          app: 'merlin-driver',
          acao,
          texto: texto.slice(0, MAX_TEXTO),
          instalacao: estado.instalacao,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new ErroFreyaMerlin(
        'Não consegui falar com a Freya agora. Confira sua internet e tente de novo em instantes — seus arquivos não foram afetados.',
      );
    }
    const dados = (await resposta.json().catch(() => null)) as
      | { ok?: boolean; resposta?: string; mensagem?: string }
      | null;
    if (!resposta.ok || !dados?.ok || !dados.resposta) {
      throw new ErroFreyaMerlin(
        dados?.mensagem ||
          'A Freya não respondeu agora. Tente de novo em instantes — seus arquivos não foram afetados.',
      );
    }
    return String(dados.resposta).trim();
  }

  return {
    estado(): EstadoFreyaMerlin {
      return { ...estado };
    },

    // Chamar só depois de mostrar AVISO_PRIVACIDADE_FREYA_MERLIN e a pessoa
    // aceitar. Aceitar o aviso é o que liga a Freya.
    aceitarAvisoELigar(): void {
      estado = { ...estado, avisoAceito: true, ligada: true };
      salvar();
    },

    desligar(): void {
      estado = { ...estado, ligada: false };
      salvar();
    },

    // Busca por linguagem natural usando só nomes/categorias/datas.
    // nomesCategoriasDatas: itens do índice local, montados por quem chama.
    async buscaArquivos(
      pedido: string,
      nomesCategoriasDatas: ArquivoParaFreya[],
    ): Promise<string> {
      const pedidoLimpo = filtrarTextoPrivado(String(pedido ?? '')).trim().slice(0, 500);
      if (!pedidoLimpo) {
        throw new ErroFreyaMerlin('Escreva o que você está procurando, por exemplo: "o PDF do contrato do mês passado".');
      }
      const texto = montarLista(
        nomesCategoriasDatas,
        `A pessoa procura: ${pedidoLimpo}\nArquivos (nome | categoria | data):`,
      );
      return chamar('busca-arquivos', texto);
    },

    // Só sugere em texto. Nunca move, renomeia ou apaga — quem decide e
    // executa é a pessoa, pelas funções que o Merlin já tem.
    async sugerirOrganizacao(nomes: Array<string | ArquivoParaFreya>): Promise<string> {
      const itens = (nomes ?? []).map((n) => (typeof n === 'string' ? { nome: n } : n));
      const texto = montarLista(
        itens,
        'Sugira como organizar estes arquivos em pastas. É só sugestão: nada será movido automaticamente.\nArquivos (nome | categoria | data):',
      );
      return chamar('sugerir-organizacao', texto);
    },

    // Explica um erro de sincronização em português simples. O texto do erro
    // passa pelo mesmo filtro (pode conter e-mail/telefone/caminho de conta).
    async explicarErroSync(textoErro: string): Promise<string> {
      const limpo = filtrarTextoPrivado(String(textoErro ?? '')).trim().slice(0, 4000);
      if (!limpo) {
        throw new ErroFreyaMerlin('Não veio nenhum erro para explicar.');
      }
      return chamar('explicar-erro-sync', limpo);
    },
  };
}

export type FreyaNuvemMerlin = ReturnType<typeof criarFreyaNuvemMerlin>;
