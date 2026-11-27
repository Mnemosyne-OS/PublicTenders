/**
 * The agent actions (doc 254 lot 5) against the same scripted sources as the
 * screen: what an IDE agent gets back, and the refusals it must understand.
 */
import { render, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import manifest from '../../mnemo-plugin.json';
import { sdk } from '../data/host';
import { TendersAgentActions } from './TendersAgentActions';
import { useDossiers, type DossierHost } from '../data/useDossiers';
import { memoryHost } from '../testing/memoryHost';
import { newDossier } from '../model/dossier';
import { searchArgs } from '../model/agent';
import type { CancelledRefs, FetchLike } from '../model/boamp';
import type { TedClient } from '../data/useTenders';

type Handlers = Record<string, (args: Record<string, unknown>) => unknown>;

function capture(): { handlers: () => Handlers } {
  let handlers: Handlers = {};
  vi.spyOn(sdk, 'onAgentActions').mockImplementation((h) => {
    handlers = h as Handlers;
    return { ready: Promise.resolve({ actions: Object.keys(h) }), off: () => undefined };
  });
  return { handlers: () => handlers };
}

const ROW = { idweb: '26-2', objet: 'Réfection de voirie', nomacheteur: 'Ville de Lyon', code_departement: ['1'], datelimitereponse: '2099-01-08T11:00:00+00:00', type_marche: ['TRAVAUX'], url_avis: 'https://www.boamp.fr/x' };
const fetchImpl: FetchLike = async (url) => {
  const where = new URL(url).searchParams.get('where') ?? '';
  return { ok: true, status: 200, json: async () => ({ total_count: where.includes('idweb="nope"') ? 0 : 1, results: where.includes('idweb="nope"') ? [] : [ROW] }) };
};
const ted: TedClient = {
  counts: async () => ({ counts: {} }),
  search: async () => ({ total: 1, notices: [{ id: '817747-2026', title: 'Schule', buyer: 'Kreis', natures: ['works'], places: ['DE928'], documents: [], noticeUrl: 'https://ted/x', pdfUrl: 'https://ted/x.pdf', deadline: '2099-01-06' }] }),
};

function Harness({ host, cancelled = null }: { host: DossierHost; cancelled?: CancelledRefs | null }) {
  const dossiers = useDossiers(host);
  return <TendersAgentActions fetchImpl={fetchImpl} ted={ted} dossiers={dossiers} cancelled={cancelled} />;
}

afterEach(() => vi.restoreAllMocks());

describe('agent actions (doc 254 lot 5)', () => {
  it('serves exactly the actions the manifest declares', () => {
    const { handlers } = capture();
    render(<Harness host={memoryHost({ folder: null })} />);
    expect(Object.keys(handlers()).sort()).toEqual(manifest.agentActions.map((a) => a.id).sort());
    expect(manifest.agentActions.every((a) => a.effect === 'read')).toBe(true);
  });

  it('searches France on the BOAMP, a TED country on TED, and refuses a country without source', async () => {
    const { handlers } = capture();
    render(<Harness host={memoryHost({ folder: null })} />);
    const fr = (await handlers().searchTenders!({ words: 'voirie', kind: 'works' })) as { source: string; notices: { zones: string[] }[] };
    expect(fr.source).toBe('boamp');
    expect(fr.notices[0]!.zones).toEqual(['01']);
    const de = (await handlers().searchTenders!({ country: 'deu' })) as { source: string; notices: { id: string }[] };
    expect(de).toMatchObject({ source: 'ted', notices: [{ id: '817747-2026' }] });
    await expect(handlers().searchTenders!({ country: 'USA' })).rejects.toThrow(/^NOT_COVERED/);
  });

  it('reads a BOAMP notice by id, and says NOT_FOUND for one that does not exist', async () => {
    const { handlers } = capture();
    render(<Harness host={memoryHost({ folder: null })} />);
    await waitFor(async () => expect(await handlers().getTender!({ id: '26-2' })).toMatchObject({ id: '26-2', title: 'Réfection de voirie' }));
    await expect(handlers().getTender!({ id: 'nope' })).rejects.toThrow(/^NOT_FOUND/);
  });

  it('says TO_PERSON while no folder is chosen, and gives the kept notices with their paths once it is', async () => {
    const none = capture();
    const { unmount } = render(<Harness host={memoryHost({ folder: null })} />);
    await waitFor(() => expect(() => none.handlers().listKept!({})).rejects.toThrow(/^TO_PERSON/));
    await expect(none.handlers().listKept!({})).rejects.toThrow(/^TO_PERSON/);
    unmount();

    const d = newDossier({ id: '26-2', title: 'Réfection de voirie', departements: ['01'], kinds: [], descriptors: [], deadline: '2099-01-08T11:00:00+00:00' }, '2026-11-25T06:00:00Z')!;
    const analysis = { version: 1, rulesFile: 'RC.pdf', cut: false, pieces: [{ id: 'dc1', name: 'DC1', group: 'candidature' }], matches: [{ pieceId: 'dc1', file: null }], calls: {}, updatedAt: '' };
    const host = memoryHost({ folder: '/AO', files: { '/AO/avis/boamp-26-2/fiche.json': JSON.stringify(d), '/AO/avis/boamp-26-2/analyse.json': JSON.stringify(analysis), '/AO/avis/boamp-26-2/RC.pdf': '%PDF' } });
    const some = capture();
    render(<Harness host={host} />);
    await waitFor(async () => expect(await some.handlers().listKept!({})).toMatchObject({ notices: [{ key: 'boamp-26-2', status: 'study', folder: '/AO/avis/boamp-26-2' }] }));
    const dossier = (await some.handlers().getDossier!({ key: 'boamp-26-2' })) as Record<string, unknown>;
    expect(dossier).toMatchObject({
      files: expect.arrayContaining(['RC.pdf', 'fiche.json']),
      paths: { drafts: '/AO/avis/boamp-26-2/brouillons', company: '/AO/entreprise' },
      analysis: { pieces: [{ name: 'DC1', column: 'missing' }] },
    });
    // brouillons/ as it is on disk, a draft the agent wrote itself included.
    host.files.set('/AO/avis/boamp-26-2/brouillons/mon-brouillon.md', '# x');
    expect(await some.handlers().getDossier!({ key: 'boamp-26-2' })).toMatchObject({ drafts: ['mon-brouillon.md'] });
    await expect(some.handlers().getDossier!({ key: 'boamp-9' })).rejects.toThrow(/^NOT_FOUND/);
  });

  it('reads the agent arguments without trusting them, and refuses what it cannot serve exactly', () => {
    const regions = (iso: string) => (iso === 'ESP' ? ['ES30', 'ES51'] : iso === 'DEU' ? ['DE21'] : []);
    expect(searchArgs({})).toMatchObject({ country: 'FRA', page: 0, filters: { kinds: [], closingWithin: null } });
    expect(searchArgs({ country: 'esp', zone: 'es30', kind: 'bribes', page: 3, closingWithinDays: 12 }, regions)).toMatchObject({ country: 'ESP', zone: 'ES30', page: 2, filters: { kinds: [], closingWithin: 30 } });
    expect(searchArgs({ zone: '2a' })).toMatchObject({ country: 'FRA', zone: '2A' });
    // Never France, never the whole country, for a request it cannot read.
    expect(() => searchArgs({ country: 'DE' })).toThrow(/^BAD_COUNTRY/);
    expect(() => searchArgs({ country: '' })).toThrow(/^BAD_COUNTRY/);
    expect(() => searchArgs({ country: 'DEU', zone: 'ES30' }, regions)).toThrow(/^BAD_ZONE/);
    expect(() => searchArgs({ country: 'FRA', zone: 'DE21' }, regions)).toThrow(/^BAD_ZONE/);
    expect(() => searchArgs({ zone: '../x' })).toThrow(/^BAD_ZONE/);
    expect(() => searchArgs({ page: 201 })).toThrow(/^BAD_PAGE/);
  });

  it('answers NOT_READY, not NOT_FOUND, for a notice asked while the folder is still read', async () => {
    const { handlers } = capture();
    const host = memoryHost({ folder: '/AO' });
    host.readRemembered = () => new Promise(() => undefined);
    render(<Harness host={host} />);
    await expect(handlers().getTender!({ id: '817747-2026', source: 'ted' })).rejects.toThrow(/^NOT_READY/);
  });

  it('marks a cancelled notice for the agent as for the screen', async () => {
    const { handlers } = capture();
    render(<Harness host={memoryHost({ folder: null })} cancelled={{ ids: new Set(['26-2']), folders: new Map() }} />);
    const fr = (await handlers().searchTenders!({})) as { notices: { cancelled?: boolean }[] };
    expect(fr.notices[0]!.cancelled).toBe(true);
  });
});
