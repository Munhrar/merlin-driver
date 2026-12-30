// Regras para o que o usuario cria direto na pasta/unidade pelo Windows Explorer.
// Arquivos novos sao classificados pela extensao e enviados ao canal principal; pastas de
// categoria existentes (mesmo com outra caixa/acento) sao respeitadas.
import { CATEGORY_ORDER, categoryForFile, type CategoryName } from './categorize';

export function normalizeDiskRel(input: string): string {
  return String(input || '')
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => s.length > 0 && s !== '.' && s !== '..')
    .join('/');
}

function foldName(name: string): string {
  return String(name || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const CATEGORY_BY_FOLD = new Map<string, CategoryName>();
for (const cat of CATEGORY_ORDER) CATEGORY_BY_FOLD.set(foldName(cat), cat);

// "aplicativos", "Aplicativos", "MÚSICAS"/"musicas" -> nome canonico da categoria.
export function canonicalCategoryName(name: string): CategoryName | null {
  return CATEGORY_BY_FOLD.get(foldName(name)) || null;
}

// Arquivos temporarios/ocultos que o Windows ou os apps criam e que nao devem subir sozinhos.
export function isIgnoredLocalName(name: string): boolean {
  const n = String(name || '').trim();
  if (!n) return true;
  if (n.startsWith('.')) return true;
  const low = n.toLowerCase();
  if (low === 'desktop.ini' || low === 'thumbs.db' || low === 'ehthumbs.db') return true;
  if (low.startsWith('~$')) return true;
  if (/\.(tmp|temp|crdownload|partial|part|download|lock)$/i.test(low)) return true;
  if (low === '.merlin-tmp') return true;
  return false;
}

export function isIgnoredLocalDir(name: string): boolean {
  const n = String(name || '').trim();
  if (!n) return true;
  if (n.startsWith('.')) return true;
  const low = n.toLowerCase();
  if (low === '$recycle.bin' || low === 'system volume information' || low === 'recycler') return true;
  if (low === 'desktop.ini' || low === 'thumbs.db') return true;
  return false;
}

export interface LocalTarget {
  target: string;
  category: CategoryName;
  // true quando o arquivo ja esta dentro de uma pasta de categoria valida (o caminho no disco
  // so difere, no maximo, por caixa/acento da pasta de categoria).
  inCategoryFolder: boolean;
}

// Caminho logico no Merlin para um arquivo criado no disco. O layout do canal principal e
// <Categoria>/<nome> (o caminho e derivado do nome do arquivo), entao tudo e achatado:
//   aplicativos/foo.exe        -> Aplicativos/foo.exe
//   Aplicativos/Jogos/foo.exe  -> Aplicativos/foo.exe
//   Trabalho/relatorio.pdf     -> Documentos/relatorio.pdf
//   setup.exe (na raiz)        -> Aplicativos/setup.exe
export function mapLocalFilePath(diskRelRaw: string): LocalTarget {
  const diskRel = normalizeDiskRel(diskRelRaw);
  const segs = diskRel.split('/').filter(Boolean);
  const fileName = segs[segs.length - 1] || '';
  const first = segs[0] || '';
  const asCategory = segs.length > 1 ? canonicalCategoryName(first) : null;
  if (asCategory) {
    return { target: `${asCategory}/${fileName}`, category: asCategory, inCategoryFolder: segs.length === 2 };
  }
  const category = categoryForFile(fileName);
  return { target: `${category}/${fileName}`, category, inCategoryFolder: false };
}

// Junta as pastas de topo visiveis no app: categorias dos arquivos indexados + pastas locais
// criadas pelo usuario que ainda nao tem arquivos sincronizados.
export function mergeLocalFolderNames(dbFolders: string[], diskDirs: string[], disabled: string[]): Array<{ name: string; localOnly: boolean }> {
  const out: Array<{ name: string; localOnly: boolean }> = [];
  const seen = new Set<string>();
  for (const f of dbFolders) {
    const low = f.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    out.push({ name: f, localOnly: false });
  }
  for (const raw of diskDirs) {
    if (isIgnoredLocalDir(raw)) continue;
    const name = canonicalCategoryName(raw) || String(raw || '').trim();
    if (!name) continue;
    const low = name.toLowerCase();
    if (seen.has(low)) continue;
    if (disabled.some((d) => d.toLowerCase() === low)) continue;
    seen.add(low);
    out.push({ name, localOnly: true });
  }
  return out;
}
