/**
 * The kept notices (doc 254 lot 2): the folder the person chose, what is in
 * it, and the three things done to it (keep a notice, change its state, read
 * it again). Every write goes to disk first; the screen shows what the disk
 * holds.
 *
 * The deadline goes into the host's Agenda ONCE, when the notice is kept: a
 * change of state never adds a second event.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { agendaEvent, newDossier, sortDossiers, type Dossier, type DossierStatus } from '../model/dossier';
import type { Tender } from '../model/boamp';
import { loadDossiers, saveDossier, StoreError, type FolderIO } from './folder';
import { addToAgenda, hostIO, openInFiles, pickFolder, readRememberedFolder, rememberFolder } from './host';

/** What the store asks of the host, injected so the screen tests run without one. */
export interface DossierHost {
  io: FolderIO;
  pickFolder(): Promise<string | null>;
  readRemembered(): Promise<string | null>;
  remember(folder: string): Promise<void>;
  addToAgenda(event: NonNullable<ReturnType<typeof agendaEvent>>): Promise<number>;
  openInFiles(path: string): Promise<void>;
}

export const realDossierHost: DossierHost = {
  io: hostIO,
  pickFolder,
  readRemembered: readRememberedFolder,
  remember: rememberFolder,
  addToAgenda,
  openInFiles,
};

export type DossierState =
  | { kind: 'booting' }
  | { kind: 'noFolder' }
  | { kind: 'loading'; root: string }
  | { kind: 'ready'; root: string; dossiers: Dossier[]; unreadable: string[] }
  | { kind: 'error'; root: string; code: string };

export interface KeepResult {
  dossier: Dossier;
  /** True when the host reported the deadline added to its Agenda. */
  inAgenda: boolean;
}

const codeOf = (err: unknown) => (err instanceof StoreError ? err.code : err instanceof Error && /^[A-Z_]+$/.test(err.message) ? err.message : 'IO_FAILED');

export interface Dossiers {
  state: DossierState;
  chooseFolder(): Promise<void>;
  reload(): void;
  /** Keeps a notice; `agendaTitle` comes already translated. */
  keep(tender: Tender, agendaTitle: string): Promise<KeepResult>;
  setStatus(key: string, status: DossierStatus): Promise<void>;
  find(tender: Pick<Tender, 'id' | 'source'>): Dossier | undefined;
  host: DossierHost;
}

export function useDossiers(host: DossierHost = realDossierHost): Dossiers {
  const [state, setState] = useState<DossierState>({ kind: 'booting' });
  const latest = useRef(state);
  latest.current = state;
  const [attempt, setAttempt] = useState(0);
  const [root, setRoot] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    host.readRemembered().then(
      (folder) => {
        if (!live) return;
        if (folder) setRoot(folder);
        else setState({ kind: 'noFolder' });
      },
      (err) => {
        console.warn('[mnemo-tenders] remembered folder unreadable:', err);
        if (live) setState({ kind: 'noFolder' });
      },
    );
    return () => {
      live = false;
    };
  }, [host]);

  useEffect(() => {
    if (!root) return;
    let live = true;
    setState({ kind: 'loading', root });
    loadDossiers(host.io, root).then(
      (loaded) => live && setState({ kind: 'ready', root, dossiers: sortDossiers(loaded.dossiers), unreadable: loaded.unreadable }),
      (err) => {
        console.error('[mnemo-tenders] kept notices unreadable:', err);
        if (live) setState({ kind: 'error', root, code: codeOf(err) });
      },
    );
    return () => {
      live = false;
    };
  }, [host, root, attempt]);

  const chooseFolder = useCallback(async () => {
    const folder = await host.pickFolder();
    if (!folder) return;
    await host.remember(folder);
    setRoot(folder);
    setAttempt((n) => n + 1);
  }, [host]);

  const ready = (): Extract<DossierState, { kind: 'ready' }> => {
    const s = latest.current;
    if (s.kind !== 'ready') throw new Error(s.kind === 'noFolder' || s.kind === 'booting' ? 'NO_FOLDER' : 'NOT_READY');
    return s;
  };

  const put = (s: Extract<DossierState, { kind: 'ready' }>, dossier: Dossier) => {
    const next = { ...s, dossiers: sortDossiers([...s.dossiers.filter((d) => d.key !== dossier.key), dossier]) };
    latest.current = next;
    setState(next);
  };

  const keep = useCallback(async (tender: Tender, agendaTitle: string): Promise<KeepResult> => {
    const s = ready();
    const now = new Date().toISOString();
    const existing = s.dossiers.find((d) => d.tender.id === tender.id && (d.tender.source ?? 'boamp') === (tender.source ?? 'boamp'));
    if (existing) return { dossier: existing, inAgenda: !!existing.agendaAt };
    const dossier = newDossier(tender, now);
    if (!dossier) throw new StoreError('BAD_KEY', tender.id);
    // Its fiche is there and unreadable: writing a new one would lose its state and ring the Agenda twice.
    if (s.unreadable.includes(`avis/${dossier.key}`)) throw new Error('FICHE_UNREADABLE');
    await saveDossier(host.io, s.root, dossier);
    put(s, dossier);
    const event = agendaEvent(tender, agendaTitle);
    if (!event) return { dossier, inAgenda: false };
    let added = 0;
    try {
      added = await host.addToAgenda(event);
    } catch (err) {
      // Refused or no Agenda: the notice stays kept, the screen says the date is not in the Agenda.
      console.warn('[mnemo-tenders] agenda refused:', err);
    }
    if (added <= 0) return { dossier, inAgenda: false };
    const withAgenda: Dossier = { ...dossier, agendaAt: new Date().toISOString() };
    await saveDossier(host.io, s.root, withAgenda);
    put(ready(), withAgenda);
    return { dossier: withAgenda, inAgenda: true };
  }, [host]);

  const setStatus = useCallback(async (key: string, status: DossierStatus) => {
    const s = ready();
    const current = s.dossiers.find((d) => d.key === key);
    if (!current) throw new Error('NOT_KEPT');
    if (current.status === status) return;
    const next: Dossier = { ...current, status, updatedAt: new Date().toISOString() };
    await saveDossier(host.io, s.root, next);
    put(ready(), next);
  }, [host]);

  const find = useCallback(
    (tender: Pick<Tender, 'id' | 'source'>) => {
      const s = latest.current;
      return s.kind === 'ready' ? s.dossiers.find((d) => d.tender.id === tender.id && (d.tender.source ?? 'boamp') === (tender.source ?? 'boamp')) : undefined;
    },
    [],
  );

  return { state, chooseFolder, reload: useCallback(() => setAttempt((n) => n + 1), []), keep, setStatus, find, host };
}
