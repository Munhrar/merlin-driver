# Provedores de armazenamento

O Merlin Driver guarda arquivos em **provedores**: Telegram (canal privado) e
Google Drive. Arquivos de provedores diferentes convivem na mesma
lista/categorias, com selo de origem. O núcleo (placeholders CfAPI no Windows,
pasta sincronizada no Linux, painel web, renomear/lixeira/excluir) não sabe
qual provedor guardou cada arquivo — ele só chama a interface comum.

## Interface (`src/main/providers/types.ts`)

Todo provedor externo implementa `StorageProvider`:

- `connect()` / `disconnect()` / `isConnected()` / `accountLabel()`
  (desconectar apaga só o token local; arquivos remotos ficam)
- `quota()` → espaço usado/total
- `list()` → arquivos dentro da pasta própria **Merlin Driver**, com caminho
  relativo (`Fotos/x.jpg`), tamanho, mtime (segundos), revisão (`rev`) e
  `trashed` quando estiver na lixeira remota
- `changesSince(cursor)` → mudanças desde um ponto (ex.: Drive Changes API),
  com ids excluídos
- `upload(absPath, relPath, onProgress)` → cria as subpastas do caminho e
  envia (resumível/sessão para arquivos grandes)
- `downloadRange(remoteId, start, length, onChunk)` → faixa de bytes
  (placeholder, painel web e streaming usam isso)
- `rename(remoteId, newName, relPath)`, `trash(remoteId)`,
  `restore(remoteId, relPath)`, `deletePermanent(remoteId)`

Regras da casa:

- **Sem Electron nos provedores**: `openExternal` e `TokenStore` são injetados;
  assim dá para testar com mock (`scripts/test-providers.mjs`).
- **Tokens só cifrados** (`safeStorage`: DPAPI/chaveiro). Sem cofre, não salva.
- **Credenciais do app** (client_id/secret) vêm de `config.local.json` no build
  ou de secrets do GitHub Actions — nunca do código-fonte.
- **Retry com backoff** em 429/5xx, respeitando `Retry-After`.
- Identidade estável do arquivo no índice: `(provedor, remoteId)`. Mudança
  externa de conteúdo (rev/tamanho) recria placeholder/cópia; exclusão externa
  remove do índice; lixeira remota aparece na Lixeira do Merlin.

## Adicionar um provedor novo (Dropbox, MEGA, WebDAV, S3…)

1. Crie `src/main/providers/<servico>.ts` implementando `StorageProvider`
   (use `google-drive.ts` como molde; OAuth PKCE + loopback fica
   em `oauth.ts`).
2. Registre em `src/main/providers/registry.ts`: entrada no `PROVIDER_CATALOG`
   e na fábrica `createProviders`. É só isso — núcleo, UI, painel web,
   placeholders e sincronização passam a enxergar o provedor novo.
3. Se precisar de credencial do app, adicione o campo em `ApiConfig`
   (`src/main/config.ts`), em `scripts/prepare-resources.mjs` e, para o build
   automático, um secret novo no workflow.
4. Cubra com mock em `scripts/test-providers.mjs` (listar/enviar/baixar/
   renomear/lixeira/restaurar/excluir/cota/mudanças).
5. Documente escopos e como criar as credenciais no README.

O Telegram é o provedor original e segue o caminho próprio dele (canal +
índice de metadados); ele aparece no mesmo catálogo e na mesma tela de
provedores, mas não passa pela interface externa porque o modelo dele
(partes, registros no canal de índice, atualizações) é mais rico.
