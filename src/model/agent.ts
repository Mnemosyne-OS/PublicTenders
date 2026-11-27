/**
 * What an agent of the IDE may ask Public Tenders (doc 254 lot 5, doc 149),
 * declared in mnemo-plugin.json › agentActions. Read only: an agent finds
 * notices, reads one, reads what is kept and what the analysis found, then
 * writes its own drafts in the notice's folder (the paths are in the answer).
 * Keeping a notice, changing its state, spending model calls stay clicks of
 * the person.
 *
 * Pure: the screen's data in, the answer out. data/ does the calls.
 */
import type { ContractKind, Tender, TenderFilters } from './boamp';
import { NO_FILTERS } from './boamp';
import type { Dossier } from './dossier';
import type { Placed } from './pieces';

export const AGENT_PAGE_SIZE = 50;

const KIND_FROM_AGENT: Record<string, ContractKind> = { works: 'TRAVAUX', services: 'SERVICES', supplies: 'FOURNITURES' };

export interface SearchArgs {
  country: string;
  zone?: string;
  filters: TenderFilters;
  /** 0-based, as the screen counts. */
  page: number;
}

/**
 * The arguments of `searchTenders`, read without trusting them (the host
 * already checked their types). Anything it cannot serve EXACTLY is refused
 * by name: a country written « DE » or a zone of another country must never
 * come back as France or as the whole country.
 *
 * @throws Error `BAD_COUNTRY: …` or `BAD_ZONE: …`
 */
export function searchArgs(raw: Record<string, unknown>, regionsOf: (iso: string) => readonly string[] = () => []): SearchArgs {
  const rawCountry = typeof raw.country === 'string' ? raw.country.trim().toUpperCase() : '';
  if (raw.country !== undefined && !/^[A-Z]{3}$/.test(rawCountry)) throw new Error(`BAD_COUNTRY: "${String(raw.country)}" is not an ISO 3166 alpha-3 code (FRA, DEU, ESP)`);
  const country = rawCountry || 'FRA';
  let zone: string | undefined;
  if (raw.zone !== undefined) {
    const z = typeof raw.zone === 'string' ? raw.zone.trim().toUpperCase() : '';
    const ok = country === 'FRA' ? /^(\d{2}|2[AB]|97\d|98\d|99)$/.test(z) : regionsOf(country).includes(z);
    if (!ok) throw new Error(`BAD_ZONE: "${String(raw.zone)}" is not ${country === 'FRA' ? 'a French département code (01, 2A, 75, 971)' : `a NUTS 2 region of ${country}`}`);
    zone = z;
  }
  const kind = typeof raw.kind === 'string' ? KIND_FROM_AGENT[raw.kind] : undefined;
  const filters: TenderFilters = {
    ...NO_FILTERS,
    words: typeof raw.words === 'string' ? raw.words.trim().slice(0, 100) : '',
    kinds: kind ? [kind] : [],
    // The screen's two windows: 7 days and under is 7, anything longer is 30.
    closingWithin: typeof raw.closingWithinDays === 'number' ? (raw.closingWithinDays <= 7 ? 7 : 30) : null,
  };
  const page = typeof raw.page === 'number' && Number.isInteger(raw.page) && raw.page >= 1 ? raw.page - 1 : 0;
  if (page > 199) throw new Error('BAD_PAGE: the sources serve the first 200 pages of 50; narrow the search');
  return { country, ...(zone ? { zone } : {}), filters, page };
}

/** One notice as an agent reads it: what to decide on, and where to look. */
export function noticeForAgent(t: Tender) {
  return {
    id: t.id,
    source: t.source ?? 'boamp',
    title: t.title,
    ...(t.buyer ? { buyer: t.buyer } : {}),
    ...(t.deadline ? { deadline: t.deadline } : {}),
    ...(t.published ? { published: t.published } : {}),
    kinds: t.kinds,
    zones: t.source === 'ted' ? t.regions ?? [] : t.departements,
    ...(t.url ? { url: t.url } : {}),
    ...(t.documents?.length ? { documents: t.documents } : {}),
    ...(t.cancelled ? { cancelled: true } : {}),
    ...(t.correction ? { correction: true } : {}),
  };
}

export function keptForAgent(d: Dossier, folder: string) {
  return { key: d.key, status: d.status, title: d.tender.title, ...(d.tender.deadline ? { deadline: d.tender.deadline } : {}), folder, keptAt: d.keptAt };
}

/** The analysis as columns, each piece with its file or what the memory said. */
export function piecesForAgent(placed: readonly Placed[]) {
  return placed.map((p) => ({
    name: p.piece.name,
    group: p.piece.group,
    column: p.column,
    ...(p.file ? { file: p.file } : {}),
    ...(p.reason ? { reason: p.reason } : {}),
    ...(p.memory ? { memory: p.memory } : {}),
    ...(p.piece.detail ? { detail: p.piece.detail } : {}),
  }));
}
