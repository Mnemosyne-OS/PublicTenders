/**
 * Serves the agent actions of mnemo-plugin.json while the window is open
 * (doc 149; the host opens a closed window for the call, doc 149 §9). The
 * handlers read the same data the screen reads, through the same calls.
 *
 * Conventions of the house (doc 149):
 * - `NOT_READY: …` = the window is still reading its folder; the host retries.
 * - `TO_PERSON: …` = a sentence for the person (no folder chosen yet).
 * Renders nothing.
 */
import { useEffect, useRef } from 'react';
import { sdk } from '../data/host';
import { getOne, listOpen, markCancelled, type CancelledRefs, type FetchLike, type Tender } from '../model/boamp';
import { fromTed, regionsOf, TED_COUNTRIES, toTedFilters } from '../model/ted';
import { keptForAgent, noticeForAgent, piecesForAgent, searchArgs } from '../model/agent';
import { COMPANY_DIR, DRAFTS_DIR } from '../model/dossier';
import { dossierDir, joinPath, listFiles } from '../data/folder';
import { loadAnalysis, placed } from '../data/useAnalysis';
import type { Dossiers } from '../data/useDossiers';
import type { TedClient } from '../data/useTenders';
import { getLanguage, translate } from '../i18n';

interface Props {
  fetchImpl: FetchLike;
  ted: TedClient;
  dossiers: Dossiers;
  /** The BOAMP cancellations read this session; null while unread. */
  cancelled: CancelledRefs | null;
}

const regionCodes = (iso: string) => regionsOf(iso).map(([code]) => code);

export function TendersAgentActions(props: Props) {
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    if (typeof sdk.onAgentActions !== 'function') {
      console.warn('[mnemo-tenders] this SDK build has no onAgentActions; reload the cartridge to serve agent actions');
      return undefined;
    }
    const kept = () => {
      const s = latest.current.dossiers.state;
      if (s.kind === 'booting' || s.kind === 'loading') throw new Error('NOT_READY: the kept notices are being read; call again in a moment');
      if (s.kind === 'noFolder') throw new Error(`TO_PERSON: ${translate('kept.noFolder')}`);
      if (s.kind === 'error') throw new Error(`TO_PERSON: ${translate('dossier.unreadable', { code: s.code })}`);
      return s;
    };
    const mark = (tenders: Tender[]) => markCancelled(tenders, latest.current.cancelled);

    const sub = sdk.onAgentActions({
      searchTenders: async (raw) => {
        const args = searchArgs(raw, regionCodes);
        const { fetchImpl, ted } = latest.current;
        if (args.country === 'FRA') {
          const page = await listOpen(fetchImpl, args.filters, args.zone, args.page);
          return { source: 'boamp', total: page.total, page: args.page + 1, notices: mark(page.tenders).map(noticeForAgent) };
        }
        if (!TED_COUNTRIES.includes(args.country)) throw new Error(`NOT_COVERED: ${args.country} has no source yet (covered: FRA by the BOAMP, ${TED_COUNTRIES.join(' ')} by TED)`);
        const r = await ted.search(args.zone ? { region: args.zone } : { country: args.country }, toTedFilters(args.filters).filters, args.page + 1, getLanguage());
        return { source: 'ted', total: r.total, page: args.page + 1, notices: r.notices.map(fromTed).map(noticeForAgent) };
      },
      getTender: async (raw) => {
        const id = String(raw.id ?? '').trim();
        const source = raw.source === 'ted' ? 'ted' : 'boamp';
        const s = latest.current.dossiers.state;
        // Still reading the folder: the notice may be kept there. Answer NOT_READY, never NOT_FOUND.
        if (s.kind === 'booting' || s.kind === 'loading') throw new Error('NOT_READY: the kept notices are being read; call again in a moment');
        const keptOne = s.kind === 'ready' ? s.dossiers.find((d) => d.tender.id === id && (d.tender.source ?? 'boamp') === source) : undefined;
        if (keptOne) return { ...noticeForAgent(mark([keptOne.tender])[0]!), kept: keptOne.key };
        if (source === 'ted') throw new Error('NOT_FOUND: a TED notice is read from searchTenders, or once kept');
        const one = await getOne(latest.current.fetchImpl, id);
        if (!one) throw new Error(`NOT_FOUND: no BOAMP notice ${id}`);
        return noticeForAgent(mark([one])[0]!);
      },
      listKept: async () => {
        const s = kept();
        return {
          folder: s.root,
          notices: mark(s.dossiers.map((d) => d.tender)).map((t, i) => ({ ...keptForAgent(s.dossiers[i]!, dossierDir(s.root, s.dossiers[i]!.key)), ...(t.cancelled ? { cancelled: true } : {}) })),
          ...(s.unreadable.length ? { unreadable: s.unreadable } : {}),
        };
      },
      getDossier: async (raw) => {
        const s = kept();
        const d = s.dossiers.find((x) => x.key === raw.key);
        if (!d) throw new Error(`NOT_FOUND: no kept notice ${String(raw.key)} (listKept gives the keys)`);
        const { io } = latest.current.dossiers.host;
        const dir = dossierDir(s.root, d.key);
        const draftsDir = joinPath(dir, DRAFTS_DIR);
        const [files, analysis, drafts] = await Promise.all([listFiles(io, dir), loadAnalysis(io, dir), listFiles(io, draftsDir)]);
        return {
          ...keptForAgent(d, dir),
          notice: noticeForAgent(mark([d.tender])[0]!),
          files: files.map((f) => f.name),
          // Every file of brouillons/, the agent's own included, not only the ones this app wrote.
          drafts: drafts.map((f) => f.name),
          paths: { notice: dir, drafts: draftsDir, company: joinPath(s.root, COMPANY_DIR) },
          analysis:
            analysis === 'unreadable'
              ? 'unreadable'
              : analysis && analysis.pieces.length > 0
                ? {
                    rulesFile: analysis.rulesFile,
                    cut: analysis.cut,
                    pieces: piecesForAgent(placed(analysis, d.tender)),
                    memorySources: analysis.memory?.sources ?? [],
                  }
                : null,
        };
      },
    });
    sub.ready.catch((err: unknown) => console.warn('[mnemo-tenders] agent actions not served:', err instanceof Error ? err.message : err));
    return () => sub.off();
  }, []);

  return null;
}
