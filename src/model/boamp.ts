/**
 * The French source of the tenders map (doc 254 §2): the BOAMP open data on
 * Opendatasoft, Explore API v2.1. GET, no key, CORS open: the iframe calls it
 * directly, the way ProspectionCRM calls the company registry (doc 198 §11).
 *
 * What was measured on 2026-11-25 and is held here:
 * - "open" = `nature='APPEL_OFFRE' and datelimitereponse>=now()` (6 386 that
 *   morning). Without it the dataset is 1.73 M notices of every kind and year.
 * - `code_departement` is a LIST, so a notice counts in every département it
 *   names. The country total comes from its own call, never from a sum.
 * - The API writes départements without the leading zero ("1", not "01") and
 *   Corsica as "20A"/"20B". The map speaks INSEE ("01", "2A"). Both
 *   directions are converted here and only here.
 * - `offset + limit ≤ 10 000`.
 * - Text goes between DOUBLE quotes: between single quotes `search()` answers
 *   0 with no error.
 * - `donnees` (~18 KB) and `gestion` are JSON in text: lists never select
 *   them, only the opened notice does.
 * - A correction (`etat='RECTIFICATIF'`, 309 open) repeats a consultation,
 *   and 145 consultations are open ONLY through their correction (it pushed
 *   the deadline back). Dropping corrections would lose them, so they stay,
 *   marked, and a page keeps one notice per consultation (`contractfolderid`).
 *   A cancellation (`etat='ANNULATION'`) is never listed.
 *
 * `fetch` is injected so the tests run without a network.
 */

export const BOAMP_RECORDS = 'https://boamp-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/boamp/records';

/** Rule 9: every call has its own deadline. */
export const BOAMP_TIMEOUT_MS = 15_000;
export const PAGE_SIZE = 50;
/** The API refuses `offset + limit` above this. */
export const MAX_WINDOW = 10_000;

export const CONTRACT_KINDS = ['TRAVAUX', 'SERVICES', 'FOURNITURES'] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number];

/** Days left before the deadline, as tiles (null = any). */
export const CLOSING_WINDOWS = [7, 30] as const;
export type ClosingWindow = (typeof CLOSING_WINDOWS)[number] | null;

export interface TenderFilters {
  /** Words searched in the notice's subject. */
  words: string;
  /** Empty = every kind. */
  kinds: ContractKind[];
  closingWithin: ClosingWindow;
}

export const NO_FILTERS: TenderFilters = { words: '', kinds: [], closingWithin: null };

/** One open notice, as a list shows it. A field the source left empty is absent. */
export interface Tender {
  id: string;
  /** Where the notice comes from. Absent = the BOAMP (lot 0). */
  source?: 'ted';
  title: string;
  buyer?: string;
  /** INSEE codes ("01", "2A", "75"). */
  departements: string[];
  published?: string;
  /** ISO date-time of the reply deadline. */
  deadline?: string;
  kinds: ContractKind[];
  procedure?: string;
  /** JOUE (European), FNS, MAPA, DSP… */
  family?: string;
  familyLabel?: string;
  descriptors: string[];
  url?: string;
  /** A correction of an earlier notice of the same consultation. */
  correction?: true;
  /** A cancellation notice names this one, or its consultation before it (lot 2). */
  cancelled?: true;
  /** The consultation this notice belongs to (several notices share it). */
  folder?: string;
  /** TED only: the buyer's country (ISO 3), its NUTS 2 regions, where the documents are, the PDF of the notice. */
  country?: string;
  regions?: string[];
  documents?: string[];
  pdfUrl?: string;
}

export type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class BoampError extends Error {
  constructor(public readonly code: 'TIMEOUT' | 'NETWORK' | 'HTTP' | 'SHAPE', detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'BoampError';
  }
}

// ── codes ─────────────────────────────────────────────────────────────────

/** BOAMP département code → INSEE ("1" → "01", "20A" → "2A"). Unknown shapes pass through trimmed. */
export function toInsee(code: string): string {
  const c = code.trim().toUpperCase();
  if (c === '20A') return '2A';
  if (c === '20B') return '2B';
  return /^\d$/.test(c) ? `0${c}` : c;
}

/** INSEE département code → the BOAMP form ("01" → "1", "2A" → "20A"). */
export function toBoamp(code: string): string {
  const c = code.trim().toUpperCase();
  if (c === '2A') return '20A';
  if (c === '2B') return '20B';
  return /^0\d$/.test(c) ? c.slice(1) : c;
}

// ── queries ───────────────────────────────────────────────────────────────

/** A value for ODSQL between double quotes: quotes and backslashes go, so a search can never break out. */
function quoted(text: string): string {
  return `"${text.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim()}"`;
}

