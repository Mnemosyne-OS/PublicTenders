/**
 * Everything the tenders cartridge asks of the host, in one place.
 *
 * The BOAMP does NOT come through here: it opens CORS, so the iframe calls it
 * directly (doc 254 §2). TED does, in `ted.ts`, because it answers POST only
 * and without CORS.
 *
 * Rule 9: every call carries its own deadline. File reads and writes answer
 * in milliseconds and get 15 s. The calls that may open a permission dialog
 * (choosing a folder, the first listing, the Agenda, the model) keep the
 * SDK's long default or their own: a person reading a permission dialog must
 * not be timed out.
 */
import { MnemoCartridgeSDK } from '../sdk/mnemo-sdk';
import type { DirEntry, FolderIO } from './folder';

/** Must match "name" in mnemo-plugin.json. */
export const PLUGIN_ID = '@mnemosyne-plugins/mnemo-tenders';

export const sdk = new MnemoCartridgeSDK(PLUGIN_ID);

const IO_TIMEOUT_MS = 15_000;

/** Inside the shell? Outside it (a plain browser in dev) there is no host. */
export const inShell = (): boolean => typeof window !== 'undefined' && window.parent !== window;

/** Opens a link in the person's browser: through the host in the shell (frames have no popups), a new tab outside it. */
export async function openExternal(url: string): Promise<void> {
  if (!inShell()) {
    window.open(url, '_blank', 'noopener');
    return;
  }
  await sdk.invoke('shell.openExternal', { url }, IO_TIMEOUT_MS);
}

// ── The folder of kept notices (lot 2) ────────────────────────────────────

/** The four file calls of the store. mkdir and readDir come first in a session: they may open the permission dialog. */
export const hostIO: FolderIO = {
  mkdir: (dirPath) => sdk.invoke('dialog.mkdir', { dirPath }),
  readDir: (dirPath) => sdk.invoke<{ success: boolean; files?: DirEntry[]; error?: string }>('dialog.readDir', { dirPath }),
  readFile: (filePath) => sdk.invoke('dialog.readFile', { filePath }, IO_TIMEOUT_MS),
  writeFile: (filePath, content) => sdk.invoke('dialog.writeFile', { filePath, content }, IO_TIMEOUT_MS),
};

/** Opens the host's folder picker. Null when the person cancels. */
export function pickFolder(): Promise<string | null> {
  return sdk.selectFolder();
}

/** Opens a folder of the person's in their file manager. */
export async function openInFiles(path: string): Promise<void> {
  await sdk.invoke('dialog.openInOS', { filePath: path }, IO_TIMEOUT_MS);
}

const FOLDER_KEY = 'mnemo_tenders_folder';

/** Where the kept notices live: this frame's storage first, the host's mirror when the frame's origin changed (dev port vs packaged). */
export async function readRememberedFolder(): Promise<string | null> {
  try {
    const local = localStorage.getItem(FOLDER_KEY);
    if (local) return local;
  } catch (err) {
    console.warn('[mnemo-tenders] localStorage unreadable:', err);
  }
  if (!inShell()) return null;
  const res = await sdk.invoke<{ state: { folder?: unknown } | null }>('state.get', undefined, IO_TIMEOUT_MS);
  const folder = res?.state?.folder;
  return typeof folder === 'string' && folder.trim() ? folder : null;
}

export async function rememberFolder(folder: string): Promise<void> {
  try {
    localStorage.setItem(FOLDER_KEY, folder);
  } catch (err) {
    console.warn('[mnemo-tenders] localStorage write refused:', err);
  }
  if (inShell()) await sdk.invoke('state.set', { state: { folder } }, IO_TIMEOUT_MS);
}

/** Puts one event in the host's Agenda; resolves how many the host REPORTS as added (0 = not there). */
export async function addToAgenda(event: { title: string; start: string; end: string; description?: string; alarmMinutesBefore: number }): Promise<number> {
  const res = await sdk.invoke<{ added?: number }>('agenda.add', { events: [event] });
  return typeof res?.added === 'number' ? res.added : 0;
}
