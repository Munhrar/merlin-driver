# Créditos e avisos de terceiros

## NebulaFTP (inspiração conceitual do painel web)

O painel web local do Merlin Driver foi inspirado no **conceito** de painel no
navegador do projeto **NebulaFTP**, de **samucamg**:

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
