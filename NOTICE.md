# Créditos e avisos de terceiros

## NebulaFTP (referência posterior, só do painel web)

O Merlin Driver **nasceu de forma independente**: o projeto já existia, com
sua arquitetura própria (placeholders CfAPI, unidade virtual, canal privado na
conta pessoal do Telegram), antes de o autor conhecer o NebulaFTP. Ele não foi
inspirado no NebulaFTP nem derivado dele.

Depois de conhecer o projeto **NebulaFTP**, de **samucamg**, apenas o
**conceito** de painel no navegador serviu de referência para o painel web
local adicionado na v1.3.0:

- Projeto: https://github.com/samucamg/NebulaFTP
- Licença do NebulaFTP: **MIT**

Nenhum código do NebulaFTP foi copiado para o Merlin Driver: a implementação do
painel (servidor HTTP, página, streaming com Range, renomear/lixeira/excluir) é
original e foi escrita para a arquitetura do Merlin (Electron, conta própria do
Telegram, placeholders CfAPI). Os créditos ficam registrados aqui, no README e
no rodapé do painel web e do aplicativo, em reconhecimento à ideia original.

Diferenças de modelo: o NebulaFTP roda como servidor com um bot do Telegram,
vários usuários e acesso SFTP; o Merlin Driver usa a conta pessoal do próprio
usuário, sem servidor intermediário. Por isso SFTP e multiusuário não fazem
parte do Merlin (ver "Limitações" no README).

## Telegram

Este projeto usa a API do Telegram e **não é afiliado ao Telegram**.
Use respeitando os termos de uso do Telegram.
