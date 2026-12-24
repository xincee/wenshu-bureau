import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { isAllowedIpcMethod } from '../shared/ipc/contract';

contextBridge.exposeInMainWorld('suku', {
  call: (method: string, ...args: unknown[]) => {
    if (typeof method !== 'string' || !isAllowedIpcMethod(method)) {
      return Promise.reject(new Error(`unknown method ${String(method)}`));
    }
    return ipcRenderer.invoke('suku:call', method, ...args);
  },
  on: (cb: (evt: unknown) => void) => {
    const fn = (_e: unknown, evt: unknown) => cb(evt);
    ipcRenderer.on('suku:event', fn);
    return () => ipcRenderer.removeListener('suku:event', fn);
  },
  startDrag: (ids: number[]) => ipcRenderer.send('suku:drag', ids),
  pathForFile: (f: File) => webUtils.getPathForFile(f),
  platform: process.platform,
});
