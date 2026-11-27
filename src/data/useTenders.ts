/**
 * The BOAMP reads of the screen (doc 254 §2), each with its three states:
 * loading, error, data (rule 11).
 *
 * - the country total and the counts per département: one pair of calls per
 *   set of filters (the counts do not depend on the chosen département);
 * - the list: one page per (filters, département, page).
 *
 * A newer request makes an older answer stale: it is dropped on arrival, so a
 * slow first page never lands over the second one.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { BoampError, cancelledRefs, countByDepartement, countOpen, listOpen, type CancelledRefs, type FetchLike, type TenderFilters, type TenderPage } from '../model/boamp';
import { fromTed, type TedFilters, type TedNotice } from '../model/ted';
import { tedCounts, tedSearch } from './ted';

export type Loadable<T> = { state: 'loading' } | { state: 'error'; code: string } | { state: 'data'; data: T };

export interface Counts {
  total: number;
  byDepartement: Map<string, number>;
}

const errorCode = (err: unknown): string => (err instanceof BoampError ? err.code : 'NETWORK');

/** The browser's fetch, typed down to what the BOAMP calls use. */
export const browserFetch: FetchLike = (url, init) => fetch(url, init);

export function useCounts(fetchImpl: FetchLike, filters: TenderFilters): { counts: Loadable<Counts>; retry(): void } {
  const [counts, setCounts] = useState<Loadable<Counts>>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);

  useEffect(() => {
    const mine = ++generation.current;
    setCounts({ state: 'loading' });
    Promise.all([countOpen(fetchImpl, filters), countByDepartement(fetchImpl, filters)]).then(
      ([total, byDepartement]) => {
        if (mine === generation.current) setCounts({ state: 'data', data: { total, byDepartement } });
      },
      (err) => {
        console.error('[mnemo-tenders] counts failed:', err);
        if (mine === generation.current) setCounts({ state: 'error', code: errorCode(err) });
      },
    );
  }, [fetchImpl, filters, attempt]);

  return { counts, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}

/** `enabled` false = the list shows another source: no call is made. */
export function usePage(fetchImpl: FetchLike, filters: TenderFilters, departement: string | null, page: number, enabled = true): { list: Loadable<TenderPage>; retry(): void } {
  const [list, setList] = useState<Loadable<TenderPage>>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);

  useEffect(() => {
    const mine = ++generation.current;
    if (!enabled) return;
    setList({ state: 'loading' });
    listOpen(fetchImpl, filters, departement ?? undefined, page).then(
      (data) => {
        if (mine === generation.current) setList({ state: 'data', data });
      },
      (err) => {
        console.error('[mnemo-tenders] list failed:', err);
        if (mine === generation.current) setList({ state: 'error', code: errorCode(err) });
      },
    );
  }, [fetchImpl, filters, departement, page, enabled, attempt]);

  return { list, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}

// ── TED (doc 254 lot 1) ───────────────────────────────────────────────────

/** The two TED calls, injected so the screen tests run without a host. */
export interface TedClient {
  counts(keys: string[], filters: TedFilters): Promise<{ counts: Record<string, number | null> }>;
  search(scope: { country: string } | { region: string }, filters: TedFilters, page: number, lang: string): Promise<{ total: number; notices: TedNotice[] }>;
}

export const hostTed: TedClient = { counts: tedCounts, search: tedSearch };

const tedCode = (err: unknown): string => (err instanceof Error && /^[A-Z_0-9]+$/.test(err.message) ? err.message : 'NETWORK');

/**
 * Counts for a set of keys (countries or regions). `null` keys = nothing to
 * ask (the hook stays idle). A key TED did not count stays out of the map:
 * the map then draws it covered but without a number, never 0.
 */
export function useTedCounts(client: TedClient, keys: readonly string[] | null, filters: TedFilters): { counts: Loadable<Map<string, number>>; retry(): void } {
  const [counts, setCounts] = useState<Loadable<Map<string, number>>>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);
  const keyText = keys ? keys.join(',') : '';
  const filterText = JSON.stringify(filters);

  useEffect(() => {
    const mine = ++generation.current;
    if (!keyText) return;
    setCounts({ state: 'loading' });
    client.counts(keyText.split(','), JSON.parse(filterText) as TedFilters).then(
      (data) => {
        if (mine !== generation.current) return;
        const known = new Map<string, number>();
        for (const [k, n] of Object.entries(data.counts)) if (typeof n === 'number') known.set(k, n);
        // Not one count came back: TED is down or slowed, and an empty map would read as « nothing open ».
        if (known.size === 0) setCounts({ state: 'error', code: 'TED_UNAVAILABLE' });
        else setCounts({ state: 'data', data: known });
      },
      (err) => {
        console.error('[mnemo-tenders] TED counts failed:', err);
        if (mine === generation.current) setCounts({ state: 'error', code: tedCode(err) });
      },
    );
  }, [client, keyText, filterText, attempt]);

  return { counts, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}

/** One page of a TED country or region, in the screen's 0-based pages. Idle when `country` is null. */
export function useTedPage(client: TedClient, country: string | null, region: string | null, filters: TedFilters, page: number, lang: string): { list: Loadable<TenderPage>; retry(): void } {
  const [list, setList] = useState<Loadable<TenderPage>>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);
  const filterText = JSON.stringify(filters);

  useEffect(() => {
    const mine = ++generation.current;
    if (!country) return;
    setList({ state: 'loading' });
    client.search(region ? { region } : { country }, JSON.parse(filterText) as TedFilters, page + 1, lang).then(
      (data) => {
        if (mine === generation.current) setList({ state: 'data', data: { total: data.total, page, tenders: data.notices.map(fromTed) } });
      },
      (err) => {
        console.error('[mnemo-tenders] TED list failed:', err);
        if (mine === generation.current) setList({ state: 'error', code: tedCode(err) });
      },
    );
  }, [client, country, region, filterText, page, lang, attempt]);

  return { list, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}

/** The recent BOAMP cancellations, read once per session. Null until read, or when the read failed (nothing is marked then). */
export function useCancelled(fetchImpl: FetchLike): CancelledRefs | null {
  const [refs, setRefs] = useState<CancelledRefs | null>(null);
  useEffect(() => {
    let live = true;
    cancelledRefs(fetchImpl).then(
      (r) => live && setRefs(r),
      (err) => console.warn('[mnemo-tenders] cancellations unread, nothing marked:', err),
    );
    return () => {
      live = false;
    };
  }, [fetchImpl]);
  return refs;
}
