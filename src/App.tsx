/**
 * Appels d'offres (doc 254): open public tenders on a map, the world → a
 * continent → a country → a zone (a French département, a NUTS 2 region),
 * and the list of what is open there.
 *
 * Sources: France through the BOAMP (lot 0), the other countries of the EU,
 * the EEA and Switzerland through TED (lot 1, by the host). One figure per
 * level: France is never counted by TED. Every other country is drawn grey:
 * no source, never 0. The list shows the country chosen on the map, France
 * before any choice.
 */
import { useMemo, useState } from 'react';
import worldData from './data/world.json';
import departementsData from './data/departements.json';
import { useDepartementName } from './ui/names';
import { browserFetch, hostTed, useCancelled, useCounts, usePage, useTedCounts, useTedPage, type TedClient } from './data/useTenders';
import { realDossierHost, useDossiers, type DossierHost } from './data/useDossiers';
import { DossierPanel } from './ui/DossierPanel';
import { KeptList } from './ui/KeptList';
import { AnalysisPanel } from './ui/AnalysisPanel';
import { TendersAgentActions } from './ui/TendersAgentActions';
import { hostModel, type ModelHost } from './data/model';
import { markCancelled, NO_FILTERS, type FetchLike, type Tender, type TenderFilters } from './model/boamp';
import { regionName, regionsOf, TED_COUNTRIES, toTedFilters } from './model/ted';
import { COVERED_COUNTRIES, countryName, levelAfterClick, levelUp, type Level, type Subdivisions, type WorldCountry } from './model/world';
import { Filters } from './ui/Filters';
import { MapView } from './ui/MapView';
import { TenderList } from './ui/TenderList';
import { TenderSheet } from './ui/TenderSheet';
import { LicenceSoon } from './ui/LicenceSoon';
import { useI18n } from './i18n';

const WORLD = worldData as WorldCountry[];
const DEPARTEMENTS = departementsData as Subdivisions;
const FRANCE = WORLD.find((c) => c.iso === 'FRA');

interface Props {
  fetchImpl?: FetchLike;
  ted?: TedClient;
  /** The folder of kept notices (lot 2). */
  dossierHost?: DossierHost;
  /** The model and the memory (lots 3 and 4). */
  model?: ModelHost;
}

