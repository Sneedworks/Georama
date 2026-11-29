import { dialog, ipcMain } from 'electron';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import {
  IPC,
  refusalFor,
  type AppInfo,
  type OpenMapResult,
  type SavePngResult,
} from '../src/shared/ipc.ts';
import { isEditorDocument } from './navigation-guard.ts';

/** Evaluate current authority on every invocation; never trust a resource origin. */
export function isTrustedSender(event: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>, expectedWebContents: WebContents | null, editorUrl: string): boolean {
  const frame = event.senderFrame;
  return expectedWebContents !== null && event.sender === expectedWebContents
    && frame !== null && frame !== undefined && frame === expectedWebContents.mainFrame
    && !frame.parent && isEditorDocument(frame.url, editorUrl);
}

/** Read one map for the viewer. The path is always the one this process chose, never the renderer's. */
async function readMapForViewer(file: string): Promise<OpenMapResult> {
  try {
    const info = await stat(file);
    if (!info.isFile()) return { cancelled: false, ok: false, code: 'read' };
    const refusal = refusalFor(basename(file), info.size);
    if (refusal !== null) return { cancelled: false, ok: false, code: refusal };
    const bytes = new Uint8Array(await readFile(file));
    if (bytes.byteLength !== info.size) return { cancelled: false, ok: false, code: 'read' };
    return { cancelled: false, ok: true, name: basename(file), bytes };
  } catch {
    return { cancelled: false, ok: false, code: 'read' };
  }
}

/** A save name the dialog may start from: one segment, .png, nothing from the map's own path. */
function suggestedPngName(value: unknown): string {
  const raw = typeof value === 'string' && value.length > 0 ? basename(value) : 'view.png';
  return raw.toLowerCase().endsWith('.png') ? raw : `${raw}.png`;
}

/** The open dialog and the read. Called only after the sender check has passed. */
async function openMapFlow(): Promise<OpenMapResult> {
  const picked = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'Wonderdraft map', extensions: ['wonderdraft_map'] }],
  });
  if (picked.canceled || picked.filePaths.length === 0) return { cancelled: true } satisfies OpenMapResult;
  return readMapForViewer(picked.filePaths[0]);
}

/** The save dialog and the write. Called only after the sender and input checks have passed. */
async function savePngFlow(bytes: Uint8Array, suggestion: unknown): Promise<SavePngResult> {
  const picked = await dialog.showSaveDialog({
    defaultPath: suggestedPngName(suggestion),
    filters: [{ name: 'PNG image', extensions: ['png'] }],
  });
  if (picked.canceled || picked.filePath === undefined || picked.filePath.length === 0) {
    return { saved: false, code: 'cancel' } satisfies SavePngResult;
  }
  try {
    await writeFile(picked.filePath, bytes);
    return { saved: true } satisfies SavePngResult;
  } catch {
    return { saved: false, code: 'write' } satisfies SavePngResult;
  }
}

export function registerIpc(info: () => AppInfo, expectedWebContents: () => WebContents | null, editorUrl: string): void {
  // Every handler below refuses an untrusted sender synchronously, before any async work,
  // so a rejected event never reaches a provider and never starts a dialog.
  const trusted = (event: IpcMainInvokeEvent): boolean =>
    isTrustedSender(event, expectedWebContents(), editorUrl);

  ipcMain.handle(IPC.getInfo, event => {
    if (!trusted(event)) throw new Error('untrusted sender');
    return info();
  });

  ipcMain.handle(IPC.openMap, event => {
    if (!trusted(event)) throw new Error('untrusted sender');
    return openMapFlow();
  });

  ipcMain.handle(IPC.savePng, (event, bytes: unknown, suggestion: unknown) => {
    if (!trusted(event)) throw new Error('untrusted sender');
    if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
      return { saved: false, code: 'input' } satisfies SavePngResult;
    }
    return savePngFlow(bytes, suggestion);
  });

  ipcMain.handle(IPC.testOpenMap, (event, path: unknown) => {
    if (!trusted(event)) throw new Error('untrusted sender');
    if (process.env.GEORAMA_E2E !== '1' || process.env.GEORAMA_VIEWER !== '1') {
      throw new Error('test surface is not available');
    }
    const allowed = process.env.GEORAMA_VIEWER_MAP;
    if (typeof path !== 'string' || allowed === undefined || path !== allowed) {
      throw new Error('test surface accepts one path');
    }
    return readMapForViewer(allowed);
  });
}
