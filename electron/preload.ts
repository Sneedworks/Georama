import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type GeoramaApi, type GeoramaTestApi } from '../src/shared/ipc';

contextBridge.exposeInMainWorld('georama', Object.freeze({
  getAppInfo: () => ipcRenderer.invoke(IPC.getInfo),
  openMap: () => ipcRenderer.invoke(IPC.openMap),
  savePng: (bytes: Uint8Array, suggestedName: string) => ipcRenderer.invoke(IPC.savePng, bytes, suggestedName),
} satisfies GeoramaApi));

// The test surface exists only when the harness sets both flags. A normal run never sees it.
if (process.env.GEORAMA_E2E === '1' && process.env.GEORAMA_VIEWER === '1') {
  contextBridge.exposeInMainWorld('georamaTest', Object.freeze({
    mapPath: process.env.GEORAMA_VIEWER_MAP ?? '',
    // A synthetic border for the window that proves the overlay's flip, never for a real open.
    syntheticBox: process.env.GEORAMA_VIEWER_BOX ?? '',
    syntheticLabel: process.env.GEORAMA_VIEWER_LABEL ?? '',
    labelCacheProof: process.env.GEORAMA_VIEWER_LABELCACHE === '1',
    openPath: (path: string) => ipcRenderer.invoke(IPC.testOpenMap, path),
  } satisfies GeoramaTestApi));
}
