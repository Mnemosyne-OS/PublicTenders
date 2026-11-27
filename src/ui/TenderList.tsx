/**
 * One page of open notices, the closest deadline first, with its three states
 * (rule 11). The source serves the first 10 000 rows of a search: past that,
 * the list says so instead of pretending the pages end there.
 */
import { lastPage, MAX_WINDOW, type Tender, type TenderPage } from '../model/boamp';
import { regionName, TED_WINDOW, tedLastPage } from '../model/ted';
import { daysLeft, formatDate } from '../model/dates';
import { useDepartementName } from './names';
import type { Loadable } from '../data/useTenders';
import { useI18n } from '../i18n';

interface Props {
  list: Loadable<TenderPage>;
  /** Which source serves the list: its window and its pages differ (BOAMP 10 000, TED 15 000). */
  source?: 'boamp' | 'ted';
  openId: string | null;
  onOpen(tender: Tender): void;
  onPage(page: number): void;
  onRetry(): void;
}

export function DaysLeft({ deadline }: { deadline?: string }) {
  const { t, tc } = useI18n();
  const days = daysLeft(deadline);
  if (days === null) return null;
  if (days < 0) return <span className="badge">{t('tender.closed')}</span>;
  if (days === 0) return <span className="badge rec">{t('tender.today')}</span>;
  return <span className={`badge${days <= 7 ? ' gold' : ''}`}>{tc('tender.daysLeft', days)}</span>;
}

export function TenderList({ list, source = 'boamp', openId, onOpen, onPage, onRetry }: Props) {
  const { t, tc, lang } = useI18n();
  const departementName = useDepartementName();

  if (list.state === 'loading') return <p className="state" role="status">{t('list.loading')}</p>;
  if (list.state === 'error')
    return (
      <p className="state error" role="alert">
        {t(source === 'ted' ? 'list.errorTed' : 'list.error', { code: list.code })} <button type="button" onClick={onRetry}>{t('list.retry')}</button>
      </p>
    );

  const { total, page, tenders } = list.data;
  if (!total) return <p className="state">{t('list.empty')}</p>;
  const last = source === 'ted' ? tedLastPage(total) : lastPage(total);
  const cap = source === 'ted' ? TED_WINDOW : MAX_WINDOW;

  return (
    <div className="list">
      <div className="list-head">
        <strong>{tc('list.total', total)}</strong>
        {total > cap && <span className="meta">{t('list.cap', { count: cap.toLocaleString(lang) })}</span>}
      </div>
      <ul className="hits">
        {tenders.map((tender) => (
          <li key={tender.id}>
            <button type="button" className={`hit${tender.id === openId ? ' chosen' : ''}`} onClick={() => onOpen(tender)}>
              <span className="hit-main">
                <strong>{tender.title}</strong>
                <span className="meta">
                  {[tender.buyer, (tender.source === 'ted' ? (tender.regions ?? []).map(regionName) : tender.departements.map(departementName)).join(', ')].filter(Boolean).join(' · ')}
                </span>
              </span>
              <span className="badges">
                <DaysLeft deadline={tender.deadline} />
                {tender.cancelled && <span className="badge rec">{t('tender.cancelled')}</span>}
                {tender.correction && <span className="badge">{t('tender.correction')}</span>}
                {tender.kinds.map((k) => (
                  <span key={k} className="badge">{t(`kind.${k}`)}</span>
                ))}
                {tender.deadline && <span className="meta">{formatDate(tender.deadline, lang)}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {last > 0 && (
        <div className="pager">
          <button type="button" disabled={page <= 0} onClick={() => onPage(page - 1)} aria-label={t('list.prev')}>‹</button>
          <span className="meta">{t('list.page', { page: page + 1, pages: last + 1 })}</span>
          <button type="button" disabled={page >= last} onClick={() => onPage(page + 1)} aria-label={t('list.next')}>›</button>
        </div>
      )}
    </div>
  );
}