/** The `where` of every call: open calls for tenders, the person's filters, an optional département. */
export function whereClause(filters: TenderFilters, departement?: string): string {
  const parts = ["nature='APPEL_OFFRE'", 'datelimitereponse>=now()', "etat!='ANNULATION'"];
  if (filters.closingWithin !== null) parts.push(`datelimitereponse<now(days=${filters.closingWithin})`);
  if (filters.kinds.length) parts.push(`(${filters.kinds.map((k) => `type_marche=${quoted(k)}`).join(' or ')})`);
  const words = filters.words.replace(/["\\]/g, ' ').trim();
  if (words) parts.push(`search(objet, ${quoted(words)})`);
  if (departement) parts.push(`code_departement=${quoted(toBoamp(departement))}`);
  return parts.join(' and ');
}

const LIST_FIELDS = 'idweb,contractfolderid,etat,objet,nomacheteur,code_departement,dateparution,datelimitereponse,type_marche,procedure_libelle,famille,famille_libelle,descripteur_libelle,url_avis';

function url(params: Record<string, string>): string {
  return `${BOAMP_RECORDS}?${new URLSearchParams(params).toString()}`;
}

export function countUrl(filters: TenderFilters, departement?: string): string {
  return url({ select: 'idweb', where: whereClause(filters, departement), limit: '0' });
}

export function byDepartementUrl(filters: TenderFilters): string {
  return url({ select: 'code_departement, count(*) as n', where: whereClause(filters), group_by: 'code_departement', limit: '-1' });
}

export function listUrl(filters: TenderFilters, departement: string | undefined, page: number): string {
  return url({
    select: LIST_FIELDS,
    where: whereClause(filters, departement),
    order_by: 'datelimitereponse asc',
    limit: String(PAGE_SIZE),
    offset: String(page * PAGE_SIZE),
  });
}

export function detailUrl(id: string): string {
  return url({ select: 'idweb,donnees', where: `idweb=${quoted(id)}`, limit: '1' });
}

/** The last page the API still serves for `total` rows (0-based). */
export function lastPage(total: number): number {
  const reachable = Math.min(total, MAX_WINDOW);
  return Math.max(0, Math.ceil(reachable / PAGE_SIZE) - 1);
}

// ── calls ─────────────────────────────────────────────────────────────────

async function getJson(fetchImpl: FetchLike, target: string, timeoutMs = BOAMP_TIMEOUT_MS): Promise<Record<string, unknown>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(target, { signal: ctrl.signal });
    if (!res.ok) throw new BoampError('HTTP', String(res.status));
    const body = await res.json();
    if (!body || typeof body !== 'object') throw new BoampError('SHAPE');
    return body as Record<string, unknown>;
  } catch (err) {
    if (err instanceof BoampError) throw err;
    if (ctrl.signal.aborted) throw new BoampError('TIMEOUT');
    throw new BoampError('NETWORK', err instanceof Error ? err.message : String(err));
  } finally {
    clearTimeout(timer);
  }
}

function totalOf(body: Record<string, unknown>): number {
  const n = body.total_count;
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new BoampError('SHAPE', 'total_count');
  return n;
}

function rowsOf(body: Record<string, unknown>): Record<string, unknown>[] {
  if (!Array.isArray(body.results)) throw new BoampError('SHAPE', 'results');
  return body.results.filter((r): r is Record<string, unknown> => !!r && typeof r === 'object');
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter((s): s is string => !!s) : []);

/** One row of a list → a Tender. A row without an id or a subject is dropped (null). */
export function toTender(row: Record<string, unknown>): Tender | null {
  const id = str(row.idweb);
  const title = str(row.objet);
  if (!id || !title) return null;
  const kinds = strs(row.type_marche).filter((k): k is ContractKind => (CONTRACT_KINDS as readonly string[]).includes(k));
  const t: Tender = {
    id,
    title,
    departements: [...new Set(strs(row.code_departement).map(toInsee))],
    kinds,
    descriptors: strs(row.descripteur_libelle),
  };
  const optional: [keyof Tender, unknown][] = [
    ['buyer', row.nomacheteur], ['published', row.dateparution], ['deadline', row.datelimitereponse],
    ['procedure', row.procedure_libelle], ['family', row.famille], ['familyLabel', row.famille_libelle], ['url', row.url_avis],
  ];
  for (const [key, value] of optional) {
    const s = str(value);
    if (s) (t as unknown as Record<string, unknown>)[key] = s;
  }
  const folder = str(row.contractfolderid);
  if (folder) t.folder = folder;
  if (str(row.etat) === 'RECTIFICATIF') t.correction = true;
  return t;
}

/** How many open notices match, for the whole country or one département. */
export async function countOpen(fetchImpl: FetchLike, filters: TenderFilters, departement?: string): Promise<number> {
  return totalOf(await getJson(fetchImpl, countUrl(filters, departement)));
}

/** Open notices per département (INSEE codes). A notice naming several départements counts in each. */
export async function countByDepartement(fetchImpl: FetchLike, filters: TenderFilters): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const row of rowsOf(await getJson(fetchImpl, byDepartementUrl(filters)))) {
    const code = str(row.code_departement);
    const n = row.n;
    if (!code || typeof n !== 'number') continue;
    const insee = toInsee(code);
    out.set(insee, (out.get(insee) ?? 0) + n);
  }
  return out;
}

