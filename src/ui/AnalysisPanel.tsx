/**
 * Preparing the answer to a kept notice (doc 254 lots 3 and 4): the pieces
 * asked, what the company has, what the memory holds, the drafts. Each button
 * says how many model calls it makes before it is clicked; the calls already
 * made are counted under it, with their real cost.
 */
import { useEffect, useState } from 'react';
import type { Dossier } from '../model/dossier';
import { formatUsd } from '../model/callCost';
import { CALLS_PER_STEP, placed, useAnalysis, type Step } from '../data/useAnalysis';
import { joinPath, type FolderIO } from '../data/folder';
import type { ModelHost } from '../data/model';
import { RULES_CHARS, type Column } from '../model/pieces';
import { useI18n } from '../i18n';

interface Props {
  dossier: Dossier;
  root: string;
  io: FolderIO;
  model: ModelHost;
  openInFiles(path: string): Promise<void>;
}

const COLUMNS: Column[] = ['found', 'update', 'missing'];

export function AnalysisPanel({ dossier, root, io, model, openInFiles }: Props) {
  const { t, tc, lang } = useI18n();
  const a = useAnalysis(dossier, root, {
    io,
    model,
    lang,
    words: { banner: t('drafts.banner'), sourcesTitle: t('drafts.sources'), unknownSource: t('drafts.unknownSource') },
  });
  const [rules, setRules] = useState<string>('');
  const [vaults, setVaults] = useState<{ id: string; name: string }[] | null>(null);
  const [vaultsError, setVaultsError] = useState<string | null>(null);
  useEffect(() => {
    if (a.rulesCandidate && !rules) setRules(a.rulesCandidate);
  }, [a.rulesCandidate, rules]);

  if (a.state.kind === 'loading') return <p className="state" role="status">{t('analysis.loading')}</p>;
  if (a.state.kind === 'error')
    return (
      <p className="state error" role="alert">
        {t('dossier.unreadable', { code: a.state.code })} <button type="button" onClick={a.reload}>{t('list.retry')}</button>
      </p>
    );

  const { files, company, analysis: saved, analysisUnreadable, companyVault } = a.state;
  // A record that only carries the cost of a failed first step is not an analysis yet.
  const analysis = saved && saved.pieces.length > 0 ? saved : null;
  const docs = files.filter((f) => /\.(pdf|docx|txt|md|odt)$/i.test(f.name));
  const busy = a.running !== null;
  const button = (step: Step, label: string, run: () => void, disabled = false) => (
    <button type="button" className={step === 'pieces' && !analysis ? 'primary' : ''} disabled={busy || disabled} onClick={run} title={tc('analysis.calls', CALLS_PER_STEP[step])}>
      {a.running === step ? t('analysis.running') : label} <span className="count">· {tc('analysis.calls', CALLS_PER_STEP[step])}</span>
    </button>
  );
  const loadVaults = () => {
    setVaultsError(null);
    model.vaults().then(setVaults, (err) => {
      console.error('[mnemo-tenders] vaults unreadable:', err);
      setVaultsError(err instanceof Error ? err.message : 'FAILED');
    });
  };
  const columns = analysis ? placed(analysis, dossier.tender) : [];

  return (
    <section className="analysis" aria-label={t('analysis.title')}>
      <h3>{t('analysis.title')}</h3>

      {analysisUnreadable && <p className="state warn" role="alert">{t('analysis.unreadable')}</p>}
      <p className="meta">
        {docs.length === 0 && <>{t('analysis.dropDce')} </>}
        <button type="button" className="link" onClick={() => void openInFiles(a.dir)}>{t('dossier.openFolder')}</button>{' '}
        <button type="button" className="link" disabled={busy} onClick={a.reload}>{t('analysis.reread')}</button>
      </p>
      {docs.length > 0 && (
        <div className="row">
          <label className="meta" htmlFor={`rules-${dossier.key}`}>{t('analysis.rulesFile')}</label>
          <select id={`rules-${dossier.key}`} value={rules} onChange={(e) => setRules(e.target.value)}>
            {docs.map((f) => (
              <option key={f.name} value={f.name}>{f.name}</option>
            ))}
          </select>
          {button('pieces', analysis ? t('analysis.piecesAgain') : t('analysis.pieces'), () => void a.listPieces(rules), !rules)}
        </div>
      )}

      {analysis && (
        <>
          {analysis.cut && <p className="state warn">{t('analysis.cut')}</p>}
          {(analysis.rulesChars ?? 0) > RULES_CHARS && (
            <p className="state warn">{t('analysis.rulesCut', { chars: (analysis.rulesChars ?? 0).toLocaleString(lang), read: RULES_CHARS.toLocaleString(lang) })}</p>
          )}
          <div className="row">
            {button('company', t('analysis.company'), () => void a.matchCompany())}
            <span className="meta">{tc('analysis.companyFiles', company.length)}</span>
            <button type="button" className="link" onClick={() => void openInFiles(joinPath(root, 'entreprise'))}>{t('analysis.openCompany')}</button>
          </div>
          <div className="columns">
            {COLUMNS.map((col) => (
              <div key={col} className={`column col-${col}`}>
                <h4>{t(`column.${col}`)} <span className="count">{columns.filter((p) => p.column === col).length}</span></h4>
                <ul>
                  {columns.filter((p) => p.column === col).map((p) => (
                    <li key={p.piece.id}>
                      <strong>{p.piece.name}</strong>
                      {p.file && <span className="meta mono">{p.file}</span>}
                      {p.reason && <span className="meta">{t(`reason.${p.reason}`, { months: p.piece.validityMonths ?? 0 })}</span>}
                      {p.memory && <span className="meta">{t('analysis.inMemory', { text: p.memory })}</span>}
                      {!p.file && !p.memory && p.piece.detail && <span className="meta">{p.piece.detail}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <div className="row">
            {companyVault ? (
              <span className="meta">{t('analysis.vault', { name: vaults?.find((v) => v.id === companyVault)?.name ?? companyVault })}</span>
            ) : vaults === null ? (
              <button type="button" onClick={loadVaults}>{t('analysis.chooseVault')}</button>
            ) : (
              <select aria-label={t('analysis.chooseVault')} value="" onChange={(e) => e.target.value && void a.setCompanyVault(e.target.value)}>
                <option value="">{t('analysis.chooseVault')}</option>
                {vaults.map((v) => (
                  <option key={v.id} value={v.id}>{v.name}</option>
                ))}
              </select>
            )}
            {vaultsError && <span className="state error" role="alert">{t('analysis.vaultsError', { code: vaultsError })}</span>}
            {button('memory', t('analysis.memory'), () => void a.searchMemory(), !companyVault || !analysis.matches)}
            {button('drafts', t('analysis.drafts'), () => void a.writeDrafts(), !companyVault)}
          </div>
          {analysis.memory && analysis.memory.sources.length > 0 && (
            <details>
              <summary className="meta">{tc('analysis.sources', analysis.memory.sources.length)}</summary>
              <ul className="links">
                {analysis.memory.sources.map((s, i) => (
                  <li key={`${i}-${s}`} className="meta mono">[S{i + 1}] {s}</li>
                ))}
              </ul>
            </details>
          )}
          {analysis.drafts && analysis.drafts.length > 0 && (
            <p className="meta">
              {t('analysis.draftsWritten', { files: analysis.drafts.slice(-DRAFT_SHOWN).join(', ') })}{' '}
              <button type="button" className="link" onClick={() => void openInFiles(joinPath(a.dir, 'brouillons'))}>{t('analysis.openDrafts')}</button>
            </p>
          )}
        </>
      )}
      {saved && <p className="meta">{costLine(saved.calls, t, tc, lang)}</p>}
      {a.failure && <p className="state error" role="alert">{t(`fail.${a.failure.step}`, { code: a.failure.code })}</p>}
    </section>
  );
}

const DRAFT_SHOWN = 2;

function costLine(
  calls: { calls: number; debitedUsd: number; debited: number; estimatedUsd: number; estimated: number; local: number; unknown: number },
  t: (k: string, v?: Record<string, string | number>) => string,
  tc: (k: string, n: number) => string,
  lang: string,
): string {
  if (calls.calls === 0) return t('cost.none');
  const parts = [tc('cost.calls', calls.calls)];
  if (calls.debited) parts.push(t('cost.debited', { amount: formatUsd(calls.debitedUsd, lang) }));
  if (calls.estimated) parts.push(t('cost.estimated', { amount: formatUsd(calls.estimatedUsd, lang) }));
  if (calls.local) parts.push(tc('cost.local', calls.local));
  if (calls.unknown) parts.push(tc('cost.unknown', calls.unknown));
  return parts.join(' · ');
}
