import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('merlin', {
  invoke: (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args),
  onEvent: (cb: (evt: any) => void) => {
    const listener = (_e: unknown, data: any) => cb(data);
    ipcRenderer.on('evt', listener);
    return () => ipcRenderer.removeListener('evt', listener);
  },
});
