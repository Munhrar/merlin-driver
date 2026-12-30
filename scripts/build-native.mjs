// Compila native/MerlinCf.cs em build/MerlinCf.exe usando o csc.exe do .NET Framework 4.x.
// Nao precisa de Visual Studio nem Windows SDK.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const cscCandidates = [
  'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
];
const csc = cscCandidates.find((p) => existsSync(p));
if (!csc) {
  console.error('csc.exe do .NET Framework 4.x nao encontrado.');
  process.exit(1);
}

const src = join(repo, 'native', 'MerlinCf.cs');
const outDir = join(repo, 'build');
mkdirSync(outDir, { recursive: true });
const out = join(outDir, 'MerlinCf.exe');

const args = [
  '/nologo',
  '/target:exe',
  '/platform:x64',
  '/optimize+',
  '/warn:4',
  `/out:${out}`,
  src,
];

try {
  const log = execFileSync(csc, args, { encoding: 'utf8', windowsHide: true });
  if (log.trim()) console.log(log.trim());
} catch (err) {
  console.error('falha ao compilar MerlinCf.cs');
  console.error(err.stdout || '');
  console.error(err.stderr || '');
  process.exit(1);
}
console.log(`MerlinCf.exe ok (${statSync(out).size} bytes) -> ${out}`);
