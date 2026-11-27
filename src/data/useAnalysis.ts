/**
 * The analysis of a kept notice (doc 254 lots 3 and 4), on disk in its own
 * folder (`analyse.json`), so it survives the window and an agent of the IDE
 * reads the same thing (lot 5).
 *
 * Four clicks, in order, each saved before the next:
 *  1. pieces   — one model call on the rules file (memory off);
 *  2. company  — one model call matching the pieces to `entreprise/` by name;
 *  3. memory   — one model call, memory ON, on the vault the person chose;
 *  4. drafts   — two model calls (letter, memo), memory ON, written to
 *                `brouillons/` under new names.
 *
 * The vault « of the company » is the person's setting, kept in the folder
 * (`reglages.json`), never guessed.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { addCall, NO_CALLS, type CostTally } from '../model/callCost';
import { COMPANY_DIR, DRAFTS_DIR, type Dossier } from '../model/dossier';
import { parseNoticeDate } from '../model/dates';
import { draftFile, draftName, draftPrompt, DRAFT_KINDS } from '../model/drafts';
import { matchPrompt, memoryPrompt, parseMatches, parseMemory, parsePieces, piecesPrompt, pickRulesFile, placePieces, type MemoryHit, type Piece, type PieceMatch, type Placed } from '../model/pieces';
import { dossierDir, joinPath, listFiles, writeText, type DirEntry, type FolderIO } from './folder';
import { InferFailure, type ModelHost } from './model';

export const ANALYSIS_FILE = 'analyse.json';
export const SETTINGS_FILE = 'reglages.json';

export interface Analysis {
  version: 1;
  rulesFile: string;
  pieces: Piece[];
  /** The model's answer stopped before its end: the list may be short. */
  cut: boolean;
  /** How long the rules text was: past RULES_CHARS the model read only the start, and the screen says so. */
  rulesChars?: number;
  matches?: PieceMatch[];
  memory?: { vaultId: string; hits: MemoryHit[]; sources: string[] };
  drafts?: string[];
  calls: CostTally;
  updatedAt: string;
}

export function normalizeAnalysis(raw: unknown): Analysis | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<Analysis>;
  if (typeof r.rulesFile !== 'string' || !Array.isArray(r.pieces)) return null;
  const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const memory = r.memory as Partial<NonNullable<Analysis['memory']>> | undefined;
  return {
    version: 1,
    rulesFile: r.rulesFile,
    pieces: r.pieces.filter((p): p is Piece => !!p && typeof p.id === 'string' && typeof p.name === 'string'),
    cut: r.cut === true,
    ...(typeof r.rulesChars === 'number' ? { rulesChars: r.rulesChars } : {}),
    ...(Array.isArray(r.matches)
      ? { matches: r.matches.filter((m): m is PieceMatch => !!m && typeof m.pieceId === 'string' && (m.file === null || typeof m.file === 'string')) }
      : {}),
    ...(memory && typeof memory.vaultId === 'string'
      ? {
          memory: {
            vaultId: memory.vaultId,
            hits: Array.isArray(memory.hits) ? memory.hits.filter((h): h is MemoryHit => !!h && typeof h.pieceId === 'string' && typeof h.found === 'string') : [],
            sources: strings(memory.sources),
          },
        }
      : {}),
    ...(Array.isArray(r.drafts) ? { drafts: strings(r.drafts) } : {}),
    calls: { ...NO_CALLS, ...(r.calls && typeof r.calls === 'object' ? r.calls : {}) },
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : '',
  };
}

/** A record that holds only what the calls cost: kept when the first step failed, so a billed call is never lost. */
const costOnly = (calls: CostTally): Analysis => ({ version: 1, rulesFile: '', pieces: [], cut: false, calls, updatedAt: '' });

export type Step = 'pieces' | 'company' | 'memory' | 'drafts';

