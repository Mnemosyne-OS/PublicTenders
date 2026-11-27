import { loadDossiers, saveDossier, dossierDir, joinPath } from './folder';
import { agendaEvent, dossierKey, newDossier, normalizeDossier, sortDossiers } from '../model/dossier';
import type { Tender } from '../model/boamp';
import { memoryHost } from '../testing/memoryHost';

const T = (over: Partial<Tender> = {}): Tender => ({ id: '26-108917', title: 'Propreté des parcs', departements: ['69'], kinds: ['SERVICES'], descriptors: [], deadline: '2026-12-07T11:00:00+00:00', ...over });

describe('the kept notices on disk (doc 254 lot 2)', () => {
  it('names a folder from the source and a safe id, never from a path', () => {
    expect(dossierKey(T())).toBe('boamp-26-108917');
    expect(dossierKey(T({ id: '817747-2026', source: 'ted' }))).toBe('ted-817747-2026');
    expect(dossierKey(T({ id: '../../etc' }))).toBe('boamp-etc');
    expect(dossierKey(T({ id: '///' }))).toBeNull();
    expect(() => dossierDir('/r', '../x')).toThrow('BAD_KEY');
  });

  it('writes one fiche per notice and reads it back', async () => {
    const host = memoryHost();
    const d = newDossier(T(), '2026-11-25T06:00:00Z')!;
    await saveDossier(host.io, '/r', d);
    expect(host.files.has('/r/avis/boamp-26-108917/fiche.json')).toBe(true);
    const loaded = await loadDossiers(host.io, '/r');
    expect(loaded.dossiers).toEqual([d]);
    expect(loaded.unreadable).toEqual([]);
  });

  it('names a fiche it cannot read, and leaves a folder without one alone', async () => {
    const host = memoryHost({ files: { '/r/avis/boamp-1/fiche.json': '{"key":"boamp-1", trunc', '/r/avis/boamp-2/dce.pdf': 'x' } });
    const loaded = await loadDossiers(host.io, '/r');
    expect(loaded.unreadable).toEqual(['avis/boamp-1']);
    expect(loaded.dossiers).toEqual([]);
  });

  it('refuses a fiche whose key is not its folder', async () => {
    const d = newDossier(T(), 'now')!;
    const host = memoryHost({ files: { '/r/avis/boamp-other/fiche.json': JSON.stringify(d) } });
    expect((await loadDossiers(host.io, '/r')).unreadable).toEqual(['avis/boamp-other']);
  });

  it('says a listing failure, never an empty list', async () => {
    const host = memoryHost();
    host.io.readDir = async () => ({ success: false, error: 'EACCES' });
    await expect(loadDossiers(host.io, '/r')).rejects.toThrow('LIST_FAILED');
  });

  it('keeps a Windows path one', () => {
    expect(joinPath('C:\\AO\\', 'avis', 'x')).toBe('C:\\AO\\avis\\x');
  });

  it('reads an unknown state as « to study », not as a crash', () => {
    const d = normalizeDossier({ ...newDossier(T(), 'now'), status: 'bribed' });
    expect(d?.status).toBe('study');
  });
});

describe('the deadline in the Agenda', () => {
  it('rings a day before, at the BOAMP hour', () => {
    const e = agendaEvent(T(), 'Date limite')!;
    expect(e.alarmMinutesBefore).toBe(1440);
    expect(new Date(e.start).getTime()).toBe(new Date('2026-12-07T11:00:00+00:00').getTime());
  });

  it('puts a bare TED day at noon that day, never the day before', () => {
    expect(agendaEvent(T({ deadline: '2027-01-06' }), 'x')!.start).toBe('2027-01-06T12:00:00');
  });

  it('gives nothing without a deadline', () => {
    expect(agendaEvent(T({ deadline: undefined }), 'x')).toBeNull();
  });
});

describe('the order of kept notices', () => {
  it('puts the closest open deadline first and the past ones last', () => {
    const now = new Date('2026-11-25T00:00:00Z').getTime();
    const a = newDossier(T({ id: 'a', deadline: '2026-12-20' }), 'n')!;
    const b = newDossier(T({ id: 'b', deadline: '2026-11-01' }), 'n')!;
    const c = newDossier(T({ id: 'c', deadline: '2026-12-01' }), 'n')!;
    expect(sortDossiers([a, b, c], now).map((d) => d.tender.id)).toEqual(['c', 'a', 'b']);
  });
});
