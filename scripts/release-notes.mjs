// Gera as notas da release a partir das "Novidades da vX.Y.Z" do README.
// Uso: node scripts/release-notes.mjs <versao> [arquivo-de-saida]
// Sem arquivo de saida, imprime no stdout.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Extrai a secao de novidades da versao; devolve '' se nao encontrar. */
export function extractNovidades(readme, version) {
  const lines = String(readme || '').split(/\r?\n/);
  const start = lines.findIndex((l) => l.includes(`Novidades da v${version}`));
  if (start < 0) return '';
  const body = [];
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^\*\*Inclui a v/.test(l) || /^## /.test(l)) break;
    body.push(l);
  }
  return body.join('\n').trim();
}

const MAX_BULLET = 150;

/** Resume um bullet das novidades: primeira frase, no maximo ~150 caracteres. */
export function summarizeBullet(line) {
  let text = String(line || '').replace(/^\s*-\s+/, '').trim();
  // Links viram so o texto; a previa da release nao precisa das URLs.
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  // Parenteticos longos sao detalhe tecnico: fora do resumo.
  text = text.replace(/\s*\([^)]{25,}\)/g, '');
  // Segunda oracao apos ponto e virgula tambem e detalhe.
  text = text.split(/;\s+/)[0].replace(/\.?$/, '.');
  // Primeira frase: ponto final seguido de espaco + maiuscula (ignora v1.3.3 etc.).
  const m = text.match(/^(.+?\.)\s+(?=[A-ZÀ-Ú])/s);
  if (m) text = m[1];
  if (text.length > MAX_BULLET) {
    text = text.slice(0, MAX_BULLET - 1);
    const cut = text.lastIndexOf(' ');
    if (cut > 60) text = text.slice(0, cut);
    text = text.replace(/[\s,;:—-]+$/, '') + '…';
  }
  // Fecha negrito aberto pelo corte.
  if ((text.match(/\*\*/g) || []).length % 2 === 1) text += '**';
  return `- ${text}`;
}

/** Novidades resumidas para a previa da release: um bullet curto por item. */
export function summarizeNovidades(novidades) {
  return String(novidades || '')
    .split(/\r?\n/)
    .filter((l) => /^\s*-\s+/.test(l))
    .map(summarizeBullet)
    .join('\n');
}

export function buildReleaseNotes(readme, version) {
  const novidades = summarizeNovidades(extractNovidades(readme, version));
  const parts = [
    '![Merlin Driver](https://raw.githubusercontent.com/Munhrar/merlin-driver/main/banner.png)',
    '',
    `## Merlin Driver ${version}`,
    '',
  ];
  if (novidades) parts.push(novidades, '');
  parts.push(
    '### Downloads',
    '',
    `- **Windows:** \`MerlinDriver-Setup-${version}.exe\` (NSIS) ou \`MerlinDriver-Setup-${version}.msi\``,
    `- **Linux:** \`MerlinDriver-${version}.AppImage\` ou \`MerlinDriver-${version}.deb\``,
    '',
    'Instaladores gerados automaticamente pelo GitHub Actions a partir do código desta tag.',
    '',
  );
  return parts.join('\n');
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const version = String(process.argv[2] || '').replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    console.error('Uso: node scripts/release-notes.mjs <versao> [arquivo-de-saida]');
    process.exit(1);
  }
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const notes = buildReleaseNotes(readFileSync(join(repo, 'README.md'), 'utf8'), version);
  if (process.argv[3]) writeFileSync(resolve(process.argv[3]), notes, 'utf8');
  else process.stdout.write(notes);
}