/** How many model calls each click makes: said on the button before it is clicked. */
export const CALLS_PER_STEP: Record<Step, number> = { pieces: 1, company: 1, memory: 1, drafts: DRAFT_KINDS.length };

export type AnalysisState =
  | { kind: 'loading' }
  | { kind: 'error'; code: string }
  | {
      kind: 'ready';
      files: DirEntry[];
      company: DirEntry[];
      analysis: Analysis | null;
      /** `analyse.json` is there and is not an analysis: it is named, and no step writes over it. */
      analysisUnreadable: boolean;
      companyVault: string | null;
    };

export interface AnalysisDeps {
  io: FolderIO;
  model: ModelHost;
  lang: string;
  /** The words the draft files carry, already translated. */
  words: { banner: string; sourcesTitle: string; unknownSource: string };
}

const codeOf = (err: unknown) => (err instanceof Error ? err.message.split(':')[0]!.trim() || 'FAILED' : 'FAILED');

/** Absent, read, or there and unreadable: three states, never two. */
type JsonRead = { kind: 'absent' } | { kind: 'ok'; value: unknown } | { kind: 'bad' };

async function readJson(io: FolderIO, dir: string, name: string, listed: readonly DirEntry[]): Promise<JsonRead> {
  if (!listed.some((f) => f.name === name)) return { kind: 'absent' };
  const r = await io.readFile(joinPath(dir, name));
  if (!r.success || typeof r.content !== 'string') return { kind: 'bad' };
  try {
    return { kind: 'ok', value: JSON.parse(r.content) };
  } catch (err) {
    console.warn('[mnemo-tenders] unreadable JSON, left as it is:', name, err);
    return { kind: 'bad' };
  }
}

/** A notice's saved analysis: null when none was made, 'unreadable' when the file is there and is not one. */
export async function loadAnalysis(io: FolderIO, dir: string): Promise<Analysis | null | 'unreadable'> {
  const files = await listFiles(io, dir);
  const read = await readJson(io, dir, ANALYSIS_FILE, files);
  if (read.kind === 'absent') return null;
  const analysis = read.kind === 'ok' ? normalizeAnalysis(read.value) : null;
  return analysis ?? 'unreadable';
}

// ── One step at a time per notice, whatever window is showing it ──────────
// The panel unmounts when the person opens another notice; the calls go on.
// The lock lives here, not in the panel, so a panel opened again shows the
// step still running and cannot start a second one over it.
const RUNNING = new Map<string, Step>();
const runningListeners = new Set<() => void>();
const announce = () => runningListeners.forEach((fn) => fn());

