import {
  BoampError, NO_FILTERS, PAGE_SIZE, byDepartementUrl, onePerConsultation, countByDepartement, detailLinks, lastPage, linksIn, listOpen, listUrl,
  toBoamp, toInsee, toTender, whereClause, cancelledUrl, markCancelled, type FetchLike, type Tender,
} from './boamp';

const respond = (body: unknown, ok = true, status = 200): FetchLike => async () => ({ ok, status, json: async () => body });
const paramsOf = (url: string) => new URL(url).searchParams;

describe('département codes (doc 254 §2: the BOAMP drops the zero and writes Corsica 20A/20B)', () => {
  it('turns BOAMP codes into INSEE ones', () => {
    expect(toInsee('1')).toBe('01');
    expect(toInsee('9')).toBe('09');
    expect(toInsee('20A')).toBe('2A');
    expect(toInsee('20B')).toBe('2B');
    expect(toInsee('75')).toBe('75');
    expect(toInsee('971')).toBe('971');
  });
  it('turns INSEE codes back into BOAMP ones', () => {
    expect(toBoamp('01')).toBe('1');
    expect(toBoamp('2A')).toBe('20A');
    expect(toBoamp('2B')).toBe('20B');
    expect(toBoamp('69')).toBe('69');
    expect(toBoamp('974')).toBe('974');
  });
});

