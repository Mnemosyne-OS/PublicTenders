/**
 * One notice opened: its facts, the official page, and the links found in the
 * notice's data, the buyer's profile first. The tender documents (DCE) are
 * downloaded there by the person, usually behind an account (doc 254 §2).
 *
 * A TED notice (lot 1) already carries its documents' address: nothing is
 * read again, and the notice's PDF is offered beside the official page.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { regionName, TED_PROCEDURES } from '../model/ted';
import { detailLinks, type FetchLike, type Tender } from '../model/boamp';
import { formatDate } from '../model/dates';
import { useDepartementName } from './names';
import { ExternalLink } from './ExternalLink';
import { DaysLeft } from './TenderList';
import type { Loadable } from '../data/useTenders';
import { useI18n } from '../i18n';

interface Props {
  tender: Tender;
  fetchImpl: FetchLike;
  onClose(): void;
  /** What lot 2 adds under the facts: keep the notice, its state, its folder. */
  extra?: ReactNode;
}

type Links = { dce: string[]; other: string[] };

export function TenderSheet({ tender, fetchImpl, onClose, extra }: Props) {
  const { t, lang } = useI18n();
  const departementName = useDepartementName();
  const [links, setLinks] = useState<Loadable<Links>>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    if (tender.source === 'ted') {
      setLinks({ state: 'data', data: { dce: tender.documents ?? [], other: [] } });
      return;
    }
    setLinks({ state: 'loading' });
    detailLinks(fetchImpl, tender.id).then(
      (data) => live && setLinks({ state: 'data', data }),
      (err) => {
        console.error('[mnemo-tenders] notice links failed:', err);
        if (live) setLinks({ state: 'error', code: err instanceof Error ? err.name : 'NETWORK' });
      },
    );
    return () => {
      live = false;
    };
  }, [fetchImpl, tender.id, tender.source, tender.documents, attempt]);

  const facts: [string, string | undefined][] = [
    ['tender.buyer', tender.buyer],
    ['tender.deadline', formatDate(tender.deadline, lang) || undefined],
    ['tender.published', formatDate(tender.published, lang) || undefined],
    ['tender.procedure', tender.source === 'ted' && tender.procedure && (TED_PROCEDURES as readonly string[]).includes(tender.procedure) ? t(`procedure.${tender.procedure}`) : tender.procedure],
    ['tender.family', tender.familyLabel ?? tender.family],
    ['tender.departements', tender.departements.map(departementName).join(', ') || undefined],
    ['tender.regions', (tender.regions ?? []).map(regionName).join(', ') || undefined],
    ['tender.kinds', tender.kinds.map((k) => t(`kind.${k}`)).join(', ') || undefined],
    ['tender.descriptors', tender.descriptors.join(', ') || undefined],
  ];

  return (
    <aside className="sheet card" aria-label={tender.title}>
      <div className="sheet-head">
        <h2>{tender.title}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t('sheet.close')} title={t('sheet.close')}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
        </button>
      </div>
      <span className="badges row-badges">
        <DaysLeft deadline={tender.deadline} />
        {tender.cancelled && <span className="badge rec">{t('tender.cancelled')}</span>}
      </span>
      <dl className="facts">
        {facts.filter(([, v]) => v).map(([k, v]) => (
          <div key={k}>
            <dt>{t(k)}</dt>
            <dd>{v}</dd>
          </div>
        ))}
        <div>
          <dt>{t('tender.reference')}</dt>
          <dd className="mono">{tender.id}</dd>
        </div>
      </dl>
      {tender.family === 'JOUE' && <p className="meta">{t('tender.alsoTed')}</p>}
      {extra}
      <section>
        {tender.url && <ExternalLink href={tender.url} className="primary-link">{t('sheet.notice')} ↗</ExternalLink>}
        {tender.pdfUrl && <ExternalLink href={tender.pdfUrl}>{t('sheet.pdf')} ↗</ExternalLink>}
        <h3>{t('sheet.dce')}</h3>
        {links.state === 'loading' && <p className="state" role="status">{t('sheet.linksLoading')}</p>}
        {links.state === 'error' && (
          <p className="state error" role="alert">
            {t('sheet.linksError')} <button type="button" onClick={() => setAttempt((n) => n + 1)}>{t('list.retry')}</button>
          </p>
        )}
        {links.state === 'data' && (
          <>
            {links.data.dce.length === 0 && <p className="state">{t('sheet.noDce')}</p>}
            <ul className="links">
              {links.data.dce.map((href) => (
                <li key={href}><ExternalLink href={href}>{href}</ExternalLink></li>
              ))}
            </ul>
            {links.data.other.length > 0 && (
              <details>
                <summary>{t('sheet.other')}</summary>
                <ul className="links">
                  {links.data.other.map((href) => (
                    <li key={href}><ExternalLink href={href}>{href}</ExternalLink></li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </section>
      <p className="legal">{tender.source === 'ted' ? t('source.ted') : t('source.boamp')}</p>
    </aside>
  );
}