export function useAnalysis(dossier: Dossier, root: string, deps: AnalysisDeps) {
  const [state, setState] = useState<AnalysisState>({ kind: 'loading' });
  const [failure, setFailure] = useState<{ step: Step; code: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [, setTick] = useState(0);
  const depsRef = useRef(deps);
  depsRef.current = deps;
  const dir = dossierDir(root, dossier.key);
  const running = RUNNING.get(dir) ?? null;

  useEffect(() => {
    let wasRunning = RUNNING.has(dir);
    const hear = () => {
      setTick((n) => n + 1);
      // A step that ended while this panel was showing it, here or in an earlier panel: read the disk again.
      if (wasRunning && !RUNNING.has(dir)) setAttempt((n) => n + 1);
      wasRunning = RUNNING.has(dir);
    };
    runningListeners.add(hear);
    return () => {
      runningListeners.delete(hear);
    };
  }, [dir]);

  useEffect(() => {
    let live = true;
    const { io } = depsRef.current;
    setState({ kind: 'loading' });
    Promise.all([listFiles(io, dir), listFiles(io, joinPath(root, COMPANY_DIR)), listFiles(io, root)]).then(
      async ([files, company, rootFiles]) => {
        const [analysis, settings] = await Promise.all([readJson(io, dir, ANALYSIS_FILE, files), readJson(io, root, SETTINGS_FILE, rootFiles)]);
        if (!live) return;
        const normalized = analysis.kind === 'ok' ? normalizeAnalysis(analysis.value) : null;
        const vault = settings.kind === 'ok' ? (settings.value as { companyVault?: unknown } | null)?.companyVault : undefined;
        setState({
          kind: 'ready',
          files,
          company,
          analysis: normalized,
          analysisUnreadable: analysis.kind !== 'absent' && !normalized,
          companyVault: typeof vault === 'string' ? vault : null,
        });
      },
    ).catch((err) => {
      console.error('[mnemo-tenders] analysis unreadable:', err);
      if (live) setState({ kind: 'error', code: codeOf(err) });
    });
    return () => {
      live = false;
    };
  }, [dir, root, attempt]);

  const ready = () => {
    if (state.kind !== 'ready') throw new Error('NOT_READY');
    return state;
  };

  const save = async (analysis: Analysis) => {
    await writeText(depsRef.current.io, dir, ANALYSIS_FILE, `${JSON.stringify(analysis, null, 2)}\n`);
    setState((s) => (s.kind === 'ready' ? { ...s, analysis, analysisUnreadable: false } : s));
  };

  type Count = (cost: InferFailure['cost']) => void;

  /**
   * Runs one step. Every model call that ended is counted, answered, failed
   * or timed out (a call may be billed either way), and the count is saved
   * even when the step failed, even when no analysis existed yet.
   */
  const step = async (name: Step, work: (count: Count) => Promise<Analysis>) => {
    if (RUNNING.has(dir) || state.kind !== 'ready') return;
    if (state.analysisUnreadable) {
      setFailure({ step: name, code: 'ANALYSIS_UNREADABLE' });
      return;
    }
    RUNNING.set(dir, name);
    announce();
    setFailure(null);
    const before = state.analysis;
    let calls = before?.calls ?? NO_CALLS;
    const count: Count = (cost) => {
      calls = addCall(calls, cost);
    };
    try {
      const next = await work(count);
      await save({ ...next, calls, updatedAt: new Date().toISOString() });
    } catch (err) {
      console.error(`[mnemo-tenders] ${name} failed:`, err);
      setFailure({ step: name, code: codeOf(err) });
      if (calls !== (before?.calls ?? NO_CALLS)) {
        await save({ ...(before ?? costOnly(calls)), calls, updatedAt: new Date().toISOString() }).catch((e) => console.error('[mnemo-tenders] cost not saved:', e));
      }
    } finally {
      RUNNING.delete(dir);
      announce();
    }
  };

  /** One model call, counted once whatever happens to it. */
  const infer = async (count: Count, prompt: string, maxTokens: number, vaultId?: string) => {
    let r: Awaited<ReturnType<ModelHost['infer']>>;
    try {
      r = await depsRef.current.model.infer({ prompt, maxTokens, ...(vaultId ? { vaultId } : {}) });
    } catch (err) {
      // A deadline of the bridge is a plain Error: the call may still have run and been billed, its cost unknown.
      count(err instanceof InferFailure ? err.cost : null);
      throw err;
    }
    count(r.cost);
    return r;
  };

  const withPieces = (s: Extract<AnalysisState, { kind: 'ready' }>): Analysis => {
    if (!s.analysis || s.analysis.pieces.length === 0) throw new Error('NO_PIECES');
    return s.analysis;
  };

  const listPieces = useCallback(
    (rulesFile: string) =>
      step('pieces', async (count) => {
        const s = ready();
        const file = s.files.find((f) => f.name === rulesFile);
        if (!file) throw new Error('NO_RULES_FILE');
        const text = await depsRef.current.model.extractText(file.path);
        const r = await infer(count, piecesPrompt(dossier.tender, text, depsRef.current.lang), 1800);
        const { pieces, cut } = parsePieces(r.text);
        return { version: 1, rulesFile, pieces, cut, rulesChars: text.length, calls: NO_CALLS, updatedAt: '' };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, dossier],
  );

  const matchCompany = useCallback(
    () =>
      step('company', async (count) => {
        const s = ready();
        const a = withPieces(s);
        const names = s.company.map((f) => f.name);
        if (names.length === 0) return { ...a, matches: a.pieces.map((p) => ({ pieceId: p.id, file: null })) };
        const r = await infer(count, matchPrompt(a.pieces, names), 1200);
        return { ...a, matches: parseMatches(r.text, a.pieces, names) };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state],
  );

  const setCompanyVault = useCallback(async (vaultId: string) => {
    await writeText(depsRef.current.io, root, SETTINGS_FILE, `${JSON.stringify({ companyVault: vaultId }, null, 2)}\n`);
    setState((s) => (s.kind === 'ready' ? { ...s, companyVault: vaultId } : s));
  }, [root]);

  const searchMemory = useCallback(
    () =>
      step('memory', async (count) => {
        const s = ready();
        const a = withPieces(s);
        if (!s.companyVault) throw new Error('NO_VAULT');
        const asked = placed(a, dossier.tender).filter((p) => p.column !== 'found').map((p) => p.piece);
        if (asked.length === 0) return { ...a, memory: { vaultId: s.companyVault, hits: [], sources: [] } };
        const r = await infer(count, memoryPrompt(asked, depsRef.current.lang), 1200, s.companyVault);
        return { ...a, memory: { vaultId: s.companyVault, hits: parseMemory(r.text, asked), sources: r.sources } };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, dossier],
  );

  const writeDrafts = useCallback(
    () =>
      step('drafts', async (count) => {
        const s = ready();
        const a = withPieces(s);
        if (!s.companyVault) throw new Error('NO_VAULT');
        const { io, model, lang, words } = depsRef.current;
        const rules = s.files.find((f) => f.name === a.rulesFile);
        const excerpt = rules ? await model.extractText(rules.path) : '';
        const draftsDir = joinPath(dir, DRAFTS_DIR);
        const now = new Date();
        const p2 = (n: number) => String(n).padStart(2, '0');
        // The person's day, not UTC: a draft written at 00:30 in Paris is dated that day.
        const day = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
        const written: string[] = [];
        for (const kind of DRAFT_KINDS) {
          const r = await infer(count, draftPrompt(kind, dossier.tender, placed(a, dossier.tender), excerpt, lang), 2400, s.companyVault);
          // Listed again right before writing: the call took minutes, a file of that name may have appeared.
          const taken = (await listFiles(io, draftsDir)).map((f) => f.name);
          const name = draftName(kind, day, [...taken, ...written]);
          await writeText(io, draftsDir, name, draftFile({ kind, text: r.text, sources: r.sources, tender: dossier.tender, writtenAt: new Date().toISOString(), ...words }));
          written.push(name);
        }
        return { ...a, drafts: [...(a.drafts ?? []), ...written] };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, dossier, dir],
  );

  return {
    state,
    running,
    failure,
    dir,
    rulesCandidate: state.kind === 'ready' ? pickRulesFile(state.files.map((f) => f.name)) : null,
    reload: useCallback(() => setAttempt((n) => n + 1), []),
    listPieces,
    matchCompany,
    setCompanyVault,
    searchMemory,
    writeDrafts,
  };
}

/**
 * The three columns of an analysis; before the company step every piece is
 * missing. A dated piece must still be valid on the tender's deadline (today
 * when the notice gives none).
 */
export function placed(analysis: Analysis, tender?: Pick<Dossier['tender'], 'deadline'>): Placed[] {
  const deadline = tender?.deadline ? parseNoticeDate(tender.deadline) : new Date();
  return placePieces(analysis.pieces, analysis.matches ?? [], analysis.memory?.hits ?? [], Number.isNaN(deadline.getTime()) ? new Date() : deadline);
}
