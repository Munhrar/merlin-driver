<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/merlin-driver-logo-dark.svg">
    <img alt="Merlin Driver" src="assets/merlin-driver-logo-light.svg" width="720">
  </picture>
</p>

# Merlin Driver

Drive para Windows usando o armazenamento da conta do Telegram do próprio usuário.

## Ideia

O Merlin Driver quer oferecer uma pasta no Windows parecida com OneDrive/Google Drive: os arquivos aparecem no Explorador de Arquivos, mas ficam guardados na conta do Telegram de cada pessoa, sem baixar tudo para o PC.

Cada usuário entra com o próprio número de telefone do Telegram. Os arquivos de uma pessoa não ficam na conta de outra pessoa.

## Status

Projeto em desenvolvimento. Ainda não é um produto pronto para uso geral.

## Segurança

Nunca publique no repositório:

- `api_id` e `api_hash` pessoais;
- códigos de login do Telegram;
- senhas de verificação em duas etapas;
- arquivos de sessão;
- `config.local.json` ou `.env` com segredos.

## Aviso

Este projeto usa a API do Telegram e não é afiliado ao Telegram.
