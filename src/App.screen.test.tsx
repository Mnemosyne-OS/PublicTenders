/**
 * The screen against a scripted BOAMP: the three states, the list scoped to a
 * département, the opened notice and its links, the country without source.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from './App';
import { setLangMode } from './i18n';
import type { FetchLike } from './model/boamp';
import type { TedClient } from './data/useTenders';
import type { TedNotice } from './model/ted';
import { memoryHost } from './testing/memoryHost';
import type { ModelHost } from './data/model';

const TED_NOTICE: TedNotice = {
  id: '817747-2026', title: 'Allemagne – Travaux de câblage – Grundschule', buyer: 'Landkreis Schaumburg', city: 'Stadthagen', country: 'DEU',
  natures: ['works'], deadline: '2099-01-06', published: '2026-11-25', places: ['DE928'],
  documents: ['https://vergabe.niedersachsen.de/notice/X/documents'],
  noticeUrl: 'https://ted.europa.eu/fr/notice/-/detail/817747-2026', pdfUrl: 'https://ted.europa.eu/fr/notice/817747-2026/pdf',
};

/** A scripted TED door: Germany 8033, its regions a few each, Poland unknown (a count TED did not give). */
function scriptedTed(): TedClient & { searches: unknown[]; countCalls: unknown[] } {
  const searches: unknown[] = [];
  const countCalls: unknown[] = [];
  return {
    searches,
    countCalls,
    counts: async (keys, filters) => {
      countCalls.push({ keys, filters });
      return { counts: Object.fromEntries(keys.map((k) => [k, k === 'DEU' ? 8033 : k === 'POL' ? null : k === 'DE92' ? 41 : 3])) };
    },
    search: async (scope, filters, page, lang) => {
      searches.push({ scope, filters, page, lang });
      return { total: 2617, notices: [TED_NOTICE] };
    },
  };
}

type Route = (params: URLSearchParams) => unknown;

function scripted(route: Route): { fetchImpl: FetchLike; calls: URLSearchParams[] } {
  const calls: URLSearchParams[] = [];
  const fetchImpl: FetchLike = async (url) => {
    const params = new URL(url).searchParams;
    calls.push(params);
    const body = route(params);
    if (body instanceof Error) throw body;
    return { ok: true, status: 200, json: async () => body };
  };
  return { fetchImpl, calls };
}

const ROW = (id: string, objet: string, dept = '69') => ({
  idweb: id, objet, nomacheteur: 'Ville de Lyon', code_departement: [dept], datelimitereponse: '2099-01-08T11:00:00+00:00',
  type_marche: ['SERVICES'], famille: 'FNS', url_avis: `https://www.boamp.fr/pages/avis/?q=idweb:${id}`,
});

const boamp: Route = (p) => {
  if (p.get('group_by')) return { results: [{ code_departement: '69', n: 12 }, { code_departement: '971', n: 3 }] };
  if (p.get('limit') === '0') return { total_count: 6386, results: [] };
  if (p.get('select')?.includes('donnees'))
    return { results: [{ idweb: 'x', donnees: '{"U":"https://www.marches-publics.info/x?type=DCE&amp;IDM=1"}' }] };
  const where = p.get('where') ?? '';
  if (where.includes('code_departement="69"')) return { total_count: 12, results: [ROW('26-1', 'Nettoyage des écoles')] };
  return { total_count: 6386, results: [ROW('26-1', 'Nettoyage des écoles'), ROW('26-2', 'Réfection de voirie', '1')] };
};

beforeEach(() => setLangMode('fr'));

