// Diagnostico: testa se api_id/api_hash de config.local.json sao aceitos pelo Telegram
// usando help.getConfig (nao exige login nem envia codigo).
import { Api, TelegramClient } from 'teleproto';
import { StringSession } from 'teleproto/sessions';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(readFileSync(join(repo, 'config.local.json'), 'utf8'));
const id = Number(cfg.api_id);
const hash = String(cfg.api_hash || '');
console.log(`api_id: ${id} (${String(id).length} digitos) | api_hash: ${hash.length} chars hex=${/^[0-9a-f]+$/i.test(hash)}`);
if (hash.length !== 32) console.log('AVISO: api_hash do Telegram tem sempre 32 caracteres hexadecimais.');

const client = new TelegramClient(new StringSession(''), id, hash, { connectionRetries: 1, timeout: 15000 });
let code = 1;
try {
  await client.connect();
  const r = await client.invoke(new Api.help.GetConfig());
  console.log('OK: credenciais aceitas pelo Telegram (help.getConfig, dc', r.thisDc, ')');
  try {
    await client.invoke(
      new Api.auth.SendCode({
        phoneNumber: '+1999999',
        apiId: id,
        apiHash: hash,
        phoneCodeHash: '',
        settings: new Api.CodeSettings({}),
      }),
    );
    console.log('sendCode: inesperado (numero invalido aceito)');
  } catch (e2) {
    const m = String(e2?.errorMessage || e2?.message || e2);
    if (/API_ID_INVALID|API_ID_PUBLISHED_FLOOD/.test(m)) {
      console.log('FALHA: credenciais rejeitadas em auth.sendCode: ' + m + ' (confira api_id/api_hash em my.telegram.org)');
      code = 2;
    } else {
      console.log('OK: auth.sendCode validou as credenciais e rejeitou o telefone de teste como esperado (' + m + ')');
      code = 0;
    }
  }
} catch (e) {
  console.log('FALHA: ' + (e?.errorMessage || e?.message || String(e)));
} finally {
  try {
    await client.destroy();
  } catch {
    // ignora
  }
  process.exit(code);
}
