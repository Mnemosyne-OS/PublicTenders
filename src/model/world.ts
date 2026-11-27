/**
 * The three levels of the tenders map (doc 254 §4): the world, a continent, a
 * country. Pure rules only: where a click leads, what a level frames, which
 * countries a source covers. The canvas draws; this file decides.
 */
import type { Bounds } from './geo';
import { boundsOfRings, inAnyRing } from './geo';
import { TED_COUNTRIES } from './ted';

export const CONTINENTS = ['europe', 'africa', 'asia', 'americas', 'oceania', 'antarctica'] as const;
export type Continent = (typeof CONTINENTS)[number];

/** A country of `data/world.json` (built by tools/build-world-map.mjs). */
export interface WorldCountry {
  /** English name in Natural Earth. */
  n: string;
  /** ISO 3166-1 alpha-3, when the build table knows it. */
  iso?: string;
  c: Continent;
  r: number[][];
}

/** The world without Antarctica's empty white: it would take a third of the height. */
export const WORLD_FRAME: Bounds = { west: -170, east: 180, south: -56, north: 78 };

/** Fixed frames: a continent's outlines would frame Russia to Kamchatka, or France to Guyana. */
export const CONTINENT_FRAMES: Record<Continent, Bounds> = {
  europe: { west: -25, east: 42, south: 34, north: 71 },
  africa: { west: -20, east: 55, south: -36, north: 38 },
  asia: { west: 25, east: 150, south: -11, north: 60 },
  americas: { west: -168, east: -34, south: -56, north: 72 },
  oceania: { west: 110, east: 180, south: -48, north: 5 },
  antarctica: WORLD_FRAME,
};

/**
 * The countries a source covers (doc 254 §5): France by the BOAMP (lot 0),
 * the EU, the EEA and Switzerland by TED (lot 1, `model/ted.ts`). A country
 * missing here is drawn grey and counts as absent, never as 0.
 */
export const COVERED_COUNTRIES: ReadonlySet<string> = new Set(['FRA', ...TED_COUNTRIES]);

/**
 * ISO alpha-3 → alpha-2, for the countries the build table codes: the
 * person's language names them through `Intl.DisplayNames` (alpha-2 only).
 * Kosovo's XK is user-assigned; DisplayNames may answer the code itself.
 */
export const ALPHA2: Readonly<Record<string, string>> = {
  ALB: 'AL', AND: 'AD', AUT: 'AT', BLR: 'BY', BEL: 'BE', BIH: 'BA', BGR: 'BG', HRV: 'HR', CYP: 'CY', CZE: 'CZ',
  DNK: 'DK', EST: 'EE', FIN: 'FI', FRA: 'FR', DEU: 'DE', GRC: 'GR', HUN: 'HU', ISL: 'IS', IRL: 'IE', ITA: 'IT',
  XKX: 'XK', LVA: 'LV', LIE: 'LI', LTU: 'LT', LUX: 'LU', MLT: 'MT', MDA: 'MD', MNE: 'ME', NLD: 'NL', MKD: 'MK',
  NOR: 'NO', POL: 'PL', PRT: 'PT', ROU: 'RO', RUS: 'RU', SRB: 'RS', SVK: 'SK', SVN: 'SI', ESP: 'ES', SWE: 'SE',
  CHE: 'CH', UKR: 'UA', GBR: 'GB', TUR: 'TR', GEO: 'GE', ARM: 'AM', AZE: 'AZ', USA: 'US', CAN: 'CA', MEX: 'MX',
  BRA: 'BR', ARG: 'AR', CHN: 'CN', IND: 'IN', JPN: 'JP', AUS: 'AU', ZAF: 'ZA', MAR: 'MA', TUN: 'TN', DZA: 'DZ',
  EGY: 'EG', SEN: 'SN', CIV: 'CI',
};

/** A country's name in `lang`, or its Natural Earth name when it has no code or the runtime cannot name it. */
export function countryName(country: Pick<WorldCountry, 'n' | 'iso'>, lang: string): string {
  const a2 = country.iso ? ALPHA2[country.iso] : undefined;
  if (!a2) return country.n;
  try {
    const name = new Intl.DisplayNames([lang], { type: 'region' }).of(a2);
    return name && name !== a2 ? name : country.n;
  } catch (err) {
    console.warn('[mnemo-tenders] Intl.DisplayNames unavailable:', err);
    return country.n;
  }
}

export type Level =
  | { kind: 'world' }
  | { kind: 'continent'; continent: Continent }
  | { kind: 'country'; iso: string; continent: Continent };

/** The département outlines of a country level, by INSEE code. Only France has them. */
export type Subdivisions = Record<string, number[][]>;

export function countryAt(world: readonly WorldCountry[], lon: number, lat: number): WorldCountry | null {
  return world.find((c) => inAnyRing(c.r, lon, lat)) ?? null;
}

export function subdivisionAt(subs: Subdivisions, lon: number, lat: number): string | null {
  for (const [code, rings] of Object.entries(subs)) if (inAnyRing(rings, lon, lat)) return code;
  return null;
}

/** Where a click on a country leads. A covered country opens; anything else frames its continent. */
export function levelAfterClick(level: Level, country: WorldCountry | null): Level {
  if (!country) return level;
  if (level.kind === 'world') return { kind: 'continent', continent: country.c };
  if (country.iso && COVERED_COUNTRIES.has(country.iso)) return { kind: 'country', iso: country.iso, continent: country.c };
  if (level.kind === 'continent' && country.c !== level.continent) return { kind: 'continent', continent: country.c };
  return level;
}

/** One level up: a country → its continent → the world. */
export function levelUp(level: Level): Level {
  if (level.kind === 'country') return { kind: 'continent', continent: level.continent };
  return { kind: 'world' };
}

/** The frame a level shows. A country frames its subdivisions when it has them. */
export function frameOf(level: Level, world: readonly WorldCountry[], subs?: Subdivisions): Bounds {
  if (level.kind === 'world') return WORLD_FRAME;
  if (level.kind === 'continent') return CONTINENT_FRAMES[level.continent];
  const rings = subs ? Object.values(subs).flat() : world.find((c) => c.iso === level.iso)?.r ?? [];
  return boundsOfRings(rings) ?? CONTINENT_FRAMES[level.continent];
}

/**
 * How strongly a zone is lit, from 0 to 1. Square root of the share of the
 * busiest zone: Paris at 629 would otherwise leave the Creuse black.
 */
export function shade(count: number | undefined, max: number): number {
  if (!count || count <= 0 || max <= 0) return 0;
  return Math.sqrt(Math.min(1, count / max));
}
