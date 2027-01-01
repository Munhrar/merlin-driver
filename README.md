<p align="center">
  <img src="banner.png" alt="Merlin Driver" width="100%">
</p>

# Merlin Driver

Telegram e Google Drive como armazenamento em nuvem, numa lista só. No **Windows**, **placeholders nativos** (Cloud Files API / CfAPI): os arquivos aparecem no Explorer e ocupam **quase nada** no disco até serem abertos. No **Linux** (desde a v1.3.2), uma **pasta sincronizada** com a mesma organização por categorias e download sob demanda pelo app/painel web. O conteúdo vive nas **suas próprias contas** — canal privado do Telegram e/ou pasta **Merlin Driver** no Google Drive; o Merlin Driver mantém apenas um índice local com metadados.

**Novidades da v1.4.0 — várias contas ao mesmo tempo + Freya**

- **Contas simultâneas:** duas ou mais contas do **Telegram** e do **Google Drive** ativas ao mesmo tempo (não é alternar). Cada conta nova tem pasta própria na unidade/pasta escolhida — **“Arquivos do <telefone>”** e **“Email <endereço>”** — e arquivo colocado na pasta de uma conta vai **só para ela**, nunca para outra. A conta principal mantém o layout de categorias de sempre, sem mover nada.
- **Tela de contas:** cartão **Contas conectadas** lista todas, com botões **Adicionar outra conta do Telegram/Google Drive** e **Desconectar esta conta** (apaga só a sessão/token e os registros locais daquela conta; arquivos remotos e as outras contas ficam).
- **Sem colisão entre contas:** o índice separa por conta; nome repetido na mesma conta ganha sufixo visível **“(2)”**, nunca sobrescreve em silêncio. Migração da v1.3.4 com backup antes (`settings.json.bak-1.3.4`, `index.db.bak-1.3.4`) e conta atual virando a principal com os mesmos canais, cursores e sessão.
- **Painel web** enxerga os arquivos de **todas** as contas (aviso na tela e no painel) e mostra a conta de cada arquivo.
- **Freya na nuvem** (desligada por padrão): busca por nome de arquivo e sugestão de organização só sob clique, só com nomes/categorias/datas — telefone e e-mail são removidos antes de qualquer envio, e ela nunca move nem apaga nada sozinha. Desligável a qualquer momento.
- **Atualização** continua sendo do app/conta principal, uma vez só, valendo para todas as contas.

**Inclui a v1.3.4 — correção da janela vazia + limpeza da release**

