// SPDX-License-Identifier: AGPL-3.0-only
// Ponte do pop-up de aceno (assets/wave.html). Só ações específicas, nunca o Node.
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('wave', {
  onShow: (cb: (w: unknown) => void) => {
    ipcRenderer.on('wave:show', (_e, w) => cb(w));
  },
  ready: () => ipcRenderer.send('wave:action', 'ready'),
  action: (kind: 'goto' | 'back', from: string) => ipcRenderer.send('wave:action', kind, from),
  resize: (h: number) => ipcRenderer.send('wave:action', 'resize', h),
  empty: () => ipcRenderer.send('wave:action', 'empty'),
});
