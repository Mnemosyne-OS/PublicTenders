/**
 * Every key the code asks for exists in the three languages, and the three
 * files carry the same keys. A missing key renders its raw name on screen.
 *
 * The scan sees `t('literal')`. Keys built at runtime are listed below FROM
 * THE DATA that builds them, so a new kind or continent without its words
 * fails here.
 */
import en from './en.json';
import fr from './fr.json';
import es from './es.json';
import { CLOSING_WINDOWS, CONTRACT_KINDS } from '../model/boamp';
import { CONTINENTS } from '../model/world';
import { DOSSIER_STATUSES } from '../model/dossier';
import { CALLS_PER_STEP } from '../data/useAnalysis';
import { TED_PROCEDURES } from '../model/ted';

const SOURCES = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const COUNTED = ['list.total', 'tender.daysLeft', 'map.count'];

function dynamicKeys(): string[] {
  return [
    ...CONTRACT_KINDS.map((k) => `kind.${k}`),
    ...CONTINENTS.map((c) => `continent.${c}`),
    ...DOSSIER_STATUSES.map((s) => `status.${s}`),
    ...['found', 'update', 'missing'].map((c) => `column.${c}`),
    'reason.old', 'reason.undated',
    ...TED_PROCEDURES.map((p) => `procedure.${p}`),
    ...Object.keys(CALLS_PER_STEP).map((s) => `fail.${s}`),
    ...[null, ...CLOSING_WINDOWS].map((w) => `closing.${w ?? 'any'}`),
    'tender.buyer', 'tender.deadline', 'tender.published', 'tender.procedure', 'tender.family', 'tender.departements', 'tender.regions', 'tender.kinds', 'tender.descriptors',
  ];
}

function usedKeys(): string[] {
  const keys = new Set<string>(dynamicKeys());
  for (const src of Object.values(SOURCES)) {
    for (const m of src.matchAll(/\bt\(\s*'([a-zA-Z0-9_.]+)'/g)) keys.add(m[1]);
    for (const m of src.matchAll(/\btc\(\s*'([a-zA-Z0-9_.]+)'/g)) keys.add(`${m[1]}.one`).add(`${m[1]}.many`);
  }
  for (const k of COUNTED) keys.add(`${k}.one`).add(`${k}.many`);
  return [...keys];
}

describe('locales', () => {
  it('the three files carry the same keys', () => {
    expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort());
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
  });
  it('every key the code asks for exists', () => {
    const missing = usedKeys().filter((k) => !(k in en));
    expect(missing).toEqual([]);
  });
  it('no file carries a key nobody asks for', () => {
    const used = new Set(usedKeys());
    expect(Object.keys(en).filter((k) => !used.has(k))).toEqual([]);
  });
  it('no value is empty', () => {
    for (const dict of [en, fr, es] as Record<string, string>[]) expect(Object.entries(dict).filter(([, v]) => !v.trim())).toEqual([]);
  });
});
