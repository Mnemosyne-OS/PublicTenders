/**
 * An in-memory host for the tests: a folder tree, an Agenda that counts what
 * it was given, and a folder picker that answers a fixed path. Never shipped
 * behaviour: only the tests import it.
 */
import type { DirEntry, FolderIO } from '../data/folder';
import type { DossierHost } from '../data/useDossiers';

export interface MemoryHost extends DossierHost {
  files: Map<string, string>;
  dirs: Set<string>;
  agenda: unknown[];
  opened: string[];
}

export function memoryHost(options: { folder?: string | null; agendaAdds?: number; files?: Record<string, string> } = {}): MemoryHost {
  const files = new Map<string, string>(Object.entries(options.files ?? {}));
  const dirs = new Set<string>();
  for (const path of files.keys()) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
  }
  const agenda: unknown[] = [];
  const opened: string[] = [];
  let remembered = options.folder === undefined ? null : options.folder;
  const io: FolderIO = {
    mkdir: async (dir) => {
      const parts = dir.split('/');
      for (let i = 1; i <= parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
      return { success: true };
    },
    readDir: async (dir) => {
      if (!dirs.has(dir)) return { success: false, error: 'ENOENT' };
      const out = new Map<string, DirEntry>();
      for (const d of dirs) if (d.startsWith(`${dir}/`) && !d.slice(dir.length + 1).includes('/')) out.set(d, { name: d.slice(dir.length + 1), path: d, isDirectory: true });
      for (const f of files.keys()) if (f.startsWith(`${dir}/`) && !f.slice(dir.length + 1).includes('/')) out.set(f, { name: f.slice(dir.length + 1), path: f, isDirectory: false });
      return { success: true, files: [...out.values()] };
    },
    readFile: async (path) => (files.has(path) ? { success: true, content: files.get(path)! } : { success: false, error: 'ENOENT' }),
    writeFile: async (path, content) => {
      files.set(path, content);
      return { success: true };
    },
  };
  return {
    io,
    files,
    dirs,
    agenda,
    opened,
    pickFolder: async () => '/home/me/AO',
    readRemembered: async () => remembered,
    remember: async (folder) => {
      remembered = folder;
    },
    addToAgenda: async (event) => {
      agenda.push(event);
      return options.agendaAdds ?? 1;
    },
    openInFiles: async (path) => {
      opened.push(path);
    },
  };
}
