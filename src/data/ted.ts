/**
 * TED through the host's `tenders.*` door (doc 254 lot 1). In the shell, the
 * host makes the POST (TED sends no CORS header). Outside it, in dev only, the
 * Vite relay of vite.config.ts runs the SAME host module, so the screen can be
 * proven in a plain browser; a build outside the shell has no relay.
 */
import { inShell, sdk } from './host';
import type { TedFilters, TedNotice } from '../model/ted';

/** Above the host's worst case for counts (31 requests, four at a time, 30 s each: 8 rounds, 4 minutes). */
const COUNTS_TIMEOUT_MS = 270_000;
/** Above the host's 30 s for one request. */
const SEARCH_TIMEOUT_MS = 35_000;

export class TedCallError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'TedCallError';
  }
}

async function call<T>(action: 'tedCounts' | 'tedSearch', payload: Record<string, unknown>, timeoutMs: number): Promise<T> {
  try {
    if (inShell()) return await sdk.invoke<T>(`tenders.${action}`, payload, timeoutMs);
    if (!import.meta.env.DEV) throw new TedCallError('NO_HOST');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`/__ted/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: ctrl.signal });
      const body = (await res.json()) as { success?: boolean; data?: T; error?: string };
      if (!body.success || body.data === undefined) throw new TedCallError(body.error ?? `HTTP_${res.status}`);
      return body.data;
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    if (err instanceof TedCallError) throw err;
    const message = err instanceof Error ? err.message : String(err);
    throw new TedCallError(/TIMEOUT|timed out|abort|did not reply/i.test(message) ? 'TIMEOUT' : message.match(/^[A-Z_0-9]+$/) ? message : 'NETWORK');
  }
}

/** Open-notice counts by country (ISO 3) or NUTS region. A count TED did not give is null. */
export function tedCounts(keys: string[], filters: TedFilters): Promise<{ counts: Record<string, number | null>; checkedAt: string }> {
  return call('tedCounts', { keys, filters }, COUNTS_TIMEOUT_MS);
}

/** One page (1-based, as TED counts) of open notices of a country or a region, newest first. */
export function tedSearch(scope: { country: string } | { region: string }, filters: TedFilters, page: number, lang: string): Promise<{ total: number; notices: TedNotice[] }> {
  return call('tedSearch', { ...scope, filters, page, lang }, SEARCH_TIMEOUT_MS);
}
