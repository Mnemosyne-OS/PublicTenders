/**
 * The European source of the tenders map (doc 254 §2, lot 1): TED, through
 * the host's `tenders.*` door (POST without CORS, so never from this frame).
 * This file holds what the cartridge decides; the query itself is built by
 * the host from these fields, never here.
 *
 * - France stays on the BOAMP (one figure per level, doc 254 §2): TED counts
 *   every other covered country.
 * - Covered by TED here: the 27 EU countries, the three of the EEA (Iceland,
 *   Liechtenstein, Norway) and Switzerland. TED also carries a few notices of
 *   other countries (2 for the United Kingdom, 8 for Ukraine on 2026-11-25):
 *   a share that small would read as « almost nothing open », so they stay
 *   absent, never shown as a count.
 * - Regions are NUTS 2 (Eurostat 2024, `data/nuts2.json`). Each of the 233
 *   codes was checked against TED on 2026-11-25 and answered more than 0.
 *   A notice names several regions: the sum of the regions exceeds the
 *   country, which is shown apart.
 */
import nutsData from '../data/nuts2.json';
import type { ContractKind, Tender, TenderFilters } from './boamp';

/** Countries whose open notices come from TED (ISO 3). France is the BOAMP's. */
export const TED_COUNTRIES: readonly string[] = [
  'AUT', 'BEL', 'BGR', 'HRV', 'CYP', 'CZE', 'DNK', 'EST', 'FIN', 'DEU', 'GRC', 'HUN', 'IRL', 'ITA', 'LVA',
  'LTU', 'LUX', 'MLT', 'NLD', 'POL', 'PRT', 'ROU', 'SVK', 'SVN', 'ESP', 'SWE', 'ISL', 'LIE', 'NOR', 'CHE',
];

/** TED refuses page × limit above 15 000. */
export const TED_WINDOW = 15_000;
export const TED_PAGE_SIZE = 50;

/** NUTS 2 regions of a TED country: code → name in its own language (Latin script). */
export const NUTS2: Readonly<Record<string, Readonly<Record<string, string>>>> = nutsData;

export function regionsOf(iso: string): [string, string][] {
  return Object.entries(NUTS2[iso] ?? {});
}

/** The region's name, or its code when the table does not know it. */
export function regionName(code: string): string {
  for (const regions of Object.values(NUTS2)) if (regions[code]) return regions[code];
  return code;
}

/** What the host's TED door answers for one notice (doc 254 lot 1, `main/tenders/tedSearch.ts`). */
export interface TedNotice {
  id: string;
  title: string;
  buyer: string;
  city?: string;
  country?: string;
  natures: string[];
  procedure?: string;
  deadline?: string;
  published?: string;
  places: string[];
  documents: string[];
  noticeUrl: string;
  pdfUrl: string;
}

/** What the host's door accepts as filters. */
export interface TedFilters {
  kind?: 'works' | 'services' | 'supplies';
  words?: string;
  closingWithinDays?: number;
}

const KIND_TO_TED: Record<ContractKind, 'works' | 'services' | 'supplies'> = { TRAVAUX: 'works', SERVICES: 'services', FOURNITURES: 'supplies' };
const TED_TO_KIND: Record<string, ContractKind> = { works: 'TRAVAUX', services: 'SERVICES', supplies: 'FOURNITURES' };

/**
 * The screen's filters for TED. TED takes ONE kind per query: with two or
 * more kinds chosen, no kind is sent (every kind), the same as none chosen.
 * `widened` is true when the choice cannot be said to TED exactly (two
 * kinds): the screen then says the filter is wider there.
 */
export function toTedFilters(filters: TenderFilters): { filters: TedFilters; widened: boolean } {
  const out: TedFilters = {};
  if (filters.kinds.length === 1) out.kind = KIND_TO_TED[filters.kinds[0]!];
  if (filters.words.trim()) out.words = filters.words.trim();
  if (filters.closingWithin !== null) out.closingWithinDays = filters.closingWithin;
  return { filters: out, widened: filters.kinds.length > 1 && filters.kinds.length < 3 };
}

/** A TED notice as the list and the sheet show any notice. */
export function fromTed(n: TedNotice): Tender {
  const t: Tender = {
    id: n.id,
    source: 'ted',
    title: n.title,
    departements: [],
    regions: n.places.filter((p) => p.length >= 4).map((p) => p.slice(0, 4)).filter((p, i, all) => all.indexOf(p) === i),
    kinds: n.natures.map((k) => TED_TO_KIND[k]).filter((k): k is ContractKind => !!k),
    descriptors: [],
    documents: n.documents,
    url: n.noticeUrl,
    pdfUrl: n.pdfUrl,
    family: 'TED',
  };
  if (n.buyer) t.buyer = n.city ? `${n.buyer} (${n.city})` : n.buyer;
  if (n.deadline) t.deadline = n.deadline;
  if (n.published) t.published = n.published;
  if (n.procedure) t.procedure = n.procedure;
  if (n.country) t.country = n.country;
  return t;
}

/** TED's procedure codes the screen names in the person's language (eForms list `procurement-procedure-type`). Another code is shown as it came. */
export const TED_PROCEDURES = ['open', 'restricted', 'neg-w-call', 'neg-wo-call', 'comp-dial', 'innovation', 'oth-single', 'oth-mult'] as const;

/** The last page TED still serves for `total` rows (0-based). */
export function tedLastPage(total: number): number {
  const reachable = Math.min(total, TED_WINDOW);
  return Math.max(0, Math.ceil(reachable / TED_PAGE_SIZE) - 1);
}
