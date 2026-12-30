// Abstracao minima de plataforma: tudo que e Windows-only (CfAPI, subst/registro,
// PowerShell/DPAPI, instaladores .exe/.msi) so pode ser chamado quando IS_WINDOWS.
// No Linux o Merlin usa pasta sincronizada comum (sem placeholder nativo nesta etapa;
// FUSE fica para uma etapa futura) e AppImage para distribuicao/atualizacao.
export const IS_WINDOWS = process.platform === 'win32';
export const IS_LINUX = process.platform === 'linux';
export type MerlinPlatform = 'windows' | 'linux' | 'other';
export const PLATFORM: MerlinPlatform = IS_WINDOWS ? 'windows' : IS_LINUX ? 'linux' : 'other';

// Caminho do AppImage em execucao (variavel que o runtime do AppImage define).
// Fora de um AppImage (ex.: .deb ou desenvolvimento) devolve null: nesses casos a
// autoatualizacao nao substitui o programa sozinha e avisa para atualizar manualmente.
export function currentAppImagePath(env: NodeJS.ProcessEnv = process.env): string | null {
  const p = String(env.APPIMAGE || '').trim();
  return p.startsWith('/') ? p : null;
}

function desktopQuote(s: string): string {
  return '"' + String(s).replace(/(["$`\\])/g, '\\$1') + '"';
}

// Entrada XDG autostart (~/.config/autostart/merlin-driver.desktop): inicia junto
// com a sessao grafica, em segundo plano (bandeja), igual ao comportamento no Windows.
export function buildAutostartDesktop(execPath: string, iconPath?: string): string {
  const lines = [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Merlin Driver',
    'Comment=Seu Telegram como armazenamento em nuvem',
    `Exec=${desktopQuote(execPath)} --background`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    'Categories=Utility;Network;',
  ];
  if (iconPath) lines.splice(5, 0, `Icon=${iconPath}`);
  return lines.join('\n') + '\n';
}

// Validacao pura da pasta raiz no Linux: caminho absoluto local, fora de diretorios
// de sistema. A checagem de escrita acontece no core (acesso real ao disco).
const LINUX_SYSTEM_DIRS = ['/proc', '/sys', '/dev', '/etc', '/usr', '/bin', '/sbin', '/lib', '/lib64', '/boot', '/var/lib'];
export function validateLinuxRootPath(dir: string): { ok: boolean; message?: string } {
  const p = String(dir || '').trim();
  if (!p.startsWith('/')) {
    return { ok: false, message: 'Escolha uma pasta local com caminho absoluto (ex.: /home/voce/Merlin Driver).' };
  }
  if (p === '/') return { ok: false, message: 'Escolha uma pasta dentro da sua area de usuario, nao a raiz do sistema.' };
  for (const sys of LINUX_SYSTEM_DIRS) {
    if (p === sys || p.startsWith(sys + '/')) {
      return { ok: false, message: `A pasta ${sys} e do sistema. Escolha uma pasta na sua area de usuario (ex.: ~/Merlin Driver).` };
    }
  }
  return { ok: true };
}