export default function App({ fetchImpl = browserFetch, ted = hostTed, dossierHost = realDossierHost, model = hostModel }: Props) {
  const { t, tc, lang } = useI18n();
  const departementName = useDepartementName();
  const [level, setLevel] = useState<Level>({ kind: 'world' });
  const [filters, setFilters] = useState<TenderFilters>(NO_FILTERS);
  /** A French département (INSEE) or a NUTS 2 region, inside the listed country. */
  const [zone, setZone] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<Tender | null>(null);
  const [notCovered, setNotCovered] = useState<string | null>(null);
  /** The right panel: what is open on the map, or the notices kept (lot 2). */
  const [view, setView] = useState<'results' | 'kept'>('results');
  const dossiers = useDossiers(dossierHost);
  const cancelled = useCancelled(fetchImpl);

  const listCountry = level.kind === 'country' ? level.iso : 'FRA';
  const onTed = listCountry !== 'FRA';
  const tedFilters = useMemo(() => toTedFilters(filters), [filters]);
  const regionKeys = useMemo(() => (onTed ? regionsOf(listCountry).map(([code]) => code) : null), [onTed, listCountry]);

  const { counts, retry: retryCounts } = useCounts(fetchImpl, filters);
  const { counts: tedCountries, retry: retryTedCountries } = useTedCounts(ted, TED_COUNTRIES, tedFilters.filters);
  const { counts: tedRegions, retry: retryTedRegions } = useTedCounts(ted, regionKeys, tedFilters.filters);
  const boampList = usePage(fetchImpl, filters, onTed ? null : zone, page, !onTed);
  const tedList = useTedPage(ted, onTed ? listCountry : null, onTed ? zone : null, tedFilters.filters, page, lang);
  const { list: rawList, retry: retryList } = onTed ? tedList : boampList;
  const list = useMemo(
    () => (rawList.state === 'data' && !onTed ? { ...rawList, data: { ...rawList.data, tenders: markCancelled(rawList.data.tenders, cancelled) } } : rawList),
    [rawList, onTed, cancelled],
  );
  const keptCount = dossiers.state.kind === 'ready' ? dossiers.state.dossiers.length : null;

  const countryCounts = useMemo(() => {
    const m = new Map<string, number>(tedCountries.state === 'data' ? tedCountries.data : []);
    if (counts.state === 'data') m.set('FRA', counts.data.total);
    return m;
  }, [counts, tedCountries]);
  const subCounts = useMemo(() => (counts.state === 'data' ? counts.data.byDepartement : new Map<string, number>()), [counts]);
  /** France: notices placed where the map cannot draw (overseas, "99" abroad). A TED country: its NUTS 2 regions. */
  const zoneChips = useMemo((): [string, number][] => {
    if (level.kind !== 'country') return [];
    if (!onTed) return [...subCounts].filter(([code]) => !(code in DEPARTEMENTS)).sort((a, b) => b[1] - a[1]);
    return tedRegions.state === 'data' ? [...tedRegions.data].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]) : [];
  }, [level.kind, onTed, subCounts, tedRegions]);

  /** Above a country: the covered countries as chips, the busiest first. The canvas cannot be reached by keyboard; these can. */
  const countryChips = useMemo((): [WorldCountry, number][] => {
    if (level.kind === 'country' || (level.kind === 'continent' && level.continent !== 'europe')) return [];
    return [...countryCounts]
      .map(([iso, n]): [WorldCountry | undefined, number] => [WORLD.find((c) => c.iso === iso), n])
      .filter((e): e is [WorldCountry, number] => !!e[0])
      .sort((a, b) => b[1] - a[1]);
  }, [level, countryCounts]);

  const zoneName = (code: string) => (onTed ? regionName(code) : departementName(code));
  const chooseZone = (code: string | null) => {
    setZone(code);
    setPage(0);
    setOpen(null);
  };
  const changeFilters = (next: TenderFilters) => {
    setFilters(next);
    setPage(0);
    setOpen(null);
  };
  const changeLevel = (next: Level) => {
    const nextCountry = next.kind === 'country' ? next.iso : 'FRA';
    if (nextCountry !== listCountry) chooseZone(null);
    setLevel(next);
  };
  const clickCountry = (country: WorldCountry) => {
    const covered = !!country.iso && COVERED_COUNTRIES.has(country.iso);
    setNotCovered(level.kind !== 'world' && !covered ? countryName(country, lang) : null);
    changeLevel(levelAfterClick(level, country));
  };
  const goUp = () => {
    setNotCovered(null);
    changeLevel(levelUp(level));
  };

  const listed = WORLD.find((c) => c.iso === listCountry);
  const listedName = listed ? countryName(listed, lang) : listCountry;
  const crumbs: string[] = [t('crumb.world')];
  if (level.kind !== 'world') crumbs.push(t(`continent.${level.continent}`));
  if (level.kind === 'country') crumbs.push(listedName);
  if (zone) crumbs.push(zoneName(zone));

  const franceName = FRANCE ? countryName(FRANCE, lang) : 'France';
  const scope = zone ? zoneName(zone) : listedName;
  const countryTotal = countryCounts.get(listCountry);
  const regionsState = onTed ? tedRegions : null;
  /** Regions TED did not count: said, never silently missing from the chips. */
  const regionsUncounted = onTed && regionKeys && tedRegions.state === 'data' ? regionKeys.filter((k) => !tedRegions.data.has(k)).length : 0;

  return (
    <div className="app">
      <TendersAgentActions fetchImpl={fetchImpl} ted={ted} dossiers={dossiers} cancelled={cancelled} />
      <header className="top">
        <strong className="brand">{t('app.title')}</strong>
        <nav className="crumbs" aria-label={t('crumb.label')}>
          {level.kind !== 'world' && (
            <button type="button" className="icon-btn" onClick={goUp} aria-label={t('crumb.up')} title={t('crumb.up')}>
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3L5 8l5 5" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
          )}
          <span>{crumbs.join(' › ')}</span>
        </nav>
        <button type="button" className={view === 'kept' ? 'chosen' : ''} aria-pressed={view === 'kept'} onClick={() => setView(view === 'kept' ? 'results' : 'kept')}>
          {t('kept.title')}{keptCount !== null && <span className="count"> {keptCount}</span>}
        </button>
        {!(level.kind === 'country' && level.iso === 'FRA') && FRANCE && (
          <button type="button" onClick={() => changeLevel({ kind: 'country', iso: 'FRA', continent: FRANCE.c })}>{franceName}</button>
        )}
        <LicenceSoon />
      </header>

      <Filters filters={filters} onChange={changeFilters} />

      <main className={open ? 'with-sheet' : ''}>
        <section className="stage card">
          <MapView
            level={level}
            world={WORLD}
            subs={level.kind === 'country' && level.iso === 'FRA' ? DEPARTEMENTS : undefined}
            countryCounts={countryCounts}
            subCounts={subCounts}
            chosenSub={onTed ? null : zone}
            onCountry={clickCountry}
            onSub={chooseZone}
            nameOf={(target) => (target.sub !== undefined ? departementName(target.sub) : target.country ? countryName(target.country, lang) : '')}
            countLabel={(n, covered) => (!covered ? t('map.absent') : n === undefined ? '' : tc('map.count', n))}
            label={t('map.label')}
          />
          <div className="map-foot">
            {(counts.state === 'loading' || tedCountries.state === 'loading') && <span className="state" role="status">{t('map.loading')}</span>}
            {counts.state === 'error' && (
              <span className="state error" role="alert">
                {t('list.error', { code: counts.code })} <button type="button" onClick={retryCounts}>{t('list.retry')}</button>
              </span>
            )}
            {tedCountries.state === 'error' && (
              <span className="state error" role="alert">
                {t('list.errorTed', { code: tedCountries.code })} <button type="button" onClick={retryTedCountries}>{t('list.retry')}</button>
              </span>
            )}
            {countryTotal !== undefined && <span className="meta">{t('map.total', { name: listedName, count: countryTotal })}</span>}
            {notCovered && <span className="state warn">{t('map.notCovered', { name: notCovered })}</span>}
            {onTed && tedFilters.widened && <span className="state warn">{t('filters.widenedTed')}</span>}
            {regionsState?.state === 'loading' && level.kind === 'country' && <span className="state" role="status">{t('map.regionsLoading')}</span>}
            {regionsState?.state === 'error' && (
              <span className="state error" role="alert">
                {t('list.errorTed', { code: regionsState.code })} <button type="button" onClick={retryTedRegions}>{t('list.retry')}</button>
              </span>
            )}
            {countryChips.length > 0 && (
              <span className="tiles small" role="group" aria-label={t('map.countries')}>
                {countryChips.map(([country, n]) => (
                  <button key={country.iso} type="button" className="chip" onClick={() => { setNotCovered(null); changeLevel({ kind: 'country', iso: country.iso!, continent: country.c }); }}>
                    {countryName(country, lang)} <span className="count">{n}</span>
                  </button>
                ))}
              </span>
            )}
            {regionsUncounted > 0 && level.kind === 'country' && (
              <span className="state warn">
                {tc('map.regionsUncounted', regionsUncounted)} <button type="button" onClick={retryTedRegions}>{t('list.retry')}</button>
              </span>
            )}
            {zoneChips.length > 0 && (
              <span className="tiles small" role="group" aria-label={onTed ? t('map.regions') : t('map.offMap')}>
                {zoneChips.map(([code, n]) => (
                  <button key={code} type="button" className={`chip${zone === code ? ' chosen' : ''}`} onClick={() => chooseZone(zone === code ? null : code)}>
                    {zoneName(code)} <span className="count">{n}</span>
                  </button>
                ))}
              </span>
            )}
            {/* Licence Ouverte asks for the credit of the département outlines; Natural Earth asks for none, it is named anyway. */}
            <span className="legal">{level.kind === 'country' && !onTed ? t('map.credit.FR') : onTed ? t('map.credit.nuts') : t('map.credit.world')}</span>
          </div>
        </section>

        {view === 'kept' ? (
          <section className="results card">
            <div className="results-head">
              <h2>{t('kept.title')}</h2>
            </div>
            <KeptList dossiers={dossiers} cancelled={cancelled} openId={open?.id ?? null} onOpen={setOpen} />
          </section>
        ) : (
        <section className="results card">
          <div className="results-head">
            <h2>{scope}</h2>
            {zone && (
              <button type="button" className="chip" onClick={() => chooseZone(null)}>
                {listedName}
              </button>
            )}
          </div>
          <TenderList list={list} source={onTed ? 'ted' : 'boamp'} openId={open?.id ?? null} onOpen={setOpen} onPage={setPage} onRetry={retryList} />
          <p className="legal">{onTed ? t('source.ted') : t('source.boamp')}</p>
        </section>
        )}

        {open && <TenderSheet tender={markCancelled([open], cancelled)[0]!} fetchImpl={fetchImpl} onClose={() => setOpen(null)} extra={
              <DossierPanel key={`${open.source ?? 'boamp'}-${open.id}`} tender={open} dossiers={dossiers}>
                {(kept, root) => <AnalysisPanel key={kept.key} dossier={kept} root={root} io={dossierHost.io} model={model} openInFiles={dossierHost.openInFiles} />}
              </DossierPanel>
            }
          />
        }
      </main>
    </div>
  );
}
