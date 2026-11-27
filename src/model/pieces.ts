/**
 * What a tender asks for, and what the company already has (doc 254 lot 3).
 *
 * Three steps, each one click, each one model call at most:
 *  1. the rules of the tender (the « règlement de consultation » the person
 *     put in the notice's folder) → the list of pieces asked;
 *  2. the company's own folder (`entreprise/`) → which file answers which
 *     piece, by file name;
 *  3. the person's memory (a vault the person names) → what it holds for the
 *     pieces still missing, with the sources the host returns.
 *
 * Pure: prompts, parsers and the three columns. The calls are in data/.
 *
 * ⛔ A date is never guessed. A piece that must be recent (a Kbis, the tax
 * and social certificates) is « to update » unless its file name carries a
 * date inside its validity: a file with no date is not called fresh.
 */
import { readModelJson } from './modelJson';
import type { Tender } from './boamp';

export const PIECE_GROUPS = ['candidature', 'offre', 'autre'] as const;
export type PieceGroup = (typeof PIECE_GROUPS)[number];

export interface Piece {
  /** Short stable id, a slug of the name. */
  id: string;
  name: string;
  group: PieceGroup;
  /** What the rules say about it, in a sentence. */
  detail?: string;
  /** Months a dated piece stays valid, when the rules or the usage say so. */
  validityMonths?: number;
}

export interface PieceMatch {
  pieceId: string;
  /** The file name in `entreprise/` the model chose, checked against the real list. */
  file: string | null;
}

export interface MemoryHit {
  pieceId: string;
  /** What the memory says it holds, in a sentence. */
  found: string;
}

/** The text a model call reads is bounded: a 300-page DCE would not fit a small local model. */
export const RULES_CHARS = 40_000;

const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'piece';

const LANG_NAMES: Record<string, string> = { fr: 'French', en: 'English', es: 'Spanish' };

/** Which file of the notice's folder holds the rules: a name that says so, else the largest readable document. */
export function pickRulesFile(names: readonly string[]): string | null {
  const docs = names.filter((n) => /\.(pdf|docx|txt|md|odt)$/i.test(n) && n !== 'fiche.json');
  return docs.find((n) => /(^|[^a-z])(rc|r[eè]glement)([^a-z]|$)/i.test(n)) ?? docs.find((n) => /consultation/i.test(n)) ?? docs[0] ?? null;
}

export function piecesPrompt(tender: Tender, rules: string, lang: string): string {
  return [
    'You read the rules of a public tender and list every document a bidder must hand in.',
    `Tender: ${tender.title}${tender.buyer ? ` — buyer: ${tender.buyer}` : ''}.`,
    'Answer ONLY a JSON object: {"pieces":[{"name":"…","group":"candidature|offre|autre","detail":"…","validityMonths":6}]}.',
    '- "candidature" = who the bidder is (forms like DC1/DC2 or DUME, certificates, references, turnover, insurance).',
    '- "offre" = what the bidder proposes (technical memo, price schedule, signed contract documents).',
    '- "validityMonths" only when the rules or the usual law give one (tax and social certificates 6, Kbis 3). Otherwise leave it out.',
    '- One entry per document. No document the rules do not ask for.',
    `- Write "name" and "detail" in ${LANG_NAMES[lang] ?? 'English'}.`,
    '',
    'RULES:',
    rules.slice(0, RULES_CHARS),
  ].join('\n');
}

/** The model's list, checked entry by entry. Throws NOT_JSON or NO_PIECES. `cut` = the answer stopped early. */
export function parsePieces(answer: string): { pieces: Piece[]; cut: boolean } {
  const { value, cut } = readModelJson(answer);
  const raw = Array.isArray(value.pieces) ? value.pieces : [];
  const seen = new Set<string>();
  const pieces: Piece[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const name = typeof o.name === 'string' ? o.name.trim().slice(0, 160) : '';
    if (!name) continue;
    let id = slug(name);
    while (seen.has(id)) id = `${id}-2`;
    seen.add(id);
    const p: Piece = { id, name, group: (PIECE_GROUPS as readonly string[]).includes(o.group as string) ? (o.group as PieceGroup) : 'autre' };
    if (typeof o.detail === 'string' && o.detail.trim()) p.detail = o.detail.trim().slice(0, 400);
    if (typeof o.validityMonths === 'number' && Number.isInteger(o.validityMonths) && o.validityMonths >= 1 && o.validityMonths <= 36) p.validityMonths = o.validityMonths;
    pieces.push(p);
  }
  if (pieces.length === 0) throw new Error('NO_PIECES');
  return { pieces, cut };
}

