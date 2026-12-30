// Classificacao automatica de arquivos do Merlin Driver por tipo.
// As categorias sao as pastas de primeiro nivel exibidas no app e no Explorer.
export const CATEGORY_ORDER = ['Fotos', 'Vídeos', 'Músicas', 'Documentos', 'Aplicativos', 'Compactados', 'Outros'] as const;
export type CategoryName = (typeof CATEGORY_ORDER)[number];

const EXTENSIONS: Record<Exclude<CategoryName, 'Outros'>, string[]> = {
  Fotos: [
    'jpg', 'jpeg', 'jpe', 'jfif', 'png', 'gif', 'webp', 'bmp', 'svg', 'heic', 'heif', 'avif',
    'tif', 'tiff', 'ico', 'psd', 'raw', 'cr2', 'cr3', 'nef', 'arw', 'dng', 'orf', 'rw2', 'srw',
  ],
  'Vídeos': [
    'mp4', 'm4v', 'mkv', 'mov', 'avi', 'webm', 'wmv', 'flv', 'mpg', 'mpeg', 'mpe', '3gp', '3g2',
    'ts', 'mts', 'm2ts', 'vob', 'ogv', 'rm', 'rmvb', 'asf', 'divx',
  ],
  'Músicas': [
    'mp3', 'wav', 'flac', 'ogg', 'oga', 'm4a', 'aac', 'opus', 'wma', 'aiff', 'aif', 'alac', 'ape',
    'mka', 'mid', 'midi', 'amr',
  ],
  Documentos: [
    'pdf', 'doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'markdown', 'xls', 'xlsx', 'ods', 'csv',
    'ppt', 'pptx', 'odp', 'epub', 'mobi', 'azw3', 'html', 'htm', 'xhtml', 'xml', 'json', 'yaml',
    'yml', 'log', 'tex', 'pages', 'numbers', 'key', 'chm', 'djvu',
  ],
  Aplicativos: [
    'exe', 'msi', 'msix', 'msixbundle', 'appx', 'appxbundle', 'apk', 'xapk', 'apks', 'aab',
    'ipa', 'dmg', 'pkg', 'deb', 'rpm', 'appimage', 'bat', 'cmd', 'com', 'ps1', 'vbs', 'jar', 'reg',
    'scr', 'cpl', 'lnk',
  ],
  Compactados: [
    'zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'tbz2', 'xz', 'txz', 'zst', 'lz', 'lzma', 'iso',
    'cab', 'arj', 'lzh', 'ace', 'war',
  ],
};

const LOOKUP = new Map<string, CategoryName>();
for (const cat of Object.keys(EXTENSIONS) as Array<Exclude<CategoryName, 'Outros'>>) {
  for (const ext of EXTENSIONS[cat]) LOOKUP.set(ext, cat);
}

export function extensionOf(fileName: string): string {
  const base = String(fileName || '').replace(/\\/g, '/').split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

export function categoryForFile(fileName: string): CategoryName {
  return LOOKUP.get(extensionOf(fileName)) || 'Outros';
}

export function categoryRank(name: string): number {
  const i = (CATEGORY_ORDER as readonly string[]).indexOf(name);
  return i >= 0 ? i : CATEGORY_ORDER.length;
}

export function isCategoryName(name: string): boolean {
  return (CATEGORY_ORDER as readonly string[]).includes(name);
}

// Caminho no Merlin: <Categoria>/<nome do arquivo>. O nome do arquivo e preservado.
export function categoryPathForFile(fileName: string): string {
  const base = String(fileName || '').replace(/\\/g, '/').split('/').pop() || '';
  return `${categoryForFile(base)}/${base}`;
}

// Mantido para compatibilidade: tambem separa somente por tipo (sem manter a pasta de origem).
export function categoryPathForFolderFile(_folderName: string, innerRel: string): string {
  const inner = String(innerRel || '').replace(/\\/g, '/').replace(/^\/+/, '');
  return categoryPathForFile(inner);
}
