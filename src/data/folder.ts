/**
 * The kept notices on disk (doc 254 lot 2). The four file calls are injected
 * so the store runs in tests without a host (the ProspectionCRM pattern,
 * doc 198 §5).
 *
 * ⚠️ The host's writeFile is a plain overwrite, not an atomic rename. A fiche
 * a crash left truncated is reported by name (`unreadable`), never dropped.
 */
import { FICHE_FILE, NOTICES_DIR, isSafeKey, normalizeDossier, type Dossier } from '../model/dossier';

export interface DirEntry {
  name: string;
  path: string;
  isDirectory: boolean;
}

export interface FolderIO {
  mkdir(dirPath: string): Promise<{ success: boolean; error?: string }>;
  readDir(dirPath: string): Promise<{ success: boolean; files?: DirEntry[]; error?: string }>;
  readFile(filePath: string): Promise<{ success: boolean; content?: string; error?: string }>;
  writeFile(filePath: string, content: string): Promise<{ success: boolean; error?: string }>;
}

export class StoreError extends Error {
  constructor(public readonly code: 'MKDIR_FAILED' | 'LIST_FAILED' | 'WRITE_FAILED' | 'READ_FAILED' | 'BAD_KEY', detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'StoreError';
  }
}

/** Join with the separator the root already uses, so a Windows path stays one. */
export function joinPath(root: string, ...parts: string[]): string {
  const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/';
  return [root.replace(/[\\/]+$/, ''), ...parts].join(sep);
}

export function dossierDir(root: string, key: string): string {
  if (!isSafeKey(key)) throw new StoreError('BAD_KEY', key);
  return joinPath(root, NOTICES_DIR, key);
}

export interface LoadedDossiers {
  dossiers: Dossier[];
  /** Folders under avis/ whose fiche exists and could not be read. Shown to the person. */
  unreadable: string[];
}

/** Every avis/<key>/fiche.json. A listing failure is an ERROR, never an empty list. */
export async function loadDossiers(io: FolderIO, root: string): Promise<LoadedDossiers> {
  const base = joinPath(root, NOTICES_DIR);
  const made = await io.mkdir(base);
  if (!made.success) throw new StoreError('MKDIR_FAILED', made.error);
  const listed = await io.readDir(base);
  if (!listed.success) throw new StoreError('LIST_FAILED', listed.error);
  const dirs = (listed.files ?? []).filter((f) => f.isDirectory && isSafeKey(f.name));
  const read = await Promise.all(
    dirs.map(async (dir) => {
      try {
        const r = await io.readFile(joinPath(dir.path, FICHE_FILE));
        // A folder without a fiche is not a kept notice (made by the person, or a crash before the first write).
        if (!r.success || typeof r.content !== 'string') return { dir, dossier: null, missing: true };
        const dossier = normalizeDossier(JSON.parse(r.content));
        return { dir, dossier: dossier && dossier.key === dir.name ? dossier : null, missing: false };
      } catch (err) {
        console.warn(`[mnemo-tenders] could not read ${NOTICES_DIR}/${dir.name}/${FICHE_FILE}:`, err);
        return { dir, dossier: null, missing: false };
      }
    }),
  );
  const dossiers: Dossier[] = [];
  const unreadable: string[] = [];
  for (const { dir, dossier, missing } of read) {
    if (dossier) dossiers.push(dossier);
    else if (!missing) unreadable.push(`${NOTICES_DIR}/${dir.name}`);
  }
  return { dossiers, unreadable: unreadable.sort() };
}

export async function saveDossier(io: FolderIO, root: string, dossier: Dossier): Promise<void> {
  const dir = dossierDir(root, dossier.key);
  const made = await io.mkdir(dir);
  if (!made.success) throw new StoreError('MKDIR_FAILED', made.error);
  const written = await io.writeFile(joinPath(dir, FICHE_FILE), `${JSON.stringify(dossier, null, 2)}\n`);
  if (!written.success) throw new StoreError('WRITE_FAILED', written.error);
}

/** The files of a folder (not its sub-folders), the folder created when missing. */
export async function listFiles(io: FolderIO, dir: string): Promise<DirEntry[]> {
  const made = await io.mkdir(dir);
  if (!made.success) throw new StoreError('MKDIR_FAILED', made.error);
  const listed = await io.readDir(dir);
  if (!listed.success) throw new StoreError('LIST_FAILED', listed.error);
  return (listed.files ?? []).filter((f) => !f.isDirectory);
}

/** Writes a text file in a folder, the folder created when missing. */
export async function writeText(io: FolderIO, dir: string, name: string, content: string): Promise<string> {
  if (!/^[A-Za-z0-9 ._-]{1,100}$/.test(name) || name.includes('..')) throw new StoreError('BAD_KEY', name);
  const made = await io.mkdir(dir);
  if (!made.success) throw new StoreError('MKDIR_FAILED', made.error);
  const path = joinPath(dir, name);
  const written = await io.writeFile(path, content);
  if (!written.success) throw new StoreError('WRITE_FAILED', written.error);
  return path;
}