export function matchPrompt(pieces: readonly Piece[], files: readonly string[]): string {
  return [
    "You match the documents a tender asks for with the files of a company's folder, by their names only.",
    'Answer ONLY a JSON object: {"matches":[{"pieceId":"…","file":"exact file name or null"}]}.',
    '- "file" must be copied EXACTLY from the list, or null when no file is that document.',
    '- One file may answer one piece only. When unsure, null.',
    '',
    'PIECES:',
    ...pieces.map((p) => `${p.id}: ${p.name}`),
    '',
    'FILES:',
    ...files.map((f) => `- ${f}`),
  ].join('\n');
}

/** The model's matches, kept only when the file really exists and the piece is one of ours. */
export function parseMatches(answer: string, pieces: readonly Piece[], files: readonly string[]): PieceMatch[] {
  const { value } = readModelJson(answer);
  const ids = new Set(pieces.map((p) => p.id));
  const real = new Set(files);
  const used = new Set<string>();
  const out = new Map<string, PieceMatch>();
  for (const r of Array.isArray(value.matches) ? value.matches : []) {
    const o = (r ?? {}) as Record<string, unknown>;
    if (typeof o.pieceId !== 'string' || !ids.has(o.pieceId) || out.has(o.pieceId)) continue;
    const file = typeof o.file === 'string' && real.has(o.file) && !used.has(o.file) ? o.file : null;
    if (file) used.add(file);
    out.set(o.pieceId, { pieceId: o.pieceId, file });
  }
  return pieces.map((p) => out.get(p.id) ?? { pieceId: p.id, file: null });
}

/** A date written in a file name: 2026-05-14, 20260514, 14-05-2026, 05-2026. Null when there is none. */
export function dateInName(name: string): Date | null {
  let m = /(20\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])/.exec(name);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  m = /(0[1-9]|[12]\d|3[01])[-_.](0[1-9]|1[0-2])[-_.](20\d{2})/.exec(name);
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  m = /(0[1-9]|1[0-2])[-_.](20\d{2})/.exec(name);
  if (m) return new Date(Number(m[2]), Number(m[1]) - 1, 1);
  return null;
}

export type Column = 'found' | 'update' | 'missing';

export interface Placed {
  piece: Piece;
  column: Column;
  file?: string;
  /** Why a found file must be renewed: too old, or no date in its name. */
  reason?: 'old' | 'undated';
  memory?: string;
}

/** The three columns of the screen. `deadline` is when the pieces must still be valid (the tender's), today when unknown. */
export function placePieces(pieces: readonly Piece[], matches: readonly PieceMatch[], memory: readonly MemoryHit[], deadline: Date): Placed[] {
  const fileOf = new Map(matches.map((m) => [m.pieceId, m.file]));
  const memOf = new Map(memory.map((m) => [m.pieceId, m.found]));
  return pieces.map((piece): Placed => {
    const file = fileOf.get(piece.id) ?? null;
    const mem = memOf.get(piece.id);
    if (!file) return { piece, column: 'missing', ...(mem ? { memory: mem } : {}) };
    if (!piece.validityMonths) return { piece, column: 'found', file };
    const dated = dateInName(file);
    if (!dated) return { piece, column: 'update', file, reason: 'undated', ...(mem ? { memory: mem } : {}) };
    const limit = new Date(dated.getFullYear(), dated.getMonth() + piece.validityMonths, dated.getDate());
    return limit.getTime() >= deadline.getTime() ? { piece, column: 'found', file } : { piece, column: 'update', file, reason: 'old', ...(mem ? { memory: mem } : {}) };
  });
}

export function memoryPrompt(pieces: readonly Piece[], lang: string): string {
  return [
    "For each document below, say in one sentence what the memory provided holds that could serve as that document for a tender (a reference, a certificate, a figure, a past memo). Use ONLY the memory provided; when it holds nothing, leave the document out.",
    'Answer ONLY a JSON object: {"hits":[{"pieceId":"…","found":"…"}]}.',
    `Write "found" in ${LANG_NAMES[lang] ?? 'English'}.`,
    '',
    ...pieces.map((p) => `${p.id}: ${p.name}`),
  ].join('\n');
}

export function parseMemory(answer: string, pieces: readonly Piece[]): MemoryHit[] {
  const { value } = readModelJson(answer);
  const ids = new Set(pieces.map((p) => p.id));
  const out: MemoryHit[] = [];
  for (const r of Array.isArray(value.hits) ? value.hits : []) {
    const o = (r ?? {}) as Record<string, unknown>;
    if (typeof o.pieceId === 'string' && ids.has(o.pieceId) && typeof o.found === 'string' && o.found.trim() && !out.some((h) => h.pieceId === o.pieceId)) {
      out.push({ pieceId: o.pieceId, found: o.found.trim().slice(0, 400) });
    }
  }
  return out;
}
