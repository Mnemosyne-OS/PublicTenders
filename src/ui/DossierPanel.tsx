/**
 * Under an opened notice (doc 254 lot 2): keep it, follow its state, open its
 * folder. What lots 3 and 4 do with a kept notice comes as `children`.
 */
import { useState, type ReactNode } from 'react';
import { DOSSIER_STATUSES, dossierKey, type Dossier } from '../model/dossier';
import type { Tender } from '../model/boamp';
import type { Dossiers } from '../data/useDossiers';
import { dossierDir } from '../data/folder';
import { useI18n } from '../i18n';

interface Props {
  tender: Tender;
  dossiers: Dossiers;
  children?: (dossier: Dossier, root: string) => ReactNode;
}

export function DossierPanel({ tender, dossiers, children }: Props) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'ok' | 'warn' | 'error'; text: string } | null>(null);
  const { state } = dossiers;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setNote(null);
    try {
      await work();
    } catch (err) {
      console.error('[mnemo-tenders] dossier action failed:', err);
      setNote({ kind: 'error', text: t('dossier.failed', { code: err instanceof Error ? err.message.split(':')[0] ?? 'IO_FAILED' : 'IO_FAILED' }) });
    } finally {
      setBusy(false);
    }
  };

  let body: ReactNode;
  if (state.kind === 'booting' || state.kind === 'loading') body = <p className="state" role="status">{t('dossier.loading')}</p>;
  else if (state.kind === 'noFolder')
    body = (
      <button type="button" disabled={busy} onClick={() => run(dossiers.chooseFolder)}>{t('dossier.chooseFolder')}</button>
    );
  else if (state.kind === 'error')
    body = (
      <p className="state error" role="alert">
        {t('dossier.unreadable', { code: state.code })} <button type="button" onClick={dossiers.reload}>{t('list.retry')}</button>{' '}
        <button type="button" disabled={busy} onClick={() => run(dossiers.chooseFolder)}>{t('dossier.otherFolder')}</button>
      </p>
    );
  else {
    const kept = dossiers.find(tender);
    const key = dossierKey(tender);
    if (!kept && key && state.unreadable.includes(`avis/${key}`))
      body = <p className="state warn" role="alert">{t('dossier.ficheUnreadable', { folder: `avis/${key}` })}</p>;
    else if (!kept)
      body = (
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={() =>
            run(async () => {
              const r = await dossiers.keep(tender, t('dossier.agendaTitle', { title: tender.title }));
              setNote(tender.deadline ? (r.inAgenda ? { kind: 'ok', text: t('dossier.inAgenda') } : { kind: 'warn', text: t('dossier.notInAgenda') }) : null);
            })
          }
        >
          {t('dossier.keep')}
        </button>
      );
    else
      body = (
        <>
          <div className="segmented small" role="group" aria-label={t('dossier.status')}>
            {DOSSIER_STATUSES.map((s) => (
              <button key={s} type="button" disabled={busy} className={kept.status === s ? 'chosen' : ''} aria-pressed={kept.status === s} onClick={() => run(() => dossiers.setStatus(kept.key, s))}>
                {t(`status.${s}`)}
              </button>
            ))}
          </div>
          <p className="meta">
            {kept.agendaAt ? t('dossier.inAgenda') : t('dossier.notInAgenda')}{' '}
            <button type="button" className="link" onClick={() => run(() => dossiers.host.openInFiles(dossierDir(state.root, kept.key)))}>{t('dossier.openFolder')}</button>
          </p>
          {children?.(kept, state.root)}
        </>
      );
  }

  return (
    <section className="dossier" aria-label={t('dossier.title')}>
      <h3>{t('dossier.title')}</h3>
      {body}
      {note && <p className={`state ${note.kind === 'ok' ? '' : note.kind}`} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>}
    </section>
  );
}
