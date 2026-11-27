/**
 * The kept notices (doc 254 lot 2), the closest open deadline first, with
 * their state. A click opens the notice as it was kept.
 */
import { markCancelled, type CancelledRefs, type Tender } from '../model/boamp';
import { useState } from 'react';
import { formatDate } from '../model/dates';
import type { Dossiers } from '../data/useDossiers';
import { DaysLeft } from './TenderList';
import { useI18n } from '../i18n';

interface Props {
  dossiers: Dossiers;
  cancelled: CancelledRefs | null;
  openId: string | null;
  onOpen(tender: Tender): void;
}

export function KeptList({ dossiers, cancelled, openId, onOpen }: Props) {
  const { t, tc, lang } = useI18n();
  const [pickError, setPickError] = useState<string | null>(null);
  const choose = () => {
    setPickError(null);
    dossiers.chooseFolder().catch((err: unknown) => {
      console.error('[mnemo-tenders] folder not chosen:', err);
      setPickError(err instanceof Error ? err.message : 'FAILED');
    });
  };
  const { state } = dossiers;
  if (state.kind === 'booting' || state.kind === 'loading') return <p className="state" role="status">{t('dossier.loading')}</p>;
  if (state.kind === 'noFolder')
    return (
      <div className="state">
        <p>{t('kept.noFolder')}</p>
        <button type="button" className="primary" onClick={choose}>{t('dossier.chooseFolder')}</button>
        {pickError && <p className="state error" role="alert">{t('dossier.failed', { code: pickError })}</p>}
      </div>
    );
  if (state.kind === 'error')
    return (
      <p className="state error" role="alert">
        {t('dossier.unreadable', { code: state.code })} <button type="button" onClick={dossiers.reload}>{t('list.retry')}</button>{' '}
        <button type="button" onClick={choose}>{t('dossier.otherFolder')}</button>
      </p>
    );

  return (
    <div className="list">
      <div className="list-head">
        <strong>{tc('kept.total', state.dossiers.length)}</strong>
        <span className="meta mono" title={state.root}>{state.root}</span>
      </div>
      {state.unreadable.length > 0 && <p className="state warn" role="alert">{t('kept.unreadable', { files: state.unreadable.join(', ') })}</p>}
      {state.dossiers.length === 0 && <p className="state">{t('kept.empty')}</p>}
      <ul className="hits">
        {state.dossiers.map((d) => ({ d, tender: markCancelled([d.tender], cancelled)[0]! })).map(({ d, tender }) => (
          <li key={d.key}>
            <button type="button" className={`hit${d.tender.id === openId ? ' chosen' : ''}`} onClick={() => onOpen(tender)}>
              <span className="hit-main">
                <strong>{d.tender.title}</strong>
                <span className="meta">{d.tender.buyer}</span>
              </span>
              <span className="badges">
                <span className={`badge status-${d.status}`}>{t(`status.${d.status}`)}</span>
                {tender.cancelled && <span className="badge rec">{t('tender.cancelled')}</span>}
                <DaysLeft deadline={d.tender.deadline} />
                {d.tender.deadline && <span className="meta">{formatDate(d.tender.deadline, lang)}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
