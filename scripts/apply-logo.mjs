// Extrai o pacote de marca (merlin-driver-logo-pack.zip) para brand/ e instala
// o icone novo em build/icon.ico e build/icon.png (usados pelo electron-builder e pela janela).
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const zip = join(repo, 'merlin-driver-logo-pack.zip');
const brandDir = join(repo, 'brand');
const buildDir = join(repo, 'build');

if (!existsSync(zip)) {
  console.error('ERRO: merlin-driver-logo-pack.zip nao encontrado na raiz do projeto.');
  process.exit(1);
}
// recria brand/ do zero para nao deixar sobras de versoes antigas do pacote
rmSync(brandDir, { recursive: true, force: true });
mkdirSync(brandDir, { recursive: true });
mkdirSync(buildDir, { recursive: true });

// PowerShell tem ZipFile nativo em qualquer Windows 10/11; evita dependencia npm.
const ps = `
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead('${zip.replace(/'/g, "''")}')
try {
  foreach ($e in $zip.Entries) {
    if ($e.FullName.EndsWith('/')) { continue }
    $dest = Join-Path '${brandDir.replace(/'/g, "''")}' $e.Name
    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, $dest, $true)
  }
} finally { $zip.Dispose() }
`;
execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'inherit' });

const need = [
  'merlin-driver.ico',
  'merlin-driver-icon-1024.png',
  'merlin-driver-icon-512.png',
  'merlin-driver-icon-256.png',
  'merlin-driver-icon.svg',
  'merlin-driver-logo-dark.png',
  'merlin-driver-logo-dark.svg',
  'merlin-driver-logo-light.png',
  'merlin-driver-logo-light.svg',
];
for (const f of need) {
  if (!existsSync(join(brandDir, f))) {
    console.error('ERRO: pacote de logo sem o arquivo ' + f);
    process.exit(1);
  }
}

// Confere se o .ico contem uma entrada 256x256 (exigencia do electron-builder).
const ico = readFileSync(join(brandDir, 'merlin-driver.ico'));
const count = ico.readUInt16LE(4);
const sizes = [];
let has256 = false;
for (let i = 0; i < count; i++) {
  const w = ico[6 + i * 16] || 256;
  const h = ico[7 + i * 16] || 256;
  sizes.push(`${w}x${h}`);
  if (w === 256 && h === 256) has256 = true;
}
if (!has256) {
  console.error('ERRO: merlin-driver.ico nao tem imagem 256x256 (' + sizes.join(', ') + ')');
  process.exit(1);
}

copyFileSync(join(brandDir, 'merlin-driver.ico'), join(buildDir, 'icon.ico'));
copyFileSync(join(brandDir, 'merlin-driver-icon-512.png'), join(buildDir, 'icon.png'));

const files = readdirSync(brandDir).sort();
console.log(`logo aplicado: brand/ (${files.length} arquivos) | build/icon.ico (${statSync(join(buildDir, 'icon.ico')).size} bytes, ${sizes.join(' ')}) | build/icon.png`);