- **Correção importante:** a v1.3.3 podia abrir com a **janela totalmente escura/vazia** (só o fundo, sem conteúdo). A causa era interna: a lista de provedores (Telegram/Google Drive) era guardada no formato errado e a montagem do estado da tela falhava antes de qualquer tela aparecer. Corrigido — a tela principal/login abre normalmente, com o cartão **Provedores de armazenamento**.
- **A tela nunca mais fica vazia:** abertura mostra uma tela inicial de carregamento; se algo falhar ao carregar o estado, aparece o erro com botão **Tentar de novo**. Erro de um provedor (ex.: Google Drive indisponível) vira aviso no cartão dele e não derruba o app — o Telegram segue funcionando.
- **Limpeza automática da pasta `release/`:** ao gerar uma nova versão (`npm run dist`, `dist:nsis`, `dist:msi`, `dist:linux`, `dist:linux:appimage`), os instaladores e blockmaps de **versões anteriores** são apagados antes do build (`MerlinDriver-Setup-<versão>.exe/.msi`, `MerlinDriver-<versão>.AppImage/.deb` e `.blockmap` correspondentes). Outros arquivos e subpastas da `release/` não são tocados.
- **Release em 1 clique no GitHub:** o workflow **Lançar versão (Windows + Linux)** roda os testes, gera os 4 instaladores (`.exe`, `.msi`, AppImage e `.deb`) nos servidores do GitHub e publica a release sozinho, com as notas tiradas destas novidades. Nada de digitar comandos nem subir instalador na mão — veja [Lançar versão nova em 1 clique](#lançar-versão-nova-em-1-clique-github-actions).

**Inclui a v1.3.3 — Google Drive**

- **Dois provedores, uma lista só:** Telegram e **Google Drive** convivem nas mesmas categorias, com selo de origem em cada arquivo. Placeholders CfAPI (Windows), pasta sincronizada (Linux), painel web com streaming, renomear/lixeira/excluir, manter neste dispositivo, liberar espaço e sincronização seletiva funcionam para os dois.
- **Conectar pelo cartão Provedores:** login oficial OAuth no navegador do sistema (PKCE), tokens cifrados no cofre do sistema (DPAPI/chaveiro) e nunca em texto puro. Desconectar apaga só o token deste computador — os arquivos remotos ficam. Dá para usar só o Google Drive, sem Telegram.
- **Destino dos arquivos novos:** provedor **padrão** para importações e envio automático, com **exceção por categoria** (ex.: Fotos no Google Drive, Vídeos no Telegram).
- **Pasta própria no serviço:** o Merlin cria/usa a pasta **Merlin Driver** no Google Drive, espelhando as categorias. Upload resumível para arquivos grandes, download por faixa, lixeira do próprio serviço e cota/espaço no cartão do provedor.
- **Mudanças externas detectadas:** arquivo alterado, renomeado, movido para a lixeira ou excluído pelo celular aparece na sincronização sem duplicar e sem ressuscitar excluído.
- **Arquitetura aberta:** qualquer outro serviço similar (Dropbox, MEGA, WebDAV, S3…) entra depois seguindo o mesmo molde de provedor, sem mexer no núcleo — guia em [docs/provedores.md](docs/provedores.md).

**Inclui a v1.3.2 — Linux (AppImage/.deb)**


- **Primeira etapa do port para Linux:** AppImage e pacote `.deb` x64 com a mesma identidade (nome, ícone, categorias). Login por QR/código, canal/índice, painel web local com streaming, renomear/lixeira/excluir, importação e envio automático da pasta funcionam como no Windows.
- **Pasta sincronizada (sem placeholder nativo nesta etapa):** o Linux não tem CfAPI; arquivo não baixado não aparece no gerenciador de arquivos, só no app e no painel web. Abrir pelo app ou **Manter neste dispositivo** baixa para a pasta; **Liberar espaço** apaga a cópia local. Arquivo novo colocado na pasta sobe sozinho e a cópia local é mantida na pasta da categoria. Placeholder via FUSE é etapa futura.
- **Login salvo no Linux:** sessão cifrada pelo chaveiro do sistema (GNOME Keyring/KWallet) via `safeStorage`; sem chaveiro na sessão gráfica, fallback documentado em arquivo `0600` só do usuário. Dados em `~/.config/Merlin Driver`, preservados em atualização.
- **Autoatualização no AppImage:** mesmo canal/manifesto (área `.updates/linux`, separada da do Windows): baixa em segundo plano, confere tamanho/SHA-256, avisa com contagem/adiar, fecha sozinho, substitui o AppImage antigo apagando a velha (rename atômico), reabre e mantém login/dados. Rodando via `.deb` ou com a pasta do AppImage sem permissão de escrita, ele avisa e não substitui nada — atualize manualmente.
- **Bandeja e início automático:** ícone na bandeja (onde o ambiente suporta) e entrada XDG em `~/.config/autostart` para iniciar em segundo plano com a sessão gráfica.
- O Windows não muda: CfAPI, unidade na primeira letra livre e instaladores NSIS/MSI seguem iguais.

**Inclui a v1.3.1:**

- **Autoatualização silenciosa:** ligada por padrão (liga/desliga no painel **Atualizações**). O app verifica ao sincronizar e a cada 30 minutos, baixa a nova versão em segundo plano pelo próprio canal, confere tamanho e SHA-256 e instala em silêncio **removendo a versão antiga** (upgrade NSIS/MSI), limpando o instalador temporário e reabrindo sozinho. Se houver transferência ativa, a instalação espera ela terminar. Antes de fechar, avisa na janela e na bandeja com contagem regressiva de 30 segundos e opção de **adiar 1 hora**; sem resposta, fecha graciosamente sozinho (e, se travar, encerra somente os processos do próprio Merlin). **O login salvo é mantido:** a sessão (`session.bin` cifrado com DPAPI), `settings.json`, `index.db` e a pasta de placeholders nunca são tocados pela atualização nem pela remoção da versão velha. Se a instalação falhar, a versão atual continua funcionando e a nova tentativa automática da mesma versão espera 24 horas (dá para tentar manualmente no painel).

**Inclui a v1.3.0:**

- **Painel web local:** servidor HTTP embutido no app (somente `127.0.0.1` por padrão, porta configurável, protegido por token mostrado na tela; acesso pela rede local é opcional e continua exigindo o token). No navegador dá para listar e buscar arquivos, baixar, assistir a vídeos, ouvir músicas e ver fotos com streaming por faixa (HTTP Range), além de renomear, mover para a lixeira, restaurar e excluir. Liga/desliga no cartão **Painel web local** da tela principal. O conceito de painel no navegador foi inspirado no [NebulaFTP](https://github.com/samucamg/NebulaFTP), de samucamg (licença MIT) — código original do Merlin, créditos em [NOTICE.md](NOTICE.md), no rodapé do app e do painel.
- **Renomear, lixeira e excluir:** cada arquivo ganhou **Renomear** e **Lixeira** no app e no painel web. A lixeira é uma pasta `Lixeira` com **Restaurar** e **Excluir de vez** (com confirmação; apaga as mensagens do arquivo no Telegram). Renomear/lixeira/restaurar são operações lógicas persistidas no canal de índice (registro `k:"r"`), então valem em outros computadores da mesma conta e sobrevivem à reconstrução do índice; o documento no Telegram não é reenviado. A exclusão definitiva deixa uma lápide `k:"d"` para o arquivo não ressuscitar.
- **Unidade virtual na primeira letra livre:** a unidade não fica mais presa à letra `H:`. O app escolhe a **primeira letra livre** do Windows (de `D:` a `Z:`, nunca `A:`/`B:`/`C:`), guarda a letra escolhida nas configurações e a reusa enquanto estiver livre; se estiver ocupada (outro disco, pendrive, rede), escolhe outra letra livre e atualiza registro do Windows, remontagem no logon e interface (o botão mostra a letra real, ex.: **Abrir X:**).

**Inclui a v1.2.4:**

- **Envio pelo Explorer sempre deixa a pasta Desmarcada:** arquivo ou pasta colocado no Merlin Driver é enviado à nuvem do Telegram e a categoria fica **Desmarcada** neste computador por padrão — sem placeholder local do que acabou de subir. O envio não depende de a pasta estar marcada.
- **Aviso ao enviar (copiar x recortar):** ao enviar um arquivo pelo Explorer, o app avisa que apenas a cópia **dentro do Merlin Driver** é apagada depois do envio e que o original fora dele não é afetado. A recomendação é **copiar e colar** para dentro do Merlin Driver, para manter o original intacto; **recortar e colar** também funciona, mas move o arquivo para dentro do Merlin (depois do envio, não fica cópia local dele).
- **Versão sequencial automática:** `npm run bump` avança a versão para o próximo número da sequência a partir do `package.json` (1.2.3 → 1.2.4 → 1.2.5…), atualizando `package.json`, `package-lock.json`, o `appVersion` e as referências no README. Para redefinir a base (ex.: 2.0.0), rode `npm run bump -- 2.0.0`; os próximos bumps continuam a contagem a partir desse número.

**Inclui a v1.2.3:**

- **Correção da sincronização de arquivos novos:** o botão **Sincronizar** (e o polling automático) agora também varre a pasta local, então arquivo colocado pelo Explorer sobe mesmo se o aviso do sistema de arquivos não disparar. E um arquivo novo **não é mais ignorado quando a categoria dele está “Desmarcada”** neste computador (a chave liga/desliga controla apenas o espelho local): nesse caso a categoria é reativada, o arquivo é enviado ao canal e vira placeholder na pasta certa.

**Inclui a v1.2.2:**

- **Sincroniza em segundo plano (sem janela aberta):** fechar a janela do Merlin Driver agora apenas esconde o app na **bandeja do Windows**. Ele continua observando a pasta e enviando ao Telegram o que for criado no Explorer. O app também se registra para **iniciar junto com o Windows** em segundo plano (sem janela); clique no ícone da bandeja para abrir, sincronizar na hora ou escolher **Sair do Merlin Driver** (encerra de verdade até o próximo logon). Enquanto o processo estiver na bandeja, não é preciso deixar a janela aberta.

**Inclui a v1.2.1 e v1.2.0:**

- **Arquivos criados no Explorer sobem sozinhos:** o app agora observa a pasta do Merlin Driver (watchdog do sistema de arquivos + varredura a cada 2,5 s). Qualquer arquivo novo criado/colado na pasta raiz, em uma categoria (ex.: `Aplicativos`) ou em uma subpasta é detectado, espera a cópia estabilizar, é classificado pela extensão, enviado ao canal principal e vira placeholder CfAPI — sem precisar clicar em **Sincronizar**. Pastas locais criadas no Explorer (mesmo vazias) aparecem no app como “Pasta local · aguardando arquivos”.
- **Nome da unidade virtual corrigido:** o Explorer agora exibe **Merlin Driver (H:)** em “Este Computador” (o nome vem de `_LabelFromReg` em `MountPoints2\<letra>`, além de `DriveIcons` para o ícone). O ícone e a persistência no logon continuam iguais.
- **Pastas em ordem alfabética:** no app e no Explorer as pastas aparecem por nome (Aplicativos, Compactados, Documentos, Fotos, Músicas, Outros, Vídeos…), inclusive as criadas localmente e as pastas de categoria criadas pelo app.
- **Ajustes de robustez:** envio automático ignora temporários (`desktop.ini`, `~$*`, `.tmp`, `.crdownload`), não reenvia placeholders já indexados e preserva o arquivo local se o envio falhar (tenta de novo depois).

**Inclui a v1.2.0:**

- **Canal do Telegram limpo:** o canal principal passa a mostrar **apenas os arquivos** (com o nome original), sem legendas nem mensagens JSON. Os metadados técnicos (arquivos multiparte e atualizações) ficam em um canal de índice separado, **Merlin Driver Índice**.
- **Reorganização do que já estava no canal:** na primeira sincronização após atualizar, o app limpa as legendas/cabeçalhos JSON antigos, relê os arquivos do canal, remove os placeholders antigos e recria tudo nas pastas de categoria (ex.: `CUMBIA/*.mp3` → `Músicas/*.mp3`). Arquivos multiparte antigos são preservados por um registro no canal de índice.
- **Categoria Aplicativos:** executáveis e instaladores (`exe`, `msi`, `msix`, `apk`, `bat`, `cmd`, `ps1`, `jar` etc.) agora ficam em **Aplicativos**, separados dos compactados.
- **Unidade virtual no Windows Explorer:** o Merlin Driver monta uma unidade com rótulo **Merlin Driver** (letra `H:` por padrão, ou a próxima letra livre), com ícone próprio, que abre a pasta do canal sem precisar navegar até o caminho real. A unidade é remontada no logon e pode ser aberta pelo botão **Abrir H:** do app.
- **Mídia enviada pelo Telegram oficial:** fotos, documentos, vídeos, áudios e outros arquivos enviados manualmente no canal principal aparecem no app na próxima sincronização (automática a cada 15 s ou pelo botão **Sincronizar**), já classificados por tipo e com download sob demanda — inclusive fotos.
- **Atualizações pelo próprio canal do Telegram:** o instalador de uma versão nova é publicado na área reservada do canal de índice; os computadores com o app leem só os metadados na sincronização e, quando há versão mais nova, baixam pelo Telegram, conferem o SHA-256, instalam em silêncio e reabrem sozinhos. Você também pode publicar uma atualização pelo painel **Atualizações**.

## Recursos

- **Pasta com placeholders (Windows):** arquivos aparecem com nome e tamanho reais, mas sem conteúdo no disco (~1 KB de metadados cada). **No Linux:** pasta sincronizada comum — o conteúdo baixa sob demanda ao abrir/fixar e **Liberar espaço** apaga a cópia local.
- **Sincronização só de metadados:** o app lê apenas o índice do canal (nomes dos arquivos e registros técnicos do canal de índice). Nada é baixado na sincronização.
- **Baixar ao abrir:** no Windows, o sistema pede os bytes ao Merlin Driver e entrega na hora; no Linux, abrir pelo app (ou "Manter neste dispositivo") baixa o arquivo inteiro para a pasta antes de abrir.
- **Liberar espaço:** apaga a cópia local e devolve o arquivo ao estado de placeholder. O Telegram não é tocado.
- **Manter neste dispositivo:** fixa o arquivo e baixa tudo; arquivos fixados são preservados do "Liberar espaço".
- **Sincronização seletiva:** cada pasta de primeiro nível tem uma chave liga/desliga; pastas desmarcadas não existem neste computador.
- **Organização automática:** arquivos importados e arquivos enviados pelo Telegram vão para a pasta da sua categoria (veja a seção 3.4).
- **Unidade virtual no Explorer:** primeira letra livre do Windows (de `D:` a `Z:`), salva nas configurações e reusada enquanto estiver livre, com rótulo e ícone do Merlin Driver, apontando para a pasta local; persistente entre reinícios do Windows.
- **Importar arquivos e pastas:** envia para o canal do Telegram (arquivos acima de ~1,9 GB são divididos em partes numeradas e remontados na leitura).
- **Autoatualização silenciosa pelo Telegram:** verificação ao sincronizar e a cada 30 minutos, download em segundo plano, SHA-256, aviso de fechamento com contagem/adiar, instalação silenciosa removendo a versão antiga e reabertura automática — mantendo login salvo, configurações, índice e arquivos. Liga/desliga no painel **Atualizações**; instalação manual e publicação pelo dono do canal continuam disponíveis.
- **Painel web local:** acesso pelo navegador (neste PC ou, se você liberar, na rede local com token) para listar, buscar, baixar, assistir/ouvir/ver com streaming e organizar — inspirado no conceito do NebulaFTP (samucamg, MIT), com código original.
- **Renomear, lixeira e excluir:** pelo app ou pelo painel web, com confirmação e propagação para os outros computadores da conta pelo canal de índice.
- **Login oficial:** apenas QR Code ou código enviado pelo Telegram. O app nunca pede nem armazena a senha da conta (a senha 2FA é usada só na memória quando existe). A sessão é guardada cifrada pelo cofre do sistema (DPAPI no Windows; chaveiro GNOME/KWallet no Linux, com fallback `0600` documentado).
- **Pasta local:** no Windows, qualquer volume NTFS local (ex.: `C:\`, `F:\`, `G:\`); no Linux, qualquer pasta gravável na sua área de usuário (ex.: `~/Merlin Driver`).

> **Escopo da v1.4.0:** Windows completo (placeholders CfAPI, unidade virtual na primeira letra livre, NSIS/MSI) + **Linux etapa 1** (AppImage/.deb, pasta sincronizada sem placeholder nativo, painel web, autoatualização do AppImage) + espelho do canal principal, importação, envio automático da pasta, renomear/lixeira/excluir. Editar o conteúdo de um arquivo já sincronizado continua sem propagação à nuvem; não há SFTP, múltiplos usuários/contas, macOS nem Android nesta entrega (veja [Limitações](#limitações-da-v13)).

---

## 1. Requisitos

- **Windows** 10 (1903 ou mais novo) ou Windows 11, x64; **ou Linux** x64 com sessão gráfica (AppImage: precisa de FUSE/`libfuse2` na maioria das distros para montar; `.deb`: Debian/Ubuntu e derivados).
- Conta pessoal no Telegram (o app cria um canal privado chamado **Merlin Driver** na sua conta; canais antigos chamados **Merlin Drive** da mesma conta também são aceitos).
- Pasta de destino: no Windows, volume **NTFS local e fixo** (não serve unidade de rede, pendrive FAT32/exFAT nem pasta sincronizada por outro serviço de nuvem); no Linux, pasta gravável na sua área de usuário.
- Credenciais de API do Telegram (`api_id` e `api_hash`) — veja a seção 4.

O Merlin Driver não tem servidor próprio nem conta em nuvem própria: o armazenamento é o seu canal no Telegram.

## 2. Instalação

Os instaladores ficam na pasta `release/` após o build:

| Arquivo | Formato |
|---|---|
| `release/MerlinDriver-Setup-1.4.0.exe` | Windows — instalador NSIS (recomendado) |
| `release/MerlinDriver-Setup-1.4.0.msi` | Windows — pacote MSI |
| `release/MerlinDriver-1.4.0.AppImage` | Linux — AppImage (recomendado; autoatualiza) |
| `release/MerlinDriver-1.4.0.deb` | Linux — pacote Debian/Ubuntu |

### 2.1 Pelo `.exe` (NSIS)

1. Dê dois cliques em `MerlinDriver-Setup-1.4.0.exe`.
2. **Aviso do SmartScreen:** o instalador não é assinado digitalmente. O Windows pode mostrar "O Windows protegeu o computador". Clique em **Mais informações → Executar assim mesmo**.
3. Escolha a pasta de instalação (por padrão, algo como `C:\Users\<você>\AppData\Local\Programs\Merlin Driver`) e siga o assistente.
4. O instalador cria atalhos na **Área de Trabalho** e no **Menu Iniciar** com o nome **Merlin Driver**. A instalação é por usuário (não exige administrador; o Windows pode pedir elevação apenas para registrar o atalho/desinstalador).
5. Ao final, deixe marcada a opção de abrir o Merlin Driver.

### 2.2 Pelo `.msi`

1. Dê dois cliques em `MerlinDriver-Setup-1.4.0.msi` ou rode:
   ```powershell
   msiexec /i "MerlinDriver-Setup-1.4.0.msi"
   ```
2. Idem SmartScreen: o MSI também não é assinado.
3. Siga o assistente. Instalação por usuário, com atalho na Área de Trabalho.

### 2.3 Linux (AppImage ou .deb)

- **AppImage (recomendado):** baixe `MerlinDriver-1.4.0.AppImage`, marque como executável (`chmod +x MerlinDriver-1.4.0.AppImage`) e abra. Guarde o arquivo numa pasta gravável da sua área de usuário (ex.: `~/Apps/`) para a autoatualização conseguir substituí-lo. Na maioria das distros é preciso ter o FUSE instalado (`sudo apt install libfuse2` no Ubuntu/Debian).
- **.deb:** `sudo apt install ./MerlinDriver-1.4.0.deb`. O pacote `.deb` **não** se atualiza sozinho: baixe o `.deb` novo e instale por cima (login e dados em `~/.config/Merlin Driver` são mantidos).
- Diferenças para o Windows nesta etapa: **sem placeholder nativo** (arquivo não baixado só aparece no app/painel web; abrir/fixar baixa para a pasta), **sem unidade virtual** (o botão abre a pasta sincronizada) e envio automático mantém a cópia local organizada por categoria. Painel web, streaming, renomear/lixeira/excluir e sincronização seletiva funcionam igual.
- Desinstalar: apague o AppImage (ou `sudo apt remove merlin-driver`); dados em `~/.config/Merlin Driver` e a pasta sincronizada ficam, apague manualmente se quiser remover tudo.

### 2.4 Quem já usava o "Merlin Drive" 1.0.0 ou o Merlin Driver 1.1.0

- Feche o app antigo e instale o **Merlin Driver 1.4.0** pelo instalador desta versão (ou use **Atualizações** dentro do 1.1.0, seção 3.6). Ele é um app separado do "Merlin Drive" 1.0.0 (pasta de instalação, atalhos e desinstalador próprios); depois de conferir que está tudo certo, desinstale o antigo em **Configurações → Aplicativos → Aplicativos instalados**.
- Na primeira execução, o Merlin Driver copia `settings.json`, `session.bin` e `index.db` de `%APPDATA%\Merlin Drive` para `%APPDATA%\Merlin Driver` (se a pasta nova ainda não tiver dados). Sua pasta local, login, arquivos fixados e pastas desmarcadas são mantidos.
- O canal antigo da sua conta chamado **Merlin Drive** continua sendo usado e é renomeado para **Merlin Driver** (melhor esforço). Se já existir um canal próprio chamado **Merlin Driver**, ele tem preferência.
- **Migração do layout antigo (1.0/1.1):** na primeira sincronização, o app remove as mensagens JSON de cabeçalho/parte do canal principal, limpa as legendas técnicas dos documentos, relê os arquivos do canal e recria os placeholders já nas pastas de categoria. Ex.: os arquivos de `CUMBIA` viram `Músicas/<nome>.mp3` e a pasta antiga `CUMBIA` é removida da pasta local. Pode levar alguns instantes na primeira vez.
- Instaladores de atualização antigos (na área `.updates`) são removidos junto com o manifesto legado; se você publicava atualizações no 1.1.0, publique novamente a versão desejada pelo painel **Atualizações**.
- A unidade virtual (primeira letra livre, ou a letra salva se estiver livre) é montada automaticamente ao iniciar com a pasta configurada.

### 2.5 Desinstalar (Windows)

- **Configurações → Aplicativos → Aplicativos instalados → Merlin Driver → Desinstalar** (ou pelo atalho do desinstalador), ou
- Painel de Controle → Programas e Recursos, ou
- No `.msi`: `msiexec /x MerlinDriver-Setup-1.4.0.msi`.

A desinstalação **não apaga** os dados locais do app (`%APPDATA%\Merlin Driver`: sessão, índice, preferências) nem o canal no Telegram. Para remover tudo, apague `%APPDATA%\Merlin Driver` depois de desinstalar. Os placeholders que já estiverem na sua pasta escolhida continuam lá: placeholders ainda na nuvem não abrem sem o app (e arquivos já baixados viram arquivos normais).

## 3. Primeiro uso (passo a passo)

### 3.1 Entrar no Telegram

Ao abrir o Merlin Driver pela primeira vez aparece a tela de login com duas abas:

**QR Code (mais rápido)**

1. No celular, abra o Telegram → **Configurações → Dispositivos → Conectar dispositivo**.
2. Aponte a câmera para o QR Code exibido no Merlin Driver.
3. Se a sua conta tiver **verificação em duas etapas**, o app pede a senha 2FA uma única vez (usada só na memória; não é salva).
4. O código se renova sozinho a cada ~30 s; se expirar ou der erro, clique em **Gerar novo QR Code**.

**Telefone (código oficial)**

1. Abra a aba **Telefone**, digite o número com DDI (ex.: `+55 11 99999-9999`) e clique em **Enviar código no Telegram**.
2. O Telegram envia um código de login pelo app (ou SMS). Digite-o em **Código recebido** e clique em **Entrar**.
3. Se a conta tiver 2FA, digite a senha no passo seguinte.

O Merlin Driver **não pede a senha da sua conta** em nenhum momento. A sessão criada é salva cifrada com o DPAPI (cofre do Windows) em `%APPDATA%\Merlin Driver\session.bin`.

> **API_ID_INVALID no login:** significa que o `api_id`/`api_hash` embutidos no instalador não foram aceitos pelo Telegram. Veja [Credenciais de API](#4-credenciais-de-api-api_id-e-api_hash) e gere o instalador de novo.

### 3.2 Escolher a pasta do Merlin Driver

Depois do login, o cartão **Pasta local** mostra o botão **Escolher pasta**:

1. Clique em **Escolher pasta**.
2. Escolha (ou crie) uma pasta em um disco **local NTFS** — por exemplo `C:\Merlin Driver` ou `F:\Merlin Driver` (o app sugere `%USERPROFILE%\Merlin Driver`).
3. O app valida o volume: precisa ser NTFS e disco fixo. Caminhos de rede (`\\servidor\...`) e volumes FAT32/exFAT são recusados com uma mensagem explicando o motivo.
4. A partir daí o app registra a pasta como **raiz de sincronização** do Windows, inicia o provedor nativo (`MerlinCf.exe`) e cria os placeholders.
5. O app também monta a **unidade virtual** no Windows Explorer na **primeira letra livre** do Windows (de `D:` a `Z:`; nunca `A:`/`B:`/`C:` e nunca uma letra em uso). A letra escolhida fica salva nas configurações e é reusada nas próximas aberturas enquanto estiver livre; se estiver ocupada, o app escolhe outra letra livre e atualiza tudo (rótulo/ícone, remontagem no logon e interface). Em “Este Computador” ela aparece como **Merlin Driver (X:)**, com ícone do app, e o botão **Abrir X:** (no cartão da pasta e na barra de status) mostra sempre a letra real montada.
6. A unidade é remontada automaticamente no logon (valor `MerlinDriverDrive` em `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`) e ao trocar de pasta o mapeamento antigo é desfeito. O caminho real da pasta continua funcionando normalmente. Se uma janela do Explorer já estava aberta em “Este Computador” antes de o app ajustar o nome, feche-a e abra de novo (ou pressione F5) para ver **Merlin Driver (X:)** com a letra montada.
7. O app também se registra para **iniciar com o Windows em segundo plano** (sem janela, na bandeja) e fechar a janela (X) apenas o mantém na bandeja: o observador da pasta continua ativo e envia arquivos novos ao Telegram. Clique no ícone da bandeja para abrir a janela, usar **Sincronizar agora** ou **Sair do Merlin Driver** (encerra o processo de verdade; ele volta no próximo logon). Isso não funciona no modo `MERLIN_DEV_MOCK`.

Você pode trocar de pasta depois em **Alterar pasta**: a pasta antiga é removida do filtro de nuvem do Windows (placeholders não baixados somem; arquivos já baixados viram arquivos normais) e o catálogo é remontado na pasta nova, sem baixar conteúdo.

### 3.3 Canal de armazenamento

Com a pasta definida, o app procura um canal próprio (você como criador) chamado **Merlin Driver**:

- Se existir, usa e reconstrói o catálogo a partir dele.
- Se não existir, mas houver um canal próprio seu chamado **Merlin Drive** (nome antigo), usa esse e tenta renomeá-lo para **Merlin Driver**.
- Se nenhum existir, cria um canal privado novo chamado **Merlin Driver** e guarda a referência em `settings.json`.

O canal principal aparece no seu Telegram **apenas com os arquivos** (documentos e fotos, com o nome original, sem legenda). O app não publica mais mensagens JSON nele. Os metadados técnicos que não cabem no nome do arquivo ficam em um segundo canal privado da mesma conta, **Merlin Driver Índice** (criado automaticamente quando necessário): registros de arquivos multiparte, renomeações/lixeira (`k:"r"`), lápides de exclusão (`k:"d"`) e o manifesto de atualização. **Não apague mensagens desses canais**: eles são a fonte da verdade; o `index.db` local é só um cache reconstruível pelo botão **Reconstruir índice**.

Arquivos enviados manualmente pelo app oficial do Telegram no canal principal (fotos, documentos, vídeos, áudios etc.) também são indexados: o caminho é derivado do nome do arquivo e do tipo (`<Categoria>/<nome>`); fotos recebem um nome no padrão `foto-AAAAMMDD-HHMMSS-<id>.jpg`. A sincronização é automática a cada 15 segundos enquanto o app está logado e também roda no botão **Sincronizar**.

### 3.4 Importar arquivos (organização automática por categoria)

- **Importar arquivos:** abre o seletor múltiplo; cada arquivo vai para a pasta da sua categoria, com o nome original: `<Categoria>/<nome>`.
- **Importar pasta:** escolhe uma pasta inteira e envia todos os arquivos (recursivamente); cada arquivo é classificado pela extensão e vai para `<Categoria>/<nome>`. Se dois arquivos da mesma importação tiverem o mesmo nome, o segundo vira `nome (2).ext`. Pastas vazias não são enviadas.
- **Arquivos que já estavam no canal (1.0/1.1):** na primeira sincronização da v1.2 são reorganizados pela mesma regra (`CUMBIA/*.mp3` → `Músicas/*.mp3`) e os placeholders antigos são trocados pelos novos caminhos.
- **Enviados pelo Telegram oficial:** qualquer foto/documento/vídeo/áudio novo no canal principal entra na categoria correspondente na próxima sincronização, sem precisar de legenda.

**Arquivos e pastas criados pelo Windows Explorer (envio automático):** com o app em execução (janela aberta ou apenas na bandeja, iniciado com o Windows) e logado, qualquer arquivo novo criado, copiado ou colado na pasta do Merlin Driver — na raiz, dentro de uma categoria como `Aplicativos` ou em subpastas — é detectado automaticamente (watchdog do sistema de arquivos + varredura a cada 2,5 s). O app espera o tamanho/data pararem de mudar (~1,5 s, para não enviar cópia pela metade), classifica pela extensão, envia ao canal principal no caminho `<Categoria>/<arquivo>`, apaga apenas a cópia dentro do Merlin Driver e deixa a categoria **Desmarcada** neste computador (sem placeholder local do envio; o arquivo fica só na nuvem do Telegram). O app avisa isso ao enviar e recomenda **copiar e colar** para dentro do Merlin Driver — assim o seu original continua intacto onde estava; **recortar e colar** também funciona, mas move o arquivo para dentro do Merlin e, após o envio, não fica cópia local dele. Exemplos: `Aplicativos\AmazonGamesSetup.exe` → permanece `Aplicativos/AmazonGamesSetup.exe`; `Trabalho\relatorio.pdf` → `Documentos/relatorio.pdf` (a pasta local `Trabalho` vazia é removida). Pastas locais vazias criadas no Explorer (inclusive fora das categorias) aparecem no app como “Pasta local · aguardando arquivos” e não têm chave de sincronização seletiva enquanto estão vazias. São ignorados temporários do Windows/Office (`desktop.ini`, `Thumbs.db`, `~$*`, `.tmp`, `.crdownload`, `.part`, `.lock` etc.). Se o envio falhar, o arquivo local é mantido e o app tenta de novo depois de ~30 s; arquivos já indexados ou placeholders existentes não são reenviados. Esse fluxo é só de **entrada**: editar, renomear ou apagar um arquivo já sincronizado não altera o Telegram.

As categorias de primeiro nível são criadas e exibidas em ordem alfabética (no app e no Explorer):

| Pasta | Exemplos de extensões |
|---|---|
| **Aplicativos** | `exe`, `msi`, `msix`, `msixbundle`, `appx`, `appxbundle`, `apk`, `xapk`, `apks`, `aab`, `ipa`, `dmg`, `pkg`, `deb`, `rpm`, `appimage`, `bat`, `cmd`, `com`, `ps1`, `vbs`, `jar`, `reg`, `scr`, `cpl`, `lnk` |
| **Compactados** | `zip`, `rar`, `7z`, `tar`, `gz`, `tgz`, `bz2`, `tbz2`, `xz`, `txz`, `zst`, `lz`, `lzma`, `iso`, `cab`, `arj`, `lzh`, `ace`, `war` |
| **Documentos** | `pdf`, `doc`, `docx`, `odt`, `rtf`, `txt`, `md`, `markdown`, `xls`, `xlsx`, `ods`, `csv`, `ppt`, `pptx`, `odp`, `epub`, `mobi`, `azw3`, `html`, `htm`, `xhtml`, `xml`, `json`, `yaml`, `yml`, `log`, `tex`, `pages`, `numbers`, `key`, `chm`, `djvu` |
| **Fotos** | `jpg`, `jpeg`, `jpe`, `jfif`, `png`, `gif`, `webp`, `bmp`, `svg`, `heic`, `heif`, `avif`, `tif`, `tiff`, `ico`, `psd`, `raw`, `cr2`, `cr3`, `nef`, `arw`, `dng`, `orf`, `rw2`, `srw` |
| **Músicas** | `mp3`, `wav`, `flac`, `ogg`, `oga`, `m4a`, `aac`, `opus`, `wma`, `aiff`, `aif`, `alac`, `ape`, `mka`, `mid`, `midi`, `amr` |
| **Outros** | qualquer outra extensão ou arquivo sem extensão |
| **Vídeos** | `mp4`, `m4v`, `mkv`, `mov`, `avi`, `webm`, `wmv`, `flv`, `mpg`, `mpeg`, `mpe`, `3gp`, `3g2`, `ts`, `mts`, `m2ts`, `vob`, `ogv`, `rm`, `rmvb`, `asf`, `divx` |

Exemplos: `praia.JPG` → `Fotos/praia.JPG`; `setup.exe` → `Aplicativos/setup.exe`; `app.apk` → `Aplicativos/app.apk`; a pasta `Viagem` com `sub/praia.jpg` e `roteiro.docx` → `Fotos/praia.jpg` e `Documentos/roteiro.docx`; `backup.bin` → `Outros/backup.bin`.

Na lista do app, todas as pastas aparecem em ordem alfabética pelo nome (categorias com ícone e cor próprios e pastas locais junto das demais), do mesmo jeito que o Explorer organiza as pastas do disco; cada arquivo mostra o subcaminho dentro da categoria (ex.: `CUMBIA/faixa-02.mp3`). As categorias são pastas comuns: funcionam com a sincronização seletiva, "Manter" e "Liberar" como qualquer outra pasta.

Durante a importação aparece uma barra com o arquivo atual, fase (**Calculando integridade (SHA-256)** → **Enviando para o Telegram**) e progresso. O envio é feito em partes de 512 KiB (até 3 em paralelo), com nova tentativa automática em erros de rede e espera em `FLOOD_WAIT`.

- Arquivos **até ~1,9 GB** viram uma mensagem de documento no canal principal, sem legenda (o nome exibido no Telegram é o nome do arquivo).
- Arquivos **maiores** são cortados em partes de 1,9 GB (`arquivo.mp3.part001`, `arquivo.mp3.part002`, ...) enviadas ao canal principal e ligadas por um registro técnico no canal de índice. A leitura remonta as partes automaticamente — você vê um arquivo só.
- O registro multiparte (id, caminho, tamanho, SHA-256, data e lista de partes com IDs/tamanhos) vai para o canal **Merlin Driver Índice** por último. Se o envio cair no meio, as mensagens já enviadas são apagadas e nenhum arquivo "quebrado" aparece.
- Importar de novo um caminho que já existe **substitui** o arquivo: o novo é enviado primeiro; só depois o antigo é apagado do canal e do índice.

### 3.5 Usar no dia a dia

Na lista do app cada arquivo mostra o estado:

| Estado | Significado |
|---|---|
| **Na nuvem** | Só placeholder; ocupa ~1 KB. Abrir baixa do Telegram. |
| **Baixando…** | Download sob demanda em andamento, com progresso. |
| **Neste dispositivo** | Conteúdo completo baixado; ocupa espaço real. |
| **Fixado** / **Fixado · baixando** / **Fixado · na fila** | Marcado em "Manter neste dispositivo" (protegido do Liberar espaço). |
| **Parcial** | Só parte do conteúdo está no disco (ex.: leitura interrompida). |
| **Ausente** | O placeholder sumiu da pasta (ex.: apagado no Explorer). Rode **Sincronizar**. |

Ações por arquivo:

- **Abrir** — abre com o programa padrão do Windows. Se for placeholder, o Windows aciona o provedor, que baixa o conteúdo do Telegram e só então entrega o arquivo ao aplicativo.
- **Manter** — fixa o arquivo e baixa o conteúdo agora (fila com 2 downloads simultâneos). Fixados não são apagados pelo "Liberar espaço" nem pelo Explorer.
- **Desafixar** — volta a permitir liberar espaço; o conteúdo continua no disco até você liberar.
- **Liberar** — apaga a cópia local e devolve o arquivo ao estado "Na nuvem". O arquivo no Telegram não muda.
- **Renomear** — muda o nome lógico do arquivo (na mesma pasta) no app, no painel web e nos outros computadores da conta. O documento no Telegram não é reenviado; o registro de renomeação fica no canal de índice.
- **Lixeira** — move o arquivo para a pasta **Lixeira** (nada é apagado do Telegram). Na lixeira, **Restaurar** devolve o arquivo para a pasta da categoria e **Excluir de vez** apaga as mensagens do arquivo no Telegram, com confirmação e sem recuperação.

Ações por pasta:

- **Sincronizada / Desmarcada** - sincronização seletiva. Desmarcar remove os placeholders e cópias locais daquela pasta neste computador (pergunta antes se há conteúdo baixado). Os arquivos continuam no Telegram e voltam ao remarcar. Colocar um arquivo novo do Explorer numa categoria envia o arquivo à nuvem do Telegram e deixa aquela pasta **Desmarcada** neste computador (sem placeholder local do envio), mesmo que ela estivesse marcada.
- **Manter** — fixa e baixa todos os arquivos da pasta (precisa estar sincronizada).
- **Liberar** — libera o espaço local da pasta, preservando fixados.

Ações gerais:

- **Sincronizar** — relê as novidades do canal principal (documentos, fotos e mídia enviada pelo Telegram) e do canal de índice (registros multiparte e manifestos de atualização), reconcilia placeholders (cria os que faltam, remove os de arquivos que não existem mais no índice, aplica fixados e pastas desmarcadas) e, junto com o observador automático, envia arquivos novos criados no Explorer. A releitura do canal também roda sozinha a cada 15 s enquanto o processo está em execução (com janela aberta ou na bandeja) e logado; os arquivos criados no Explorer sobem sem esperar esse intervalo e sem precisar do botão.
- **Abrir X:** — abre a unidade virtual do Merlin Driver no Explorer; o `X` é a letra real montada (primeira letra livre, salva e reusada enquanto estiver livre).
- **Liberar espaço** — apaga todas as cópias locais não fixadas (pede confirmação; fixados aparecem como "preservados").
- **Reconstruir índice** — limpa `index.db` e relê o histórico completo do canal principal e do canal de índice (não baixa conteúdo). Os placeholders são reconciliados em seguida.
- **Atualizações** — abre o painel de atualizações (seção 3.6).
- **Sair** — faz logout no Telegram (a sessão salva é apagada; o índice local é zerado). A pasta, a unidade virtual e os arquivos já baixados continuam no disco.
- **Fechar a janela (X)** — apenas esconde o Merlin Driver na bandeja; o observador e a sincronização automática continuam rodando. Para encerrar o processo de verdade, use **Sair do Merlin Driver** no menu do ícone da bandeja (o app volta a iniciar no próximo logon).

O Explorer também mostra os arquivos normalmente (com a coluna de status de nuvem do Windows). Você pode abrir e copiar como qualquer arquivo; renomear/mover/apagar o placeholder **pelo Explorer** continua **não** propagando ao canal — o próximo **Sincronizar** recria o placeholder com o nome do índice. Para renomear, mover para a lixeira ou excluir de verdade, use os botões do app ou do painel web. Já um arquivo **novo** (ou movido para dentro da pasta do Merlin Driver) é visto pelo observador automático e enviado ao canal como uma nova entrada.

### 3.6 Atualizações pelo próprio canal do Telegram

O Merlin Driver verifica atualizações usando os **seus próprios canais** (principal + índice) como fonte — não há servidor do app nem download de terceiros.

**Para quem recebe a atualização (qualquer computador com esta conta):**

Com a **autoatualização silenciosa ligada** (padrão; chave no painel **Atualizações**), você não precisa fazer nada:

1. O app verifica atualizações ao sincronizar (abertura, botão **Sincronizar**, polling) e também a cada **30 minutos**. Achando uma versão mais nova no manifesto do canal, ele **baixa o instalador em segundo plano** para `%APPDATA%\Merlin Driver\updates\` e confere **tamanho e SHA-256**. Se não conferir, o arquivo é apagado, nada é instalado e a versão atual segue funcionando.
2. Se houver **transferência ativa** (envio/importação, download pelo Explorer ou “manter neste dispositivo”), a instalação **espera terminar** — nada é interrompido no meio.
3. Na hora de instalar, o app **avisa** na janela e na bandeja/notificação: contagem regressiva de **30 segundos**, com **Fechar e instalar agora** ou **Adiar 1 hora**. Sem resposta, ele **fecha sozinho de forma graciosa** (núcleo, helper `MerlinCf.exe` e processo principal); se algum processo do Merlin travar, só os processos do próprio Merlin são encerrados — nenhum outro programa é tocado.
4. O instalador roda em silêncio (NSIS `/S` ou MSI `/qn /norestart`) como **upgrade**: a nova versão substitui e **remove a antiga**, sem pasta/atalhos duplicados. Se NSIS e MSI estiverem instalados ao mesmo tempo em pastas diferentes, a duplicada do outro formato é removida depois que a nova instala com sucesso (se estiverem na mesma pasta, nada é removido por segurança). O instalador temporário é apagado e o app **reabre sozinho** (em segundo plano, se estava na bandeja).
5. **Login salvo mantido:** a atualização e a remoção da versão velha **nunca apagam** `%APPDATA%\Merlin Driver` — `session.bin` (sessão do Telegram cifrada com DPAPI), `settings.json` e `index.db` ficam intactos, assim como a pasta de placeholders. Você reabre já logado, sem QR/código de novo. O desinstalador também está configurado para não apagar os dados do usuário (`deleteAppDataOnUninstall: false`).
6. Se a instalação falhar, o app reabre na **versão atual**, mostra o erro e só tenta de novo sozinho depois de **24 horas** (para não entrar em loop); pelo painel **Atualizações** dá para tentar manualmente antes disso.

Com a autoatualização **desligada**, nada é baixado sozinho: aparece o aviso de nova versão e você instala pelo botão **Instalar atualização** ou em **Atualizações → Baixar e instalar**. No painel também há **Verificar atualizações** para forçar a leitura do canal. Quando você já está na versão mais recente, o painel mostra "Em dia"; quando não há nenhum manifesto publicado, mostra "Sem atualizações publicadas".

**Para publicar uma atualização (dono do canal):**

1. Gere os instaladores da versão nova com `npm run dist` (seção 7) ou tenha em mãos um instalador com o nome padrão `MerlinDriver-Setup-<versão>.exe` (NSIS) ou `MerlinDriver-Setup-<versão>.msi` (MSI) — por exemplo `MerlinDriver-Setup-1.4.0.exe`. A versão do nome do arquivo precisa ser maior que a versão instalada para aparecer como atualização.
2. No app logado (com a pasta já configurada e o canal ativo), abra **Atualizações → Escolher instalador…** e selecione o arquivo. Confira a versão/tipo mostrados e confirme em **Publicar atualização**.
3. O app envia o instalador para o canal **Merlin Driver Índice** (área reservada `.updates/windows/<versão>/`, fora da lista de arquivos), publica o manifesto JSON no mesmo canal de índice e **remove os instaladores e registros de versões anteriores** publicados pelo app. O canal principal continua só com os seus arquivos. O progresso aparece no painel e no banner de envio.
4. Os outros computadores com esta conta passam a ver o aviso na próxima sincronização. Se você publicar o `.exe` e depois o `.msi` da mesma versão, os dois ficam no manifesto e cada computador escolhe o formato compatível com a instalação dele (NSIS ou MSI; na dúvida, NSIS).
5. A publicação exige login da conta dona do canal; o botão não funciona no modo de desenvolvimento (`MERLIN_DEV_MOCK`).

A pasta `release/atualizacao-1.4.0/` acompanha o `manifesto.json` de referência (tamanho e SHA-256 dos instaladores desta versão, formato `k:"u"` v1). O manifesto efetivo, com o `fid` das mensagens enviadas, é gerado e publicado pelo próprio app no passo 2; o `fid` do arquivo local é só o início do SHA-256 para conferência.

> **Limite importante:** a atualização funciona entre computadores que usam **a mesma conta do Telegram** (os mesmos canais privados principal e de índice). Não há canal público/compartilhado de atualizações: contas diferentes têm canais diferentes e cada uma publica a própria atualização. Para instalar em outra conta, distribua o instalador de `release/` manualmente.

### 3.7 Painel web local (navegador)

No cartão **Painel web local** da tela principal você liga um servidor HTTP embutido no próprio app — sem servidor externo e sem dependências novas:

1. Clique em **Ligar painel**. O app mostra o endereço (ex.: `http://127.0.0.1:8973/`) e um **token** aleatório. O botão **Abrir painel** abre o navegador já com o token.
2. No navegador dá para **listar e buscar** arquivos, **baixar**, **assistir a vídeos, ouvir músicas e ver fotos** direto na página (streaming por faixa, HTTP Range — o player busca só os pedaços necessários), **renomear**, mover para a **lixeira**, **restaurar** e **excluir de vez** (sempre com confirmação).
3. **Porta** é configurável (1024–65535). Por padrão o painel escuta **somente neste computador** (`127.0.0.1`). Marcar **Acesso pela rede local** libera outros aparelhos da sua rede (celular, outro PC) na mesma porta — o token continua obrigatório para tudo; quem tiver o token vê, baixa, renomeia e exclui, então não compartilhe. **Gerar novo token** invalida o anterior na hora.
4. O painel só funciona com o **app em execução e logado** (janela aberta ou bandeja). Ao sair da conta ou fechar o app de verdade, ele para.

O conceito de painel no navegador foi inspirado no [NebulaFTP](https://github.com/samucamg/NebulaFTP), de samucamg (licença MIT); a implementação é original do Merlin Driver, com a identidade visual do Merlin (logo/ícone) e um toque de gradiente espacial. Créditos em [NOTICE.md](NOTICE.md).

### 3.8 Provedores: Google Drive

No cartão **Provedores de armazenamento** (e também na tela inicial) você conecta o **Google Drive** pelo login oficial no navegador. O Merlin cria uma pasta **Merlin Driver** no Drive e espelha as categorias dentro dela. Arquivos dos dois provedores aparecem juntos, com selo de origem; o cartão mostra conta conectada e espaço usado/total.

- **Destino:** escolha o provedor **padrão** (botão *Tornar padrão*) e, se quiser, um destino por categoria (ex.: Fotos → Google Drive). Importações e o envio automático da pasta seguem essa escolha. Arquivos que já existem não mudam de provedor sozinhos.
- **Desconectar** apaga o token guardado neste computador e nada mais: os arquivos continuam no Drive e voltam a aparecer ao reconectar.
- **Mudanças pelo celular:** renomear, alterar, mandar para a lixeira ou excluir dentro da pasta Merlin Driver do serviço é detectado na sincronização (verificação automática a cada minuto; **Sincronizar** força na hora).
- Sem as credenciais do aplicativo no instalador (seção 4), o botão de conectar fica desabilitado e o resto do app funciona normalmente.

## 4. Credenciais de API (`api_id` e `api_hash`)

O Merlin Driver usa a API oficial do Telegram (MTProto) com credenciais de aplicativo obtidas gratuitamente em <https://my.telegram.org>:

1. Acesse <https://my.telegram.org> e faça login com seu número (o código chega no Telegram).
2. Abra **API development tools**.
3. Preencha **App title** (ex.: `Merlin Driver`), **Short name** (ex.: `merlindriver`) e crie o aplicativo.
4. Copie **App api_id** (número) e **App api_hash** (32 caracteres hexadecimais).

O instalador já sai de fábrica com as credenciais que estavam em `config.local.json` na hora do build — por isso ele funciona sem pedir nada ao usuário final. Para usar as **suas** credenciais:

```json
// config.local.json (na raiz do projeto; fora do Git, ignorado por .gitignore)
{
  "api_id": 12345678,
  "api_hash": "0123456789abcdef0123456789abcdef"
}
```

- `api_id`: número inteiro.
- `api_hash`: exatamente **32 caracteres hexadecimais** (é comum copiar com um caractere faltando por engano).
- Valide antes de gerar o instalador:
  ```powershell
  node scripts/check-api.mjs
  ```
  O script testa as credenciais em `help.getConfig` e em `auth.sendCode` (com um número inválido, sem enviar nada) e termina com `OK` ou `FALHA: ... API_ID_INVALID`.
- Depois de alterar o `config.local.json`, rode `npm run dist` novamente: o build copia o arquivo para dentro do pacote como `resources/config.json`.

Segurança: `api_hash` identifica o aplicativo, não dá acesso à conta (o login continua exigindo QR Code ou código oficial). Ainda assim, não publique o `config.local.json` nem o instalador com credenciais pessoais em repositórios públicos.

### 4.1 Credenciais Google Drive (opcionais)

Para o botão de conectar funcionar, o instalador precisa das credenciais OAuth do **aplicativo** (não da sua conta). Elas entram no mesmo `config.local.json`, ao lado de `api_id`/`api_hash`, e nunca vão para o código-fonte:

```json
{
  "api_id": 12345678,
  "api_hash": "0123456789abcdef0123456789abcdef",
  "google_client_id": "....apps.googleusercontent.com",
  "google_client_secret": "..."
}
```

**Google Drive** (escopo mínimo `drive.file`: o app só enxerga arquivos/pastas que ele mesmo criou):

1. Acesse o [Google Cloud Console](https://console.cloud.google.com/), crie um projeto (ex.: `Merlin Driver`).
2. Em **APIs e serviços → Biblioteca**, ative a **Google Drive API**.
3. Em **Tela de consentimento OAuth**, configure como **Externo**, nome `Merlin Driver` e adicione seu e-mail como usuário de teste (enquanto o app não for verificado pelo Google, só contas de teste conectam — para uso pessoal, basta a sua).
4. Em **Credenciais → Criar credenciais → ID do cliente OAuth**, tipo **Aplicativo para computador** (Desktop). Copie o **ID do cliente** e o **segredo** para `google_client_id`/`google_client_secret`.
5. Gere o instalador de novo (`npm run dist` / `npm run dist:linux`). No build automático do GitHub, cadastre os secrets `MERLIN_GOOGLE_CLIENT_ID` e `MERLIN_GOOGLE_CLIENT_SECRET`.


Os tokens da **sua conta** nunca ficam no instalador: nascem no login OAuth de cada computador e ficam cifrados no cofre do sistema.

## 5. Como funciona por dentro

### 5.1 Componentes

| Peça | Papel |
|---|---|
| **Electron 45 (Node 24)** — `dist/main.js` | Janela, ícone na bandeja e início automático com o Windows em segundo plano, login MTProto (`teleproto`), upload/download com o Telegram, índice SQLite (`node:sqlite`), importação, categorização, observador automático da pasta local (`fs.watch` + polling), sincronização de metadados, regras de fixar/liberar e atualizador. |
| **`MerlinCf.exe`** (C# 5 / .NET Framework 4.x, x64) | Provedor CfAPI nativo, processo separado (`resources/MerlinCf.exe`). Registra a raiz de sincronização, cria placeholders, responde aos callbacks do Windows e implementa hidratar/desidratar/fixar. |
| **Canal privado "Merlin Driver"** | Armazenamento principal: **somente arquivos** (documentos/fotos com nome original, sem legenda JSON). Arquivos multiparte ficam aqui como partes numeradas. |
| **Canal privado "Merlin Driver Índice"** | Metadados técnicos da mesma conta: registros `k:"m"` de arquivos multiparte/atualizações e manifesto `k:"u"`. Fora da lista de arquivos e do Explorer. |
| **`%APPDATA%\Merlin Driver\index.db`** | Cache local de metadados (SQLite): arquivos, partes (documento/foto, canal de origem), localização no Telegram, cursores de histórico principal/índice, último manifesto de atualização. Reconstruível. |
| **`%APPDATA%\Merlin Driver\settings.json`** | Pasta raiz, referência do canal principal e do canal de índice, pastas desmarcadas, arquivos fixados, letra da unidade virtual, configuração do painel web (ligado/porta/rede local/token) e autoatualização silenciosa (ligada por padrão). |
| **Painel web local** (`src/main/webpanel.ts`) | Servidor HTTP embutido (sem dependências), `127.0.0.1` por padrão e token obrigatório; lista/busca, download e streaming com Range, renomear/lixeira/restaurar/excluir reusando o mesmo núcleo do app. |
| **Unidade virtual (primeira letra livre)** | Mapeamento `subst` criado pelo app; nome exibido em “Este Computador” via `HKCU\...\Explorer\MountPoints2\<letra>\_LabelFromReg` = `Merlin Driver`; ícone/rótulo legado em `HKCU\...\Explorer\DriveIcons\<letra>`; persistência em `HKCU\...\Run\MerlinDriverDrive` (gerenciada por `src/main/drive.ts`). |
| **`%APPDATA%\Merlin Driver\session.bin`** | Sessão do Telegram cifrada pelo DPAPI (`safeStorage`). |
| **`%APPDATA%\Merlin Driver\updates\`** | Instalador baixado temporariamente para aplicar uma atualização (apagado após a instalação ou em caso de erro). |

### 5.2 Formato das mensagens nos canais

**Canal principal (Merlin Driver):** sem mensagens de texto de metadados e sem legendas. Cada arquivo é uma mensagem de documento (com `DocumentAttributeFilename` = nome do arquivo) ou uma foto. O caminho lógico é derivado do nome + extensão: `categoryForFile(nome)` + `/` + `nome` (ex.: `CUMBIA/faixa.mp3` enviado manualmente vira `Músicas/faixa.mp3`). Fotos recebem nome `foto-AAAAMMDD-HHMMSS-<msgId>.jpg`. O app guarda no SQLite o tipo (`doc`/`photo`) e o `thumbSize` da foto, e baixa sob demanda com `InputDocumentFileLocation` ou `InputPhotoFileLocation`.

**Canal de índice (Merlin Driver Índice):** mensagens técnicas em JSON (não aparecem na UI nem viram placeholders).

Registro de arquivo multiparte ou instalador de atualização (`k:"m"`, ≤ 4096 caracteres):

```json
{"v":2,"k":"m","id":"a1b2c3d4e5f60708","p":"Músicas/album/faixa.mp3","s":3920000000,"h":"<sha256>","m":1766520000,"ch":"main","d":[[101,1990000000],[102,1930000000]]}
```

- `id`: identificador aleatório do arquivo (hex); `p`: caminho relativo com `/` (inclui a categoria; atualizações usam `.updates/windows/<versão>/<nome>`); `s`: tamanho total; `h`: SHA-256; `m`: mtime (segundos Unix).
- `ch`: canal onde estão as mensagens das partes — `"main"` para o canal principal (arquivos grandes, um documento por parte) ou `"idx"` para o próprio canal de índice (instaladores de atualização).
- `d`: lista `[msgId, tamanhoDaParte]` na ordem; a soma dos tamanhos precisa ser igual a `s`.

Renomeações, lixeira e restaurações são registros `k:"r"` e exclusões definitivas são lápides `k:"d"`, também no canal de índice:

```json
{"v":2,"k":"r","id":"a1b2c3d4e5f60708","p":"Lixeira/filme.mp4","at":1766520000}
{"v":2,"k":"d","id":"a1b2c3d4e5f60708","at":1766520000}
```

O `k:"r"` muda o caminho lógico do arquivo de id `id` para `p` (renomear na mesma pasta, mover para `Lixeira/...` ou restaurar para a categoria) sem reenviar o documento; o `k:"d"` marca o arquivo como excluído de vez (as mensagens das partes são apagadas e a lápide impede que ele ressuscite numa reconstrução). Na sincronização, os registros são aplicados depois dos documentos do canal principal e dos registros `k:"m"`, na ordem em que aparecem no canal de índice.

Arquivos de uma parte só não precisam de registro `k:"m"`: são indexados direto do documento/foto do canal principal. A sincronização lê primeiro o canal de índice (registros e manifestos), pula as mensagens do canal principal já cobertas por um registro e indexa as demais. Os cursores independentes (`cursor` do principal e `idxCursor` do índice) ficam no `meta` do SQLite. Caminhos cujo primeiro segmento começa com `.` (ex.: `.updates/...`) ficam **fora** da lista de arquivos, da criação de placeholders, do "Liberar espaço" e da sincronização seletiva.

**Migração do layout 1.0/1.1:** o formato antigo usava legendas `k:"p"` nos documentos e cabeçalhos `k:"h"` como mensagens de texto no canal principal. Na primeira sincronização da v1.2, o app limpa essas legendas, apaga os cabeçalhos/manifesto antigos, preserva arquivos multiparte criando registros `k:"m"` no canal de índice e reindexa todo o canal principal pelos nomes dos arquivos. A limpeza é marcada no `meta` (`layout=2`) e não se repete.

Manifesto de atualização (`k:"u"`, no canal de índice, ≤ 1024 caracteres):

```json
{"v":1,"k":"u","app":"windows","ver":"1.4.0","at":1766520000,"notes":"","files":[{"kind":"nsis","fid":"a1b2c3d4e5f60708","name":"MerlinDriver-Setup-1.4.0.exe","size":113000000,"sha256":"<sha256>"}]}
```

- `k:"u"` identifica o manifesto; `ver` é a versão publicada; `files` lista os instaladores disponíveis no mesmo manifesto (`nsis` e/ou `msi`), cada um com `fid` (id do registro/arquivo no índice), nome padrão, tamanho e SHA-256.
- O instalador correspondente é enviado ao canal de índice como documento em `.updates/windows/<versão>/<nome>`, com um registro `k:"m"` com `ch:"idx"`.

### 5.3 Protocolo Electron ↔ `MerlinCf.exe`

Linhas por `stdin`/`stdout`, campos binários em base64:

- Electron → helper: `CREATE <id> <n>` (+ `n` linhas), `HYDRATE <id> <b64rel>`, `DEHYDRATE <id> <b64rel>`, `PIN <id> <b64rel> 1|2`, `STAT <id> <b64rel>`, `DELETE <id> <b64rel>`, `UNREGISTER <id>`, `PING <id>`, `DATA <id> <b64>`, `END <id>`, `FAIL <id> <b64msg>`, `QUIT`.
- Helper → Electron: `READY ...`, `OK <id> ...`, `ERR <id> <b64msg>`, `FETCH <id> <b64rel> <offset> <length>`, `CANCEL <id>`, `PROGRESS <id> <feito> <total>`, `FETCHED ...`, `LOG <b64>`, `FATAL <b64>`, `BYE`.

O helper **não** é desregistrado ao sair normalmente: a raiz continua registrada e os placeholders seguem funcionando entre reinícios do app. A remoção do registro só acontece em `UNREGISTER` (troca de pasta) e no fechamento limpo o helper apenas encerra (`BYE`).

### 5.4 Download sob demanda

1. O Explorer (ou um app) abre um placeholder; o Windows chama o callback `FETCH_TRANSFERDATA` do helper com o intervalo pedido.
2. O helper envia `FETCH <id> <rel> <offset> <length>` ao Electron e faz `CfExecute` com `CfOperationInfo` de leitura.
3. O Electron localiza o arquivo/partes no índice, pede blocos de 512 KiB ao Telegram (`upload.getFile`, janela alinhada em 512 KiB, `cdnSupported:false`; `InputDocumentFileLocation` para documentos ou `InputPhotoFileLocation` para fotos), renova `fileReference` expirado automaticamente (`FILE_REFERENCE_EXPIRED`) e devolve os bytes em linhas `DATA` (pedaços de 128 KiB, respeitando backpressure do pipe).
4. O helper escreve os bytes no handle de destino. Ao final o Electron envia `END`; em erro, `FAIL`.
5. Se o usuário cancelar, o helper manda `CANCEL` e o Electron interrompe a transferência no próximo bloco.

**Observação importante:** o Windows costuma pedir o arquivo inteiro já na primeira abertura (ou um intervalo grande, ex.: 64 MiB/512 MiB). O Merlin Driver v1.2 atende qualquer intervalo pedido, mas na prática **abrir um arquivo pode baixar o arquivo todo de uma vez** — não há streaming por faixas pequenas nesta versão.

### 5.5 Atualização: do canal ao instalador

1. **Publicação (dono):** `core.publishUpdate()` valida o nome `MerlinDriver-Setup-<versão>.(exe|msi)`, cria/usa o canal **Merlin Driver Índice**, envia o instalador para `.updates/windows/<versão>/<nome>` pelo mesmo motor de upload (partes + registro `k:"m"` com `ch:"idx"`), envia o manifesto `k:"u"` pelo `sendText` no canal de índice, grava o manifesto no `meta` do SQLite e apaga do canal de índice instaladores internos, registros e manifesto antigos que não fazem parte do manifesto atual — inclusive de versões antigas. Se o manifesto não puder ser enviado, as mensagens do instalador recém-enviado são apagadas.
2. **Verificação:** na sincronização, `readIndexChanges()` lê o canal de índice e interpreta o manifesto, gravando `updateManifest` no `meta`; `applyFileRecords()` resolve as partes do instalador (documentos do canal de índice). `buildUpdateView()` compara `ver` com a versão instalada (`compareVersions`), escolhe o instalador compatível (detecta NSIS/MSI pelo registro de desinstalação, preferindo o formato da pasta do executável atual; fallback NSIS) e expõe o estado à UI. A verificação roda ao sincronizar e num timer de 30 minutos.
3. **Download automático:** com `settings.autoUpdate` ligado (padrão), `maybeAutoUpdate()`/`decideAutoUpdate()` (em `src/main/update.ts`) decidem baixar/instalar/adiar. `downloadUpdate()` baixa do Telegram em blocos para `%APPDATA%\Merlin Driver\updates\` calculando SHA-256 e tamanho; um download anterior só é reusado se conferir de novo. Divergência → apaga o arquivo, nada é instalado, a versão atual continua. Instaladores temporários antigos em `updates/` são limpos; nenhum outro arquivo de `%APPDATA%` é tocado.
4. **Aviso e fechamento:** pronto e sem transferência ativa (`uploading`, fetches CfAPI ou hidratação), o processo principal mostra janela + notificação/balão da bandeja com contagem de 30 s e opção de adiar 1 hora. Depois (ou ao clicar em instalar agora), encerra o núcleo graciosamente (`shutdown()`: painel web, timers, helper CfAPI, Telegram, SQLite) e sai. O launcher PowerShell oculto espera o PID e, se ele não sair, encerra somente processos cujo executável é o do app ou o `MerlinCf.exe` da mesma instalação.
5. **Instalação e remoção da velha:** o launcher roda o instalador em silêncio (`/S` NSIS; `msiexec /i "<msi>" /qn /norestart` MSI). Como o `appId` é estável, é um upgrade: o NSIS desinstala a versão anterior e o MSI faz major upgrade removendo a anterior, sem duplicar pasta/atalhos (`runAfterFinish: false` evita abrir cópia duplicada; quem reabre é o launcher). Só com exit code de sucesso (0/3010/1641) ele remove uma eventual duplicada do outro formato (NSIS × MSI) se estiver em pasta diferente da nova e fora das áreas protegidas, recria os atalhos, apaga o instalador temporário e grava `updates/update-result.json`. Em falha, não desinstala nada, apaga o temporário, grava o erro e reabre a versão atual; a retentativa automática da mesma versão é segurada por 24 h (anti-loop). **Em nenhum caminho** o launcher apaga `%APPDATA%\Merlin Driver` (`session.bin`/`settings.json`/`index.db`) nem a pasta de placeholders — a limpeza é restrita ao instalador dentro de `updates/` e à duplicada do outro formato fora das áreas protegidas.
6. **Modo de desenvolvimento:** sem app instalado (`!app.isPackaged`) ou com `MERLIN_DEV_MOCK=1`, o download e o SHA-256 são exercitados com bytes sintéticos e a instalação não é executada (retorna uma mensagem simulada). Veja a seção 7.

## 6. Onde ficam os dados

| O quê | Onde |
|---|---|
| Conteúdo dos arquivos | Canal privado **Merlin Driver** na sua conta do Telegram |
| Metadados técnicos (multiparte e atualizações) | Canal privado **Merlin Driver Índice** da mesma conta (registros `k:"m"` + manifesto `k:"u"`; instaladores em `.updates/windows/<versão>/<nome>`) |
| Pasta local com placeholders | Pasta escolhida por você (ex.: `F:\Merlin Driver`); exibida também na unidade virtual **Merlin Driver** (primeira letra livre do Windows, salva nas configurações). Arquivos/pastas novos criados aqui pelo Explorer são observados e enviados automaticamente. |
| Preferências, índice, sessão | Windows: `%APPDATA%\Merlin Driver\`; Linux: `~/.config/Merlin Driver/` (`settings.json`, `index.db`, `session.bin`) |
| Instalador baixado para atualizar | `%APPDATA%\Merlin Driver\updates\` (temporário) |
| App instalado | Pasta escolhida no instalador (padrão: `%LOCALAPPDATA%\Programs\Merlin Driver`) |
| Logs | O app não grava arquivo de log em disco; mensagens aparecem no console (`--enable-logging`) |

A unidade virtual é criada com `subst` pelo app (`src/main/drive.ts`). Para o nome exibido em “Este Computador” funcionar em unidades `subst` no Windows 10/11, o app grava `_LabelFromReg` = `Merlin Driver` em `HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\MountPoints2\<letra>` (o `DriveIcons\<letra>\DefaultLabel`/`DefaultIcon` continua sendo gravado para ícone e compatibilidade), notifica o Shell com `SHChangeNotify` e persiste o mapeamento em `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\MerlinDriverDrive` para ser remontado no próximo logon. O app também grava `icon.ico` em `resources/icon.ico` para o ícone da unidade.

Para migrar de computador: instale o app, faça login com a mesma conta, escolha a pasta. O app encontra o canal **Merlin Driver** (ou o legado **Merlin Drive**) e o canal de índice **Merlin Driver Índice** (se existir), relê os arquivos e registros e recria todos os placeholders e a unidade virtual; nada precisa ser reenviado (o conteúdo só é baixado quando você abrir ou pedir "Manter").

## 7. Compilar a partir do código-fonte

Requisitos de build:

- Windows: Windows 10/11 x64 com .NET Framework 4.x (`csc.exe`) e PowerShell 5.1.
- Linux: qualquer distro x64 recente (AppImage/.deb gerados com electron-builder; o `.deb` usa `dpkg`/`fakeroot` via ferramentas embutidas do builder).
- Node.js 20+.

Passos:

```powershell
# 1. Dependências
npm install

# Se o npm bloquear scripts de pós-instalação (npm 11+ com allowScripts), baixe o binário do Electron manualmente:
node node_modules/electron/install.js

# 2. Credenciais da API (veja a seção 4)
#    crie config.local.json com api_id e api_hash
node scripts/check-api.mjs

# 3. Logo: extrai merlin-driver-logo-pack.zip para brand/ e atualiza build/icon.ico e build/icon.png
npm run icon

# 4. Build: esbuild (main/preload/renderer) + csc (MerlinCf.exe)
npm run build

# 5. Rodar em desenvolvimento
npm start

# 6. Instaladores (.exe NSIS e .msi em release/)
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'   # sem certificado de assinatura
npm run dist
# ou apenas um formato: npm run dist:nsis / npm run dist:msi
```

No Linux:

```bash
npm install
# crie config.local.json com api_id e api_hash (seção 4)
npm run build:renderer
npm start          # desenvolvimento (sem helper Windows)
npm run dist:linux # AppImage + .deb em release/
# ou só AppImage: npm run dist:linux:appimage
```

> **Limpeza automática da `release/`:** todos os comandos `dist*` começam rodando `scripts/clean-release.mjs`, que apaga da pasta `release/` apenas os instaladores e blockmaps de **versões anteriores** (`MerlinDriver-Setup-<versão>.exe/.msi`, `MerlinDriver-<versão>.AppImage/.deb` e os `.blockmap` correspondentes). Arquivos da versão atual, outros arquivos seus e subpastas (`win-unpacked/`, `linux-unpacked/`, `atualizacao-<versão>/`) não são apagados.

### Lançar versão nova em 1 clique (GitHub Actions)

Não é mais preciso digitar comandos nem subir instalador manualmente. O workflow `.github/workflows/release.yml` (**Lançar versão (Windows + Linux)**) faz tudo nos servidores do GitHub:

1. **Testes** (`test:providers`, `test:webpanel`, `test:update`, `test:linux`, `test:regressions`) — se algum falhar, nenhum instalador é gerado.
2. **Build Windows** (`.exe` NSIS + `.msi`, incluindo o helper nativo `MerlinCf.exe`) e **build Linux** (AppImage + `.deb`) em paralelo, com as credenciais vindas dos secrets do repositório.
3. **Publicação:** cria a release `v<versão do package.json>` com as notas geradas das **Novidades** do topo deste README (com o banner) e anexa os 4 instaladores.

**Para lançar:** abra **Actions > Lançar versão (Windows + Linux) > Run workflow** e confirme sem preencher nada. Opções, se quiser: informar uma `tag` específica, desmarcar **publicar** para só gerar os instaladores como artefato da execução, ou marcar **rascunho** para a release nascer como draft. Para relançar uma versão antiga, selecione a tag dela no seletor de branch/tag do **Run workflow** e informe a mesma tag.

O jeito antigo continua funcionando: publicar uma release manualmente pela página **Releases** dispara o mesmo fluxo, e os 4 instaladores são anexados a ela automaticamente.

**Secrets do repositório** (uma vez só, em **Settings > Secrets and variables > Actions > New repository secret**):

- `MERLIN_API_ID`: número do `api_id` obtido em https://my.telegram.org.
- `MERLIN_API_HASH`: `api_hash` correspondente, com 32 caracteres hexadecimais.
- `MERLIN_GOOGLE_CLIENT_ID` e `MERLIN_GOOGLE_CLIENT_SECRET`: credenciais do Google Drive (seção 4.1); sem elas, o build sai sem o botão de conectar o Drive.

Durante o build, o workflow cria um `config.local.json` temporário a partir desses secrets (`scripts/ci-config.mjs`), sem imprimir os valores. Eles nunca devem ir para o código, para o README ou para um `config.local.json` versionado; se algum secret obrigatório estiver ausente, o workflow para com uma mensagem indicando o que criar.

Os comandos locais (`npm install`, `npm run dist`, `npm run dist:linux`) viram **opcionais**: servem para desenvolver e testar na sua máquina, mas lançar versão é só o clique acima.

O logo sai de `merlin-driver-logo-pack.zip` (na raiz do projeto): `scripts/apply-logo.mjs` limpa `brand/`, extrai os 15 arquivos do pacote (ícones PNG/SVG/ICO, wordmarks claro/escuro e preview), valida a entrada 256×256 do `.ico` e copia `merlin-driver.ico` → `build/icon.ico` e `merlin-driver-icon-512.png` → `build/icon.png`. O build copia `brand/merlin-driver-icon-256.png` → `dist/renderer/logo-mark.png` (ícone da janela e do painel de atualizações) e `brand/merlin-driver-logo-dark.png` → `dist/renderer/logo-wordmark.png` (marca da tela de login). O `prepare-resources` também aplica o logo automaticamente se ele estiver ausente.

Scripts úteis:

| Script | Função |
|---|---|
| `scripts/build.mjs` | esbuild: `src/main/main.ts` → `dist/main.js`, `src/preload/preload.ts` → `dist/preload.js`, `src/renderer/app.ts` → `dist/renderer/app.js` + cópia de HTML/CSS e do logo. |
| `scripts/build-native.mjs` | Compila `native/MerlinCf.cs` com `csc.exe` x64 (sem dependências externas). |
| `scripts/apply-logo.mjs` | Extrai `merlin-driver-logo-pack.zip` para `brand/` e instala `build/icon.ico` e `build/icon.png`. |
| `scripts/prepare-resources.mjs` | Valida `config.local.json`, copia para `build/config.json`, garante `MerlinCf.exe` e os ícones/logo. |
| `scripts/check-api.mjs` | Valida `api_id`/`api_hash` contra o Telegram (sem login). |
| `scripts/test-helper.mjs` | Teste de integração do `MerlinCf.exe` em pasta temporária (cria, hidrata, fixa, libera, desidrata, remove). |
| `scripts/bump-version.mjs` (`npm run bump`) | Avança a versão para o próximo número da sequência a partir do `package.json` (patch + 1) e atualiza `package.json`, `package-lock.json`, `appVersion` e as referências mecânicas do README. Com argumento (`npm run bump -- 2.0.0`) redefine a base na versão informada; os próximos bumps continuam a contagem dela. |
| `scripts/spike-cfapi.ps1`, `scripts/gen-icon.ps1` | Legado da fase de pesquisa (não usados pelo app nem pelo build atual). |
| `scripts/dev-shot.ps1`, `scripts/cdp-eval.mjs`, `scripts/cdp-cap.mjs` | Utilitários de QA em desenvolvimento (captura de tela e avaliação via DevTools Protocol). |

Modo de desenvolvimento sem Telegram (para testar a UI, as categorias, o fluxo CfAPI e o atualizador com arquivos fictícios):

```powershell
$env:MERLIN_DEV_MOCK = '1'; $env:MERLIN_DEV_SEED = '1'; $env:MERLIN_DEV_UPDATE = '1'
npm start
```

- `MERLIN_DEV_MOCK=1`: o app roda sem Telegram, usa `%APPDATA%\MerlinDriver-Dev`, cria placeholders de arquivos fictícios em pastas de categoria e o conteúdo "baixado" é sintético (zeros).
- `MERLIN_DEV_SEED=1`: popula o índice com 9 arquivos de exemplo nas 6 pastas de categoria (incluindo `Aplicativos/app-antigo.exe` e `Músicas/CUMBIA/faixa-02.mp3` para conferir o subcaminho na lista). Em modo mock a unidade virtual não é montada de verdade (aparece como não montada no cartão da pasta).
- `MERLIN_DEV_ROOT`: pasta raiz de teste (padrão `%TEMP%\merlin-dev-root`). **Nunca use esse modo com a pasta real de arquivos.**
- `MERLIN_DEV_UPDATE=1`: publica um manifesto falso v9.9.9 com um instalador sintético de 300.000 bytes e SHA-256 válido, para exercitar aviso, painel, download, verificação e o fluxo de confirmação. `MERLIN_DEV_UPDATE=bad` usa um SHA-256 inválido para testar a recusa por integridade. No modo dev a instalação real não é executada.
- `MERLIN_DEV_LOG`: caminho de um arquivo `.ndjson` que recebe os eventos internos (útil para depuração).
- `npm run icon` também pode ser chamado antes do build para reaplicar o pacote de logo.

### Estrutura do projeto

```
merlin-drive/
├─ merlin-driver-logo-pack.zip   pacote de marca (ícones + wordmarks "Merlin Driver")
├─ native/MerlinCf.cs            provedor CfAPI (C# 5, .NET Framework 4.x)
├─ src/
│  ├─ main/main.ts               processo principal, janela, IPC, launcher do instalador de atualização
│  ├─ main/core.ts               orquestrador (login, sync/migração, placeholders, importação, atualização)
│  ├─ main/categorize.ts         classificação por extensão e caminhos das categorias (inclui Aplicativos)
│  ├─ main/channel.ts            layout limpo do canal (nomes, registros k:"m", sanitização)
│  ├─ main/drive.ts              unidade virtual no Explorer (primeira letra livre, subst, rótulo, ícone, persistência)
│  ├─ main/webpanel.ts           painel web local (HTTP embutido, token, Range/streaming)
│  ├─ main/update.ts             manifesto, versões e nomes de instalador das atualizações
│  ├─ main/cf.ts                 ponte com o MerlinCf.exe
│  ├─ main/telegram.ts           login e operações MTProto (teleproto)
│  ├─ main/db.ts                 índice SQLite (node:sqlite)
│  ├─ main/config.ts             settings, sessão DPAPI, config da API
│  ├─ preload/preload.ts         contextBridge (window.merlin)
│  └─ renderer/                  UI (index.html, styles.css, app.ts)
├─ scripts/                      build, logo, validação, testes, QA
├─ brand/                        arquivos extraídos do pacote de logo
├─ build/                        artefatos de build (ícone, helper, config.json)
├─ dist/                         bundle gerado pelo esbuild
└─ release/                      instaladores gerados pelo electron-builder
```

## 8. Solução de problemas

| Sintoma | Causa / solução |
|---|---|
| `API_ID_INVALID` no login (QR ou telefone) | `api_id`/`api_hash` inválidos. O `api_hash` precisa ter 32 hexadecimais. Rode `node scripts/check-api.mjs`, corrija `config.local.json` e gere o instalador de novo (`npm run dist`). |
| SmartScreen bloqueia o instalador | Normal em instalador sem assinatura digital. **Mais informações → Executar assim mesmo**. |
| "O volume X: é ... O Merlin Driver exige NTFS" | Escolha uma pasta em disco local NTFS. Pendrives e discos externos em FAT32/exFAT não suportam placeholders CfAPI. |
| "Caminhos de rede não são suportados" | Use `C:\Merlin Driver`, `F:\Merlin Driver` etc., nunca `\\servidor\pasta`. |
| Placeholder não abre / fica "Na nuvem" mas o app não baixa | O provedor `MerlinCf.exe` pode ter parado: veja a barra de status ("Provedor CfAPI ativo"). Rode **Sincronizar**; se a pasta foi apagada ou o disco desconectado, reconecte ou escolha outra pasta. |
| Arquivo "Ausente" | O placeholder foi apagado/renomeado no Explorer. **Sincronizar** recria. |
| Logout local / sessão expirada | Entre de novo por QR ou telefone. |
| Download falha com `Arquivo fora do indice` | O placeholder existe no disco mas não no `index.db` (ex.: você trocou a pasta manualmente). **Sincronizar** recria o índice/placeholders. |
| Apareceu mais de um canal "Merlin Driver"/"Merlin Drive" | O canal só é procurado entre as ~100 conversas mais recentes. Use o canal que o app está usando (o nome aparece na barra de status); canais extras podem ser arquivados/deletados no Telegram. Se você tem os dois nomes, o app prefere "Merlin Driver". |
| `Arquivos vazios não são suportados` | O Telegram não aceita documento de 0 bytes; importe um arquivo com algum conteúdo. |
| Unidade virtual não aparece no Explorer | Veja no cartão **Pasta local e unidade virtual** a letra e a mensagem de erro. O app usa a primeira letra livre (a letra salva é reusada se estiver livre; se estiver ocupada, outra livre é escolhida). Rode o app uma vez com a pasta configurada para remontar e regravar `HKCU\...\Run\MerlinDriverDrive`. Em modo `MERLIN_DEV_MOCK` a unidade não é montada. |
| Unidade aparece como `512Gb (X:)` em vez de `Merlin Driver (X:)` | Feche e reabra a janela do Explorer (ou pressione F5). O nome vem de `HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\MountPoints2\<letra>\_LabelFromReg` = `Merlin Driver`; o app grava esse valor na letra montada (e limpa o da letra anterior ao trocar) e notifica o Shell ao montar/remapear. |
| Arquivo/pasta criado no Explorer não aparece no app | Confirme que o app está em execução (janela aberta ou ícone na bandeja) e logado, e que o arquivo está dentro da pasta mostrada no cartão **Pasta local e unidade virtual** (ou na unidade virtual). Se o ícone não estiver na bandeja, abra o Merlin Driver; ele também inicia sozinho no logon em segundo plano. O observador aguarda ~1,5 s de tamanho estável e envia em seguida; temporários (`desktop.ini`, `~$*`, `.tmp`, `.crdownload`) são ignorados de propósito. Se o envio falhar (sem internet, arquivo em uso), o arquivo local é mantido e o app tenta de novo após ~30 s; veja a barra de envio e a mensagem no console. |
| Arquivos antigos (`CUMBIA` etc.) continuam no lugar depois de atualizar | A migração roda na primeira sincronização da v1.2 (`layout=2` no `meta`). Use **Sincronizar** ou **Reconstruir índice**; se o canal tiver muitas mensagens, aguarde a limpeza das legendas antigas terminar. |
| Canal principal ainda mostra JSON antigo | Mensagens `k:"h"`/legendas `k:"p"` da v1.1 são removidas/limpas na migração. Se algo sobrou (ex.: falha de rede no meio), rode **Reconstruir índice** ou **Sincronizar** de novo. Novos registros técnicos vão para o canal **Merlin Driver Índice**, não para o canal principal. |
| Foto/documento enviado pelo Telegram oficial não aparece | A sincronização automática roda a cada 15 s; force com **Sincronizar**. O arquivo precisa estar no canal principal que o app usa (nome mostrado no cartão de estado). Fotos são baixadas sob demanda como qualquer placeholder. |
| Índice reconstruído não acha partes de arquivo grande | O canal **Merlin Driver Índice** precisa existir e estar acessível na mesma conta (ele é consultado na reconstrução). Não apague mensagens dele. |
| "O provedor CfAPI não está ativo" | A pasta ainda não foi escolhida ou o helper não subiu (veja `helperError` no cartão de estado). |
| Não aparece aviso de atualização mesmo após publicar | Sincronize (**Sincronizar** ou **Verificar atualizações**). O instalador só aparece como atualização se a versão do nome (`MerlinDriver-Setup-<versão>`) for **maior** que a instalada e o manifesto tiver sido publicado no mesmo canal. |
| "O instalador da atualização ainda não está no índice local. Use Sincronizar (ou Reconstruir índice)…" | O manifesto chegou ao índice, mas as mensagens do instalador ainda não foram lidas (histórico parcial). Rode **Sincronizar** ou **Reconstruir índice** e tente de novo. |
| "O instalador baixado não confere com o SHA-256 publicado no canal. Nada foi instalado." | O download corrompeu ou o manifesto não corresponde ao arquivo do canal. O instalador baixado foi apagado; use **Tentar de novo**/**Reconstruir índice** ou republique o instalador. |
| "Escolha um instalador com o nome padrão: MerlinDriver-Setup-<versão>.exe ou .msi" | Renomeie o arquivo para o padrão (ex.: `MerlinDriver-Setup-1.4.0.exe`) antes de publicar; nomes antigos `MerlinDrive-Setup-...` não são aceitos. |
| Não consigo publicar atualização | A publicação exige login na conta dona do canal, pasta configurada e não funciona em `MERLIN_DEV_MOCK`. Verifique a mensagem no painel (ex.: limite de legenda, permissão no canal). |
| App não reabre depois de instalar atualização | Se o instalador foi para outra pasta ou o processo não pôde ser reiniciado, abra o Merlin Driver pelo atalho; a versão nova já está instalada. O instalador baixado em `%APPDATA%\Merlin Driver\updates\` é apagado pelo launcher. |

## 9. Limitações da v1.3

- **Entrada automática, não espelho bidirecional de conteúdo:** o app envia automaticamente arquivos e pastas novos criados na pasta do Merlin Driver pelo Explorer (e continua aceitando importação explícita e mídia enviada pelo Telegram oficial). Alterar o **conteúdo** de um arquivo já sincronizado não atualiza o Telegram (renomear, lixeira e excluir são pelo app/painel web); o observador também não observa enquanto o app está fechado (ao abrir, a pasta é varrida e o que ainda não estiver no índice sobe).
- **Renomear é lógico:** o nome do documento no canal principal não muda (o Telegram não renomeia documento já enviado); o nome novo vive no índice e no registro `k:"r"` do canal de índice. Se você apagar mensagens dos canais manualmente, o índice pode ficar inconsistente até usar **Reconstruir índice**.
- **Sem SFTP e sem múltiplos usuários:** o NebulaFTP oferece SFTP e vários usuários porque roda como servidor com um bot do Telegram e pastas isoladas por pessoa. O Merlin usa a **conta pessoal do próprio usuário**, sem servidor nem bot: não há como dar acesso SFTP/multiusuário sem mudar esse modelo (e sem expor a sessão da conta). O acesso de rede oferecido é o painel web local, opcional, com token, somente enquanto o app está aberto/logado. Um SFTP somente leitura sobre o mesmo índice é um caminho futuro possível, mas exigiria uma dependência de servidor SSH e uma revisão de segurança própria.
- **Painel web depende do app aberto:** ele roda dentro do Merlin Driver; com o app fechado (ou deslogado) não há painel. Na rede local o tráfego é HTTP sem TLS — use só em rede confiável e trate o token como senha.
- **Abertura pode baixar o arquivo inteiro:** o provedor atende qualquer intervalo solicitado, mas o Windows normalmente pede o arquivo completo na primeira abertura (hidratação inteira, não streaming por faixas).
- **Arquivos vazios (0 bytes)** não são suportados.
- **Envio sem retomada entre reinícios:** se o app fechar durante um envio, aquele arquivo precisa ser importado de novo (há novas tentativas automáticas dentro da sessão para falhas de rede e `FLOOD_WAIT`). Mensagens de partes já enviadas sem registro são apagadas na próxima tentativa.
- **Pastas na nuvem:** pastas de categoria no canal existem apenas enquanto contêm arquivos. Pastas locais vazias criadas no Explorer são exibidas no app como “Pasta local · aguardando arquivos” e só são criadas no índice/placeholders depois que recebem arquivos (pastas vazias não são enviadas ao Telegram).
- **Importação de pasta achata subpastas por categoria:** cada arquivo vai para `<Categoria>/<nome>`; a estrutura de subpastas original não é mantida (nomes repetidos na mesma importação recebem sufixo ` (2)`, ` (3)` etc.).
- **Vídeos/áudios enviados como documento funcionam; mídias especiais do Telegram** (localização, enquete, sticker, mensagem de voz efêmera etc.) não viram arquivo. Fotos e documentos/vídeos/áudios comuns são suportados.
- **Unidade virtual depende de `subst` e do NTFS local:** é por usuário do Windows e usa a primeira letra livre (de `D:` a `Z:`); a letra salva é reusada enquanto estiver livre e, se estiver ocupada no logon, a remontagem automática pode falhar até o app abrir e escolher outra letra livre (aí registro, logon e interface são atualizados). A pasta real continua sendo a fonte; remover a unidade manualmente no Explorer não apaga arquivos, e o app a recria ao iniciar.
- **Atualizações só pelos canais da própria conta:** não há canal público/compartilhado de atualizações; contas diferentes publicam e recebem pelos próprios canais. A publicação de uma versão não é assinada e baixa o instalador inteiro (sem atualização diferencial).
- **Atualização pelo app:** Windows (NSIS/MSI) e Linux rodando como **AppImage** em pasta gravável; no modo de desenvolvimento o fluxo é simulado e no `.deb` a atualização é manual (instale o `.deb` novo por cima). Manifesto e área de atualização são separados por sistema (`.updates/windows` × `.updates/linux`): publicar um não apaga o outro.
- **Linux sem placeholder nativo (etapa 1):** arquivo não baixado não aparece no gerenciador de arquivos; abrir pelo app baixa o arquivo inteiro antes de abrir. FUSE é etapa futura. A bandeja depende do ambiente gráfico (GNOME pode exigir extensão de AppIndicator); sem bandeja, fechar a janela encerra o app.
- **Autoatualização e fechamento:** com a autoatualização ligada, o app fecha sozinho após o aviso de 30 segundos (dá para adiar 1 hora ou desligar a autoatualização no painel). Transferência ativa adia a instalação, mas um arquivo aberto por outro programa a partir da pasta do Merlin pode ser fechado junto com o app. Se NSIS e MSI estiverem instalados na **mesma** pasta, a duplicada não é removida automaticamente (por segurança); remova uma delas em **Configurações → Aplicativos** — os dados e o login em `%APPDATA%` são preservados na desinstalação.
- **Instaladores sem assinatura digital:** o SmartScreen alerta na primeira execução (incluindo o instalador baixado pelo atualizador).
- **Uma conta por provedor por instalação** (um Telegram, um Google Drive), **sem versão Android nesta entrega** e **sem versão móvel**.
- **Google Drive com escopo `drive.file`:** o Merlin só enxerga a pasta/arquivos que ele mesmo criou. Arquivo que você arrastar manualmente para a pasta Merlin Driver pelo site do Drive pode não aparecer no app; importe pelo Merlin. Enquanto o app OAuth não for verificado pelo Google, só contas cadastradas como usuárias de teste conectam.
- **Conflitos de conteúdo:** editar o arquivo na nuvem pelo celular substitui a cópia local na sincronização (a versão da nuvem vence); editar a cópia local de um arquivo já sincronizado continua sem subir automaticamente. Renomear/lixeira/excluir é pelo app/painel web.
- **Cotas do serviço:** o Google Drive tem limites de espaço e de chamadas de API; o Merlin respeita com nova tentativa e espera crescente, mas conta cheia ou limite estourado aparece como erro do provedor no cartão.
- **Canais procurados entre as 100 conversas mais recentes** (veja a tabela de problemas).
- **Logs** apenas no console; sem tela de diagnóstico no app.
- **Renomear/mover/apagar no Explorer** um arquivo já sincronizado não reflete no canal; o próximo **Sincronizar** recria o caminho do índice. Renomear/lixeira/excluir de verdade é pelo app ou pelo painel web. Um arquivo novo movido para dentro da pasta do Merlin Driver é enviado como nova entrada.
- **Envio automático exige o app em execução (na bandeja ou com janela) e logado:** fechar a janela (X) mantém o app na bandeja e o observador ativo; **Sair do Merlin Driver** na bandeja encerra o processo de verdade. Se o processo estiver encerrado (ou o PC desligado), nada é observado; ao abrir o app ou no próximo logon, a varredura inicial detecta o que foi criado nesse meio-tempo. Arquivos ainda em cópia aguardam o tamanho estabilizar antes de subir. Um serviço Windows separado, sem processo do app, não faz parte desta entrega.

## 10. Privacidade e segurança

- O Merlin Driver não tem servidor próprio, telemetria nem analytics. O painel web é um servidor HTTP **local**, desligado por padrão, em `127.0.0.1` e com token; liberar a rede local é opcional e o token equivale a uma senha de acesso total aos arquivos.
- O conteúdo dos arquivos e os instaladores de atualização ficam nas suas próprias contas (canal privado do Telegram e/ou pasta Merlin Driver no Google Drive), sujeitos aos termos de cada serviço. Tokens OAuth do Drive ficam cifrados no cofre do sistema (`provider-*.bin`), nunca em texto puro; desconectar apaga o token local.
- A senha 2FA nunca é gravada: é usada na memória para derivar a chave SRP do login e descartada.
- A sessão MTProto é cifrada pelo cofre do sistema (`safeStorage` do Electron: DPAPI no Windows; chaveiro GNOME/KWallet no Linux) e só pode ser lida pelo seu usuário no mesmo computador. No Linux sem chaveiro na sessão gráfica, o fallback é arquivo `session.bin` com permissão `0600` e conteúdo apenas ofuscado — protege de outros usuários da máquina, não de quem já acessa a sua conta; a tela de login avisa quando esse fallback está em uso.
- `api_id`/`api_hash` ficam embutidos no instalador como `resources/config.json`; não são segredo de acesso à conta.
- Antes de executar um instalador baixado pelo atualizador, o tamanho e o SHA-256 precisam bater com o manifesto publicado no seu canal; qualquer divergência cancela a instalação e apaga o arquivo baixado.
- A autoatualização **mantém o login salvo**: `session.bin`, `settings.json` e `index.db` (Windows: `%APPDATA%\Merlin Driver`; Linux: `~/.config/Merlin Driver`) e a pasta de arquivos nunca são apagados pela atualização nem pela remoção da versão antiga. No Windows, `deleteAppDataOnUninstall: false` no NSIS e a limpeza do launcher é restrita ao instalador temporário em `updates/` e a uma eventual duplicada NSIS/MSI fora das áreas protegidas; no Linux, o launcher só substitui o próprio AppImage e apaga o download em `updates/`.
- O renderer roda com `contextIsolation`, `sandbox` e sem `nodeIntegration`; só pode chamar os canais IPC expostos em `window.merlin`; CSP restrita a `self`.

## 11. Licença e créditos

Uso pessoal. Projeto privado, sem licença de redistribuição.

O Merlin Driver nasceu de forma independente e já existia antes de o autor conhecer o NebulaFTP — ele não foi inspirado no NebulaFTP nem derivado dele. Depois, apenas o conceito de painel web no navegador do [NebulaFTP](https://github.com/samucamg/NebulaFTP), de **samucamg** (licença **MIT**), serviu de referência para o painel local da v1.3.0. Nenhum código do NebulaFTP foi copiado; a implementação do painel é original do Merlin Driver. Detalhes e créditos em [NOTICE.md](NOTICE.md).
