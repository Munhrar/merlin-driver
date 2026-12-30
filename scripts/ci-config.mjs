// Cria config.local.json a partir dos secrets do GitHub Actions.
// Uso: node scripts/ci-config.mjs [caminho-de-saida]
// Le MERLIN_API_ID, MERLIN_API_HASH, MERLIN_GOOGLE_CLIENT_ID e
// MERLIN_GOOGLE_CLIENT_SECRET do ambiente. Nunca imprime valores.
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2] ? resolve(process.argv[2]) : join(repo, 'config.local.json');

const apiId = String(process.env.MERLIN_API_ID || '').trim();
const apiHash = String(process.env.MERLIN_API_HASH || '').trim();
const googleId = String(process.env.MERLIN_GOOGLE_CLIENT_ID || '').trim();
const googleSecret = String(process.env.MERLIN_GOOGLE_CLIENT_SECRET || '').trim();

const faltando = [];
if (!apiId) faltando.push('MERLIN_API_ID');
if (!apiHash) faltando.push('MERLIN_API_HASH');
if (faltando.length) {
  console.error(`::error::Build interrompido: secret(s) ausente(s): ${faltando.join(', ')}.`);
  console.error('Crie os secrets em Settings > Secrets and variables > Actions > New repository secret.');
  console.error('Use api_id/api_hash de https://my.telegram.org. Nunca coloque esses valores no codigo.');
  process.exit(1);
}
if (!/^[0-9]+$/.test(apiId)) {
  console.error('::error::O secret MERLIN_API_ID precisa conter somente o numero do api_id.');
  process.exit(1);
}
if (!/^[0-9a-fA-F]{32}$/.test(apiHash)) {
  console.error('::error::O secret MERLIN_API_HASH precisa conter o api_hash de 32 caracteres hexadecimais.');
  process.exit(1);
}
if ((googleId && !googleSecret) || (!googleId && googleSecret)) {
  console.error('::error::MERLIN_GOOGLE_CLIENT_ID e MERLIN_GOOGLE_CLIENT_SECRET precisam existir juntos (ou nenhum dos dois).');
  process.exit(1);
}

const cfg = { api_id: Number(apiId), api_hash: apiHash };
if (googleId) {
  cfg.google_client_id = googleId;
  cfg.google_client_secret = googleSecret;
}
writeFileSync(out, JSON.stringify(cfg, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
console.log('config.local.json criado a partir dos secrets (valores ocultos).');
