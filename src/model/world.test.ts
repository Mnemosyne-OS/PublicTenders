import worldData from '../data/world.json';
import departementsData from '../data/departements.json';
import { fitView, project, unproject } from './geo';
import { COVERED_COUNTRIES, countryAt, frameOf, levelAfterClick, levelUp, shade, subdivisionAt, type Level, type Subdivisions, type WorldCountry } from './world';

const WORLD = worldData as WorldCountry[];
const DEPTS = departementsData as Subdivisions;
const named = (n: string) => WORLD.find((c) => c.n === n)!;

describe('the shipped outlines', () => {
  it('carry France with its code, in Europe', () => {
    expect(named('France')).toMatchObject({ iso: 'FRA', c: 'europe' });
  });
  it('place a click on Paris in France, on Lyon in the Rhône, on Madrid in Spain', () => {
    expect(countryAt(WORLD, 2.35, 48.85)?.iso).toBe('FRA');
    expect(subdivisionAt(DEPTS, 4.83, 45.76)).toBe('69');
    expect(countryAt(WORLD, -3.7, 40.42)?.iso).toBe('ESP');
  });
  it('find nothing in the middle of the Atlantic', () => {
    expect(countryAt(WORLD, -30, 30)).toBeNull();
  });
  it('every covered country has outlines', () => {
    for (const iso of COVERED_COUNTRIES) expect(WORLD.some((c) => c.iso === iso)).toBe(true);
  });
});

describe('levels', () => {
  const world: Level = { kind: 'world' };
  const europe: Level = { kind: 'continent', continent: 'europe' };
  it('a click on the world frames the continent, even on a covered country', () => {
    expect(levelAfterClick(world, named('France'))).toEqual(europe);
    expect(levelAfterClick(world, named('Brazil'))).toEqual({ kind: 'continent', continent: 'americas' });
  });
  it('a click on a covered country in its continent opens it', () => {
    expect(levelAfterClick(europe, named('France'))).toEqual({ kind: 'country', iso: 'FRA', continent: 'europe' });
  });
  it('a click on a country without source stays on the continent', () => {
    // TED carries 2 British notices: too few to show, so the United Kingdom stays absent (doc 254 lot 1).
    expect(levelAfterClick(europe, named('United Kingdom'))).toEqual(europe);
  });
  it('a click on a TED country opens it (lot 1)', () => {
    expect(levelAfterClick(europe, named('Germany'))).toEqual({ kind: 'country', iso: 'DEU', continent: 'europe' });
  });
  it('a click on another continent moves there', () => {
    expect(levelAfterClick(europe, named('Morocco'))).toEqual({ kind: 'continent', continent: 'africa' });
  });
  it('up goes country → continent → world', () => {
    expect(levelUp({ kind: 'country', iso: 'FRA', continent: 'europe' })).toEqual(europe);
    expect(levelUp(europe)).toEqual(world);
  });
  it('France frames its départements, mainland and Corsica', () => {
    const f = frameOf({ kind: 'country', iso: 'FRA', continent: 'europe' }, WORLD, DEPTS);
    expect(f.west).toBeGreaterThan(-6);
    expect(f.east).toBeLessThan(10);
    expect(f.south).toBeGreaterThan(41);
  });
});

describe('shade', () => {
  it('is 0 for nothing, 1 for the busiest, and lifts the small ones', () => {
    expect(shade(undefined, 629)).toBe(0);
    expect(shade(0, 629)).toBe(0);
    expect(shade(629, 629)).toBe(1);
    expect(shade(10, 629)).toBeGreaterThan(10 / 629);
  });
});

describe('projection', () => {
  it('unproject undoes project', () => {
    const v = fitView({ west: -5, east: 10, south: 41, north: 51 }, 800, 600);
    const p = project(v, 2.35, 48.85);
    const back = unproject(v, p.x, p.y);
    expect(back.lon).toBeCloseTo(2.35, 6);
    expect(back.lat).toBeCloseTo(48.85, 6);
  });
});