describe('the tenders screen', () => {
  it('shows loading, then the country total and the first page', async () => {
    const { fetchImpl } = scripted(boamp);
    render(<App fetchImpl={fetchImpl} ted={scriptedTed()} dossierHost={memoryHost()} />);
    expect(screen.getAllByRole('status').length).toBeGreaterThan(0);
    expect(await screen.findByText('6386 avis ouverts')).toBeInTheDocument();
    expect(screen.getByText('Nettoyage des écoles')).toBeInTheDocument();
    // "1" from the BOAMP is shown as the Ain, never as département "1".
    expect(screen.getByText(/Ville de Lyon · Ain/)).toBeInTheDocument();
    // Free early access, licence later (2026-11-26): the chip is in the top bar from the first screen.
    expect(screen.getByRole('link', { name: "Accès anticipé gratuit · Licence requise prochainement" }).getAttribute('href')).toBe('https://mnemosyne-os.io/fr/licence');
  });

  it('says when the BOAMP does not answer, and retries', async () => {
    let down = true;
    const { fetchImpl } = scripted((p) => (down ? new TypeError('offline') : boamp(p)));
    render(<App fetchImpl={fetchImpl} ted={scriptedTed()} dossierHost={memoryHost()} />);
    const alerts = await screen.findAllByRole('alert');
    expect(alerts[0]).toHaveTextContent('Le BOAMP n\'a pas répondu (NETWORK)');
    down = false;
    fireEvent.click(within(alerts[alerts.length - 1]).getByRole('button'));
    expect(await screen.findByText('Nettoyage des écoles')).toBeInTheDocument();
  });

  it('scopes the list to an overseas département from its chip, in the BOAMP form', async () => {
    const { fetchImpl, calls } = scripted(boamp);
    render(<App fetchImpl={fetchImpl} ted={scriptedTed()} dossierHost={memoryHost()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'France' }));
    const chip = await screen.findByRole('button', { name: /Guadeloupe/ });
    fireEvent.click(chip);
    await waitFor(() => expect(calls.some((c) => c.get('where')?.includes('code_departement="971"'))).toBe(true));
    expect(screen.getByRole('heading', { name: 'Guadeloupe' })).toBeInTheDocument();
  });

  it('opens a notice with its official page and the buyer profile', async () => {
    const { fetchImpl } = scripted(boamp);
    render(<App fetchImpl={fetchImpl} ted={scriptedTed()} dossierHost={memoryHost()} />);
    fireEvent.click(await screen.findByText('Réfection de voirie'));
    const sheet = await screen.findByRole('complementary', { name: 'Réfection de voirie' });
    expect(within(sheet).getByText(/Avis officiel/)).toHaveAttribute('href', 'https://www.boamp.fr/pages/avis/?q=idweb:26-2');
    expect(await within(sheet).findByText('https://www.marches-publics.info/x?type=DCE&IDM=1')).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Fermer' }));
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });

  it('applies a kind of contract to both the counts and the list', async () => {
    const { fetchImpl, calls } = scripted(boamp);
    render(<App fetchImpl={fetchImpl} ted={scriptedTed()} dossierHost={memoryHost()} />);
    await screen.findByText('Nettoyage des écoles');
    const before = calls.length;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Travaux' }));
    });
    await waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(before + 3));
    const after = calls.slice(before);
    expect(after.every((c) => c.get('where')?.includes('type_marche="TRAVAUX"'))).toBe(true);
    expect(screen.getByRole('button', { name: 'Travaux' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('lists the TED countries as chips, opens one, and lists its notices by TED, never by the BOAMP', async () => {
    const { fetchImpl, calls } = scripted(boamp);
    const ted = scriptedTed();
    render(<App fetchImpl={fetchImpl} ted={ted} dossierHost={memoryHost()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Allemagne\s*8033/ }));
    expect(await screen.findByText('Allemagne – Travaux de câblage – Grundschule')).toBeInTheDocument();
    expect(screen.getByText('Allemagne : 8033 avis ouverts')).toBeInTheDocument();
    expect(ted.searches.at(-1)).toMatchObject({ scope: { country: 'DEU' }, page: 1, lang: 'fr' });
    // France is never counted by TED: one figure per level.
    expect((ted.countCalls[0] as { keys: string[] }).keys).not.toContain('FRA');
    const boampLists = calls.filter((c) => c.get('order_by')).length;
    fireEvent.click(screen.getByText('Allemagne – Travaux de câblage – Grundschule'));
    expect(calls.filter((c) => c.get('order_by')).length).toBe(boampLists);
    const sheet = await screen.findByRole('complementary', { name: /Grundschule/ });
    expect(within(sheet).getByText('https://vergabe.niedersachsen.de/notice/X/documents')).toBeInTheDocument();
    expect(within(sheet).getByText(/Avis en PDF/)).toHaveAttribute('href', TED_NOTICE.pdfUrl);
    expect(within(sheet).getByText(/Source : TED/)).toBeInTheDocument();
  });

  it('narrows a TED country to a NUTS 2 region from its chip', async () => {
    const { fetchImpl } = scripted(boamp);
    const ted = scriptedTed();
    render(<App fetchImpl={fetchImpl} ted={ted} dossierHost={memoryHost()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Allemagne\s*8033/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Hannover\s*41/ }));
    await waitFor(() => expect(ted.searches.at(-1)).toMatchObject({ scope: { region: 'DE92' } }));
    expect(screen.getByRole('heading', { name: 'Hannover' })).toBeInTheDocument();
  });

  it('shows a country TED did not count without a number, never 0', async () => {
    const { fetchImpl } = scripted(boamp);
    render(<App fetchImpl={fetchImpl} ted={scriptedTed()} dossierHost={memoryHost()} />);
    await screen.findByRole('button', { name: /Allemagne\s*8033/ });
    expect(screen.queryByRole('button', { name: /Pologne/ })).not.toBeInTheDocument();
  });

  it('says TED takes one kind at a time when two are chosen', async () => {
    const { fetchImpl } = scripted(boamp);
    const ted = scriptedTed();
    render(<App fetchImpl={fetchImpl} ted={ted} dossierHost={memoryHost()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Allemagne\s*8033/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Travaux' }));
    await waitFor(() => expect(ted.searches.at(-1)).toMatchObject({ filters: { kind: 'works' } }));
    fireEvent.click(screen.getByRole('button', { name: 'Services' }));
    expect(await screen.findByText(/TED ne prend qu'un type/)).toBeInTheDocument();
    await waitFor(() => expect(ted.searches.at(-1)).toMatchObject({ filters: {} }));
  });

  it('says TED does not answer when not one count came back, instead of an empty map', async () => {
    const { fetchImpl } = scripted(boamp);
    const ted = scriptedTed();
    ted.counts = async (keys) => ({ counts: Object.fromEntries(keys.map((k) => [k, null])) });
    render(<App fetchImpl={fetchImpl} ted={ted} dossierHost={memoryHost()} />);
    expect(await screen.findByText(/TED n'a pas répondu \(TED_UNAVAILABLE\)/)).toBeInTheDocument();
  });

  it('keeps a notice in the chosen folder, puts its deadline in the Agenda once, and follows its state', async () => {
    const { fetchImpl } = scripted(boamp);
    const host = memoryHost({ folder: null });
    render(<App fetchImpl={fetchImpl} ted={scriptedTed()} dossierHost={host} />);
    fireEvent.click(await screen.findByText('Réfection de voirie'));
    const sheet = await screen.findByRole('complementary', { name: 'Réfection de voirie' });
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Choisir le dossier des avis gardés' }));
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Garder cet avis' }));
    expect(await within(sheet).findByText(/Date limite dans l'Agenda/)).toBeInTheDocument();
    expect(host.files.has('/home/me/AO/avis/boamp-26-2/fiche.json')).toBe(true);
    expect(host.agenda).toHaveLength(1);
    fireEvent.click(within(sheet).getByRole('button', { name: 'On répond' }));
    await waitFor(() => expect(JSON.parse(host.files.get('/home/me/AO/avis/boamp-26-2/fiche.json')!).status).toBe('answering'));
    expect(host.agenda).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /Avis gardés/ }));
    expect(await screen.findByText('1 avis gardé')).toBeInTheDocument();
  });

  it('says when the Agenda did not take the deadline, and keeps the notice anyway', async () => {
    const { fetchImpl } = scripted(boamp);
    const host = memoryHost({ folder: '/AO', agendaAdds: 0 });
    render(<App fetchImpl={fetchImpl} ted={scriptedTed()} dossierHost={host} />);
    fireEvent.click(await screen.findByText('Réfection de voirie'));
    const sheet = await screen.findByRole('complementary', { name: 'Réfection de voirie' });
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Garder cet avis' }));
    expect(await within(sheet).findAllByText(/Date limite pas dans l'Agenda/)).not.toHaveLength(0);
    expect(host.files.has('/AO/avis/boamp-26-2/fiche.json')).toBe(true);
  });

  it('marks a notice a BOAMP cancellation names', async () => {
    const { fetchImpl } = scripted((p) => (p.get('where')?.includes('ANNULATION"') ? { results: [{ idweb: '26-9', annonce_lie: ['26-2'], dateparution: '2026-11-20' }] } : boamp(p)));
    render(<App fetchImpl={fetchImpl} ted={scriptedTed()} dossierHost={memoryHost()} />);
    const hit = (await screen.findByText('Réfection de voirie')).closest('button')!;
    expect(await within(hit).findByText('Annulé')).toBeInTheDocument();
    expect(within(screen.getByText('Nettoyage des écoles').closest('button')!).queryByText('Annulé')).not.toBeInTheDocument();
  });

  it('prepares the answer: the documents asked, the company folder, the memory, the drafts, each click its calls', async () => {
    const { fetchImpl } = scripted(boamp);
    const host = memoryHost({
      folder: '/AO',
      files: { '/AO/avis/boamp-26-2/RC_voirie.pdf': '%PDF', '/AO/entreprise/Kbis_2026-10-01.pdf': '%PDF', '/AO/entreprise/plaquette.pdf': '%PDF' },
    });
    const prompts: { prompt: string; vaultId?: string }[] = [];
    const model: ModelHost = {
      extractText: async (path) => (path.endsWith('RC_voirie.pdf') ? 'Article 5 : pièces de candidature. Kbis de moins de 3 mois, DC1, références.' : ''),
      vaults: async () => [{ id: 'ENTREPRISE', name: 'Entreprise' }],
      infer: async (req) => {
        prompts.push(req);
        const cost = [{ kind: 'credits' as const, usd: 0.0012 }];
        if (req.prompt.includes('RULES:')) return { text: '{"pieces":[{"name":"Extrait Kbis","group":"candidature","validityMonths":3},{"name":"DC1","group":"candidature"},{"name":"Références","group":"candidature"}]}', sources: [], cost };
        if (req.prompt.includes('FILES:')) return { text: '{"matches":[{"pieceId":"extrait-kbis","file":"Kbis_2026-10-01.pdf"},{"pieceId":"dc1","file":null},{"pieceId":"references","file":null}]}', sources: [], cost };
        if (req.prompt.includes('"hits"')) return { text: '{"hits":[{"pieceId":"references","found":"Trois chantiers de voirie en 2025."}]}', sources: ['refs-2025.md'], cost };
        return { text: 'Nous avons refait la voirie de Bron [S1].', sources: ['refs-2025.md'], cost };
      },
    };
    render(<App fetchImpl={fetchImpl} ted={scriptedTed()} dossierHost={host} model={model} />);
    fireEvent.click(await screen.findByText('Réfection de voirie'));
    const sheet = await screen.findByRole('complementary', { name: 'Réfection de voirie' });
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Garder cet avis' }));

    const list = await within(sheet).findByRole('button', { name: /Lister les pièces demandées · 1 appel au modèle/ });
    expect(within(sheet).getByRole('combobox')).toHaveValue('RC_voirie.pdf');
    fireEvent.click(list);
    expect(await within(sheet).findByText('Extrait Kbis')).toBeInTheDocument();
    expect(prompts[0]!.vaultId).toBeUndefined();

    fireEvent.click(within(sheet).getByRole('button', { name: /Chercher dans le dossier entreprise/ }));
    await waitFor(() => expect(within(sheet).getByText('Kbis_2026-10-01.pdf')).toBeInTheDocument());
    expect(within(sheet).getByRole('heading', { name: /Manquantes\s*2/ })).toBeInTheDocument();

    // The memory and the drafts wait for the person to name the company's vault.
    expect(within(sheet).getByRole('button', { name: /Chercher dans la mémoire/ })).toBeDisabled();
    fireEvent.click(within(sheet).getByRole('button', { name: "Choisir le coffre de l'entreprise" }));
    fireEvent.change(await within(sheet).findByRole('combobox', { name: "Choisir le coffre de l'entreprise" }), { target: { value: 'ENTREPRISE' } });
    await waitFor(() => expect(within(sheet).getByRole('button', { name: /Chercher dans la mémoire/ })).toBeEnabled());
    expect(JSON.parse(host.files.get('/AO/reglages.json')!)).toEqual({ companyVault: 'ENTREPRISE' });

    fireEvent.click(within(sheet).getByRole('button', { name: /Chercher dans la mémoire/ }));
    expect(await within(sheet).findByText(/Dans la mémoire : Trois chantiers de voirie en 2025\./)).toBeInTheDocument();
    expect(prompts[2]!.vaultId).toBe('ENTREPRISE');
    // What is not found goes to the memory: the missing pieces, and the Kbis too old on this notice's deadline (2099).
    expect(within(sheet).getByRole('heading', { name: /À mettre à jour\s*1/ })).toBeInTheDocument();
    expect(prompts[2]!.prompt).toContain('references');

    fireEvent.click(within(sheet).getByRole('button', { name: /Écrire les brouillons · 2 appels au modèle/ }));
    expect(await within(sheet).findByText(/Brouillons écrits : lettre-candidature-/)).toBeInTheDocument();
    const drafts = [...host.files.keys()].filter((k) => k.startsWith('/AO/avis/boamp-26-2/brouillons/'));
    expect(drafts).toHaveLength(2);
    expect(host.files.get(drafts[0]!)).toContain('- [S1] refs-2025.md');
    expect(within(sheet).getByText(/5 appels faits/)).toBeInTheDocument();
    const saved = JSON.parse(host.files.get('/AO/avis/boamp-26-2/analyse.json')!);
    expect(saved.calls.calls).toBe(5);
    expect(saved.calls.debited).toBe(5);
  });

  it('counts a model call that failed, and says which step failed', async () => {
    const { fetchImpl } = scripted(boamp);
    const host = memoryHost({ folder: '/AO', files: { '/AO/avis/boamp-26-2/RC.pdf': '%PDF' } });
    const { InferFailure } = await import('./data/model');
    const model: ModelHost = {
      extractText: async () => 'RC',
      vaults: async () => [],
      infer: async () => {
        throw new InferFailure('NO_CREDIT', [{ kind: 'failed' }]);
      },
    };
    render(<App fetchImpl={fetchImpl} ted={scriptedTed()} dossierHost={host} model={model} />);
    fireEvent.click(await screen.findByText('Réfection de voirie'));
    const sheet = await screen.findByRole('complementary', { name: 'Réfection de voirie' });
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Garder cet avis' }));
    fireEvent.click(await within(sheet).findByRole('button', { name: /Lister les pièces demandées/ }));
    expect(await within(sheet).findByText(/Les pièces demandées n'ont pas pu être listées \(NO_CREDIT\)/)).toBeInTheDocument();
    // The failed call may have been billed: it is counted on screen and on disk, though no analysis exists yet.
    expect(await within(sheet).findByText(/1 appel fait/)).toBeInTheDocument();
    expect(JSON.parse(host.files.get('/AO/avis/boamp-26-2/analyse.json')!).calls.calls).toBe(1);
  });

  it('counts a call the bridge gave up on (a plain timeout) and an answer that is not JSON', async () => {
    const { fetchImpl } = scripted(boamp);
    const host = memoryHost({ folder: '/AO', files: { '/AO/avis/boamp-26-2/RC.pdf': '%PDF' } });
    let n = 0;
    const model: ModelHost = {
      extractText: async () => 'RC',
      vaults: async () => [],
      infer: async () => {
        n++;
        if (n === 1) throw new Error('Host did not reply to "model.infer" within 240s');
        return { text: 'Je ne sais pas.', sources: [], cost: [{ kind: 'credits', usd: 0.5 }] };
      },
    };
    render(<App fetchImpl={fetchImpl} ted={scriptedTed()} dossierHost={host} model={model} />);
    fireEvent.click(await screen.findByText('Réfection de voirie'));
    const sheet = await screen.findByRole('complementary', { name: 'Réfection de voirie' });
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Garder cet avis' }));
    fireEvent.click(await within(sheet).findByRole('button', { name: /Lister les pièces demandées/ }));
    expect(await within(sheet).findByText(/1 appel fait/)).toBeInTheDocument();
    await waitFor(() => expect(within(sheet).getByRole('button', { name: /Lister les pièces demandées/ })).toBeEnabled());
    fireEvent.click(within(sheet).getByRole('button', { name: /Lister les pièces demandées/ }));
    expect(await within(sheet).findByText(/2 appels faits/)).toBeInTheDocument();
    const calls = JSON.parse(host.files.get('/AO/avis/boamp-26-2/analyse.json')!).calls;
    expect(calls).toMatchObject({ calls: 2, debited: 1, unknown: 1 });
  });

  it('never offers to keep again a notice whose fiche is unreadable (its state and its Agenda date would be lost)', async () => {
    const { fetchImpl } = scripted(boamp);
    const host = memoryHost({ folder: '/AO', files: { '/AO/avis/boamp-26-2/fiche.json': '{"key":"boamp-26-2","status":"answ' } });
    render(<App fetchImpl={fetchImpl} ted={scriptedTed()} dossierHost={host} />);
    fireEvent.click(await screen.findByText('Réfection de voirie'));
    const sheet = await screen.findByRole('complementary', { name: 'Réfection de voirie' });
    expect(await within(sheet).findByText(/sa fiche \(avis\/boamp-26-2\/fiche\.json\) est illisible/)).toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: 'Garder cet avis' })).not.toBeInTheDocument();
    expect(host.agenda).toHaveLength(0);
  });

  it('does not carry « in the Agenda » from one notice to the next', async () => {
    const { fetchImpl } = scripted(boamp);
    const host = memoryHost({ folder: '/AO' });
    render(<App fetchImpl={fetchImpl} ted={scriptedTed()} dossierHost={host} />);
    fireEvent.click(await screen.findByText('Réfection de voirie'));
    const sheet = await screen.findByRole('complementary', { name: 'Réfection de voirie' });
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Garder cet avis' }));
    await within(sheet).findByText(/Date limite dans l'Agenda/);
    fireEvent.click(screen.getByText('Nettoyage des écoles'));
    const other = await screen.findByRole('complementary', { name: 'Nettoyage des écoles' });
    expect(within(other).queryByText(/Agenda/)).not.toBeInTheDocument();
  });

  it('keeps the newest list when an older answer arrives last', async () => {
    const { fetchImpl } = scripted(boamp);
    const ted = scriptedTed();
    const slow: { release?: () => void } = {};
    const search = ted.search;
    ted.search = async (scope, filters, page, lang) => {
      if ('country' in scope) await new Promise<void>((r) => (slow.release = r));
      const out = await search(scope, filters, page, lang);
      return 'region' in scope ? { total: 1, notices: [{ ...out.notices[0]!, id: '1-2026', title: 'Region notice' }] } : out;
    };
    render(<App fetchImpl={fetchImpl} ted={ted} dossierHost={memoryHost()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Allemagne\s*8033/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Hannover\s*41/ }));
    expect(await screen.findByText('Region notice')).toBeInTheDocument();
    await act(async () => slow.release?.());
    expect(screen.getByText('Region notice')).toBeInTheDocument();
    expect(screen.queryByText('Allemagne – Travaux de câblage – Grundschule')).not.toBeInTheDocument();
  });
});