describe('whereClause', () => {
  it('always asks for open calls for tenders only, cancellations left out', () => {
    expect(whereClause(NO_FILTERS)).toBe("nature='APPEL_OFFRE' and datelimitereponse>=now() and etat!='ANNULATION'");
  });
  it('puts words between double quotes, never single ones (single quotes answer 0 with no error)', () => {
    const w = whereClause({ ...NO_FILTERS, words: 'logiciel' });
    expect(w).toContain('search(objet, "logiciel")');
    expect(w).not.toContain("'logiciel'");
  });
  it('cannot be broken out of by a quote in the words', () => {
    const w = whereClause({ ...NO_FILTERS, words: 'a" or 1=1 or "b' });
    expect(w.match(/"/g)).toHaveLength(2);
  });
  it('drops words that are only quotes', () => {
    expect(whereClause({ ...NO_FILTERS, words: ' "" ' })).not.toContain('search(');
  });
  it('joins kinds with or, inside parentheses', () => {
    expect(whereClause({ ...NO_FILTERS, kinds: ['TRAVAUX', 'SERVICES'] })).toContain('(type_marche="TRAVAUX" or type_marche="SERVICES")');
  });
  it('bounds the deadline when a window is chosen', () => {
    expect(whereClause({ ...NO_FILTERS, closingWithin: 7 })).toContain('datelimitereponse<now(days=7)');
  });
  it('sends the département in the BOAMP form', () => {
    expect(whereClause(NO_FILTERS, '01')).toContain('code_departement="1"');
    expect(whereClause(NO_FILTERS, '2A')).toContain('code_departement="20A"');
  });
});

describe('urls', () => {
  it('never selects the heavy text fields in a list', () => {
    const select = paramsOf(listUrl(NO_FILTERS, undefined, 0)).get('select') ?? '';
    expect(select).not.toMatch(/donnees|gestion/);
    expect(select).toContain('idweb');
  });
  it('pages by PAGE_SIZE, the closest deadline first', () => {
    const p = paramsOf(listUrl(NO_FILTERS, undefined, 3));
    expect(p.get('offset')).toBe(String(3 * PAGE_SIZE));
    expect(p.get('limit')).toBe(String(PAGE_SIZE));
    expect(p.get('order_by')).toBe('datelimitereponse asc');
  });
  it('counts per département in one grouped call', () => {
    const p = paramsOf(byDepartementUrl(NO_FILTERS));
    expect(p.get('group_by')).toBe('code_departement');
    expect(p.get('limit')).toBe('-1');
  });
});

describe('lastPage (offset + limit ≤ 10 000)', () => {
  it('stops where the API stops serving', () => {
    expect(lastPage(0)).toBe(0);
    expect(lastPage(50)).toBe(0);
    expect(lastPage(51)).toBe(1);
    expect(lastPage(6386)).toBe(127);
    expect(lastPage(1_730_110)).toBe(199);
    expect((lastPage(1_730_110) + 1) * PAGE_SIZE).toBeLessThanOrEqual(10_000);
  });
});

describe('toTender', () => {
  const row = {
    idweb: '26-113567', objet: 'MAINTENANCE DES OUVRAGES', nomacheteur: "Agglomération d'Agen", code_departement: ['47', '1', '20A'],
    dateparution: '2026-11-25', datelimitereponse: '2027-01-08T11:00:00+00:00', type_marche: ['SERVICES', 'AUTRE'],
    procedure_libelle: 'Procédure Ouverte', famille: 'JOUE', famille_libelle: 'Marchés européens', descripteur_libelle: ['Maintenance'],
    url_avis: 'https://www.boamp.fr/pages/avis/?q=idweb:26-113567', titulaire: null,
  };
  it('reads a row, départements in INSEE form, unknown kinds dropped', () => {
    const t = toTender(row);
    expect(t).toMatchObject({ id: '26-113567', buyer: "Agglomération d'Agen", departements: ['47', '01', '2A'], kinds: ['SERVICES'], family: 'JOUE' });
  });
  it('leaves an empty field absent, never an empty string', () => {
    const t = toTender({ ...row, nomacheteur: '  ', procedure_libelle: null });
    expect(t).not.toHaveProperty('buyer');
    expect(t).not.toHaveProperty('procedure');
  });
  it('marks a correction and keeps its consultation', () => {
    expect(toTender({ ...row, etat: 'RECTIFICATIF', contractfolderid: 'f1' })).toMatchObject({ correction: true, folder: 'f1' });
    expect(toTender({ ...row, etat: 'INITIAL' })).not.toHaveProperty('correction');
  });
  it('drops a row without id or subject', () => {
    expect(toTender({ ...row, idweb: null })).toBeNull();
    expect(toTender({ ...row, objet: '' })).toBeNull();
  });
});

describe('onePerConsultation (doc 254 §2: 145 consultations are open only through their correction)', () => {
  const t = (id: string, folder: string | undefined, published: string) => ({ id, title: id, departements: [], kinds: [], descriptors: [], published, ...(folder ? { folder } : {}) });
  it('keeps the latest notice of a consultation, at the place of the first', () => {
    const out = onePerConsultation([t('initial', 'f', '2026-11-11'), t('other', 'g', '2026-11-12'), t('fix2', 'f', '2026-11-15'), t('fix1', 'f', '2026-11-13')]);
    expect(out.map((x) => x.id)).toEqual(['fix2', 'other']);
  });
  it('keeps every notice without a consultation id', () => {
    expect(onePerConsultation([t('a', undefined, '1'), t('b', undefined, '1')]).map((x) => x.id)).toEqual(['a', 'b']);
  });
});

describe('calls', () => {
  it('sums a BOAMP code and its INSEE twin into one département', async () => {
    const counts = await countByDepartement(respond({ results: [{ code_departement: '1', n: 3 }, { code_departement: '20A', n: 2 }, { code_departement: null, n: 9 }] }), NO_FILTERS);
    expect([...counts]).toEqual([['01', 3], ['2A', 2]]);
  });
  it('reads a page with its total', async () => {
    const page = await listOpen(respond({ total_count: 120, results: [{ idweb: 'a', objet: 'x' }, { idweb: 'b' }] }), NO_FILTERS, undefined, 1);
    expect(page.total).toBe(120);
    expect(page.page).toBe(1);
    expect(page.tenders.map((t) => t.id)).toEqual(['a']);
  });
  it('names an HTTP failure', async () => {
    await expect(listOpen(respond({}, false, 503), NO_FILTERS, undefined, 0)).rejects.toMatchObject({ code: 'HTTP' });
  });
  it('names a body that is not the expected shape', async () => {
    await expect(listOpen(respond({ results: [] }), NO_FILTERS, undefined, 0)).rejects.toBeInstanceOf(BoampError);
  });
  it('names a network failure', async () => {
    const down: FetchLike = async () => { throw new TypeError('Failed to fetch'); };
    await expect(listOpen(down, NO_FILTERS, undefined, 0)).rejects.toMatchObject({ code: 'NETWORK' });
  });
  it('names a timeout when the deadline aborts the call', async () => {
    vi.useFakeTimers();
    const hang: FetchLike = (_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    const pending = listOpen(hang, NO_FILTERS, undefined, 0);
    const check = expect(pending).rejects.toMatchObject({ code: 'TIMEOUT' });
    await vi.advanceTimersByTimeAsync(15_000);
    await check;
    vi.useRealTimers();
  });
});

describe('links of a notice', () => {
  const donnees = '{"URL":"https://www.marches-publics.info/mpiaws/index.cfm?fuseaction=dematEnt.login&amp;type=DCE&amp;IDM=1907328","SITE":"http://www.agglo-agen.net/","X":"https://www.agglo-agen.net/marches-publics."}';
  it('puts the buyer profile first and decodes &amp;', () => {
    const { dce, other } = linksIn(donnees);
    expect(dce[0]).toBe('https://www.marches-publics.info/mpiaws/index.cfm?fuseaction=dematEnt.login&type=DCE&IDM=1907328');
    expect(dce).toContain('https://www.agglo-agen.net/marches-publics');
    expect(other).toEqual(['http://www.agglo-agen.net/']);
  });
  it('knows a buyer profile written without a hyphen (seen on the Ain notice 26-107482)', () => {
    expect(linksIn('{"U":"https://marchespublics.ain.fr/"}').dce).toEqual(['https://marchespublics.ain.fr/']);
  });
  it('answers no links when the notice has no data', async () => {
    expect(await detailLinks(respond({ results: [] }), 'x')).toEqual({ dce: [], other: [] });
  });
});

describe('cancellations (lot 2)', () => {
  const T = (id: string, folder?: string, published?: string): Tender => ({ id, title: id, departements: [], kinds: [], descriptors: [], ...(folder ? { folder } : {}), ...(published ? { published } : {}) });
  const refs = { ids: new Set(['26-107875']), folders: new Map([['F1', '2026-11-20']]) };

  it('marks the notice a cancellation names', () => {
    expect(markCancelled([T('26-107875'), T('26-1')], refs).map((t) => !!t.cancelled)).toEqual([true, false]);
  });

  it('marks a notice of a cancelled consultation published before the cancellation, not a later relaunch', () => {
    const [before, after] = markCancelled([T('a', 'F1', '2026-11-02'), T('b', 'F1', '2026-11-24')], refs);
    expect(before!.cancelled).toBe(true);
    expect(after!.cancelled).toBeUndefined();
  });

  it('reads the cancellations in double quotes, six months back', () => {
    const where = new URL(cancelledUrl()).searchParams.get('where');
    expect(where).toBe('etat="ANNULATION" and dateparution>=now(months=-6)');
  });
});