/**
 * One notice per consultation on a page: the latest published wins (a
 * correction carries the current deadline), at the place of the first one.
 * Notices without a consultation id are all kept.
 */
export function onePerConsultation(tenders: readonly Tender[]): Tender[] {
  const latest = new Map<string, Tender>();
  for (const t of tenders) {
    if (!t.folder) continue;
    const seen = latest.get(t.folder);
    if (!seen || (t.published ?? '') > (seen.published ?? '')) latest.set(t.folder, t);
  }
  const placed = new Set<string>();
  const out: Tender[] = [];
  for (const t of tenders) {
    if (!t.folder) out.push(t);
    else if (!placed.has(t.folder)) {
      placed.add(t.folder);
      out.push(latest.get(t.folder)!);
    }
  }
  return out;
}

export interface TenderPage {
  total: number;
  page: number;
  tenders: Tender[];
}

/** One page of open notices, the closest deadline first. */
export async function listOpen(fetchImpl: FetchLike, filters: TenderFilters, departement: string | undefined, page: number): Promise<TenderPage> {
  const body = await getJson(fetchImpl, listUrl(filters, departement, page));
  return { total: totalOf(body), page, tenders: onePerConsultation(rowsOf(body).map(toTender).filter((t): t is Tender => !!t)) };
}

/**
 * The links an opened notice carries in `donnees`: the buyer's profile, where
 * the tender documents (DCE) are downloaded, usually behind an account. The
 * cartridge shows them; the person downloads (doc 254 §2).
 */
export function linksIn(donnees: string): { dce: string[]; other: string[] } {
  const found = new Set<string>();
  for (const m of donnees.matchAll(/https?:\/\/[^\s"'<>\\]+/g)) found.add(m[0].replace(/&amp;/g, '&').replace(/[.,;)]+$/, ''));
  const dce: string[] = [];
  const other: string[] = [];
  for (const link of found) (/dce|consultation|demat|march[eé]s?-?publics?|achat|acheteur|profil/i.test(link) ? dce : other).push(link);
  return { dce, other };
}

export async function detailLinks(fetchImpl: FetchLike, id: string): Promise<{ dce: string[]; other: string[] }> {
  const rows = rowsOf(await getJson(fetchImpl, detailUrl(id)));
  const donnees = rows[0] ? str(rows[0].donnees) : undefined;
  return donnees ? linksIn(donnees) : { dce: [], other: [] };
}

// ── cancellations (doc 254 §7, done at lot 2) ─────────────────────────────

/**
 * What the recent cancellations name. The cancellation notice itself is never
 * listed (`etat!='ANNULATION'`), but the notice it cancels stays open in the
 * data: 16 cancellations in the three months before 2026-11-25, so one small
 * call per session finds them all.
 */
export interface CancelledRefs {
  /** Notice ids a cancellation names (`annonce_lie`). */
  ids: Set<string>;
  /** Consultation id → the day it was cancelled: a notice of it published that day or before is cancelled; a later relaunch is not. */
  folders: Map<string, string>;
}

export function cancelledUrl(): string {
  return url({ select: 'idweb,annonce_lie,contractfolderid,dateparution', where: 'etat="ANNULATION" and dateparution>=now(months=-6)', limit: '100' });
}

export async function cancelledRefs(fetchImpl: FetchLike): Promise<CancelledRefs> {
  const refs: CancelledRefs = { ids: new Set(), folders: new Map() };
  for (const row of rowsOf(await getJson(fetchImpl, cancelledUrl()))) {
    for (const id of strs(row.annonce_lie)) refs.ids.add(id);
    const folder = str(row.contractfolderid);
    const day = str(row.dateparution);
    if (folder && day && (!refs.folders.has(folder) || day > refs.folders.get(folder)!)) refs.folders.set(folder, day);
  }
  return refs;
}

/** The notices a cancellation names, marked. */
export function markCancelled(tenders: readonly Tender[], refs: CancelledRefs | null): Tender[] {
  if (!refs) return [...tenders];
  return tenders.map((t) => {
    const byId = refs.ids.has(t.id);
    const cancelDay = t.folder ? refs.folders.get(t.folder) : undefined;
    const byFolder = !!cancelDay && !!t.published && t.published.slice(0, 10) <= cancelDay.slice(0, 10);
    return byId || byFolder ? { ...t, cancelled: true as const } : t;
  });
}

/** One notice by its id, as a list shows it (lot 5: an agent asks for one). Null when the BOAMP has none. */
export async function getOne(fetchImpl: FetchLike, id: string): Promise<Tender | null> {
  const body = await getJson(fetchImpl, url({ select: LIST_FIELDS, where: `idweb=${quoted(id)}`, limit: '1' }));
  const row = rowsOf(body)[0];
  return row ? toTender(row) : null;
}
