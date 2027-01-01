// Registro aberto de provedores de armazenamento do Merlin Driver.
//
// `PROVIDER_CATALOG` descreve o que existe (inclusive o Telegram, que e o
// provedor interno e nao e criado por aqui). `createProviders` instancia os
// provedores externos registrados; novos provedores entram com
// `registerProvider` sem mexer no nucleo.

import { GoogleDriveProvider } from './google-drive';
import type {
  FetchFn,
  OpenExternal,
  ProviderAppConfig,
  StorageProvider,
  TokenStore,
} from './types';

export interface ProviderCatalogEntry {
  id: string;
  label: string;
  description: string;
  /** true = provedor interno do app (nao instanciado por este registro). */
  builtin: boolean;
  /** Campos de config.local.json necessarios para conectar (vazio = nenhum). */
  configFields: string[];
}

export const PROVIDER_CATALOG: ProviderCatalogEntry[] = [
  {
    id: 'telegram',
    label: 'Telegram',
    description: 'Armazenamento no canal privado do Telegram (provedor interno).',
    builtin: true,
    configFields: [],
  },
  {
    id: 'google-drive',
    label: 'Google Drive',
    description:
      'Pasta "Merlin Driver" no Google Drive da conta conectada (escopo drive.file).',
    builtin: false,
    configFields: ['googleClientId', 'googleClientSecret'],
  },
];

export type ProviderFactory = (
  config: ProviderAppConfig,
  tokenStore: TokenStore,
  openExternal: OpenExternal,
  fetchFn?: FetchFn,
  id?: string,
) => StorageProvider;

const factories = new Map<string, ProviderFactory>([
  [
    'google-drive',
    (config, tokenStore, openExternal, fetchFn, id) =>
      new GoogleDriveProvider(config, tokenStore, openExternal, fetchFn, id || 'google-drive'),
  ],
]);

/**
 * Registra (ou substitui) a fabrica de um provedor externo.
 * O id deve ser estavel: ele e a chave do token no TokenStore.
 */
export function registerProvider(id: string, factory: ProviderFactory): void {
  if (!id || typeof factory !== 'function') {
    throw new Error('registerProvider: informe um id e uma fabrica validos.');
  }
  factories.set(id, factory);
}

const defaultOpenExternal: OpenExternal = async () => {
  throw new Error(
    'Abertura do navegador nao configurada: quem integra os provedores precisa ' +
      'passar openExternal para createProviders.',
  );
};

/** Cria um provedor pelo id, ou lanca erro se o id nao estiver registrado. */
export function createProvider(
  id: string,
  config: ProviderAppConfig,
  tokenStore: TokenStore,
  openExternal: OpenExternal = defaultOpenExternal,
  fetchFn?: FetchFn,
): StorageProvider {
  // Contas extras do Drive: google-drive-2, google-drive-3... usam a mesma
  // fabrica, com token proprio (chave = id no TokenStore).
  const factory = factories.get(id) || (/^google-drive-\d+$/.test(id) ? factories.get('google-drive') : undefined);
  if (!factory) {
    throw new Error(
      `Provedor desconhecido: "${id}". Registrados: ${[...factories.keys()].join(', ')}.`,
    );
  }
  return factory(config, tokenStore, openExternal, fetchFn, id);
}

/**
 * Instancia todos os provedores externos registrados (Google Drive e os
 * registrados depois via registerProvider), nessa ordem.
 */
export function createProviders(
  config: ProviderAppConfig,
  tokenStore: TokenStore,
  openExternal: OpenExternal = defaultOpenExternal,
  fetchFn?: FetchFn,
): StorageProvider[] {
  return [...factories.keys()].map((id) =>
    createProvider(id, config, tokenStore, openExternal, fetchFn),
  );
}
