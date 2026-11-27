/**
 * The filters of the list and the map: words in the subject, kind of
 * contract, how soon it closes. Kinds and windows are tiles (style-cartouche
 * §6); the words apply on Enter or the button, never on every keystroke (each
 * change is two calls to the BOAMP).
 */
import { useEffect, useState } from 'react';
import { CLOSING_WINDOWS, CONTRACT_KINDS, type ClosingWindow, type ContractKind, type TenderFilters } from '../model/boamp';
import { useI18n } from '../i18n';

interface Props {
  filters: TenderFilters;
  onChange(next: TenderFilters): void;
}

export function Filters({ filters, onChange }: Props) {
  const { t } = useI18n();
  const [words, setWords] = useState(filters.words);
  useEffect(() => setWords(filters.words), [filters.words]);

  const toggleKind = (kind: ContractKind) => {
    const kinds = filters.kinds.includes(kind) ? filters.kinds.filter((k) => k !== kind) : [...filters.kinds, kind];
    onChange({ ...filters, kinds });
  };
  const setWindow = (closingWithin: ClosingWindow) => onChange({ ...filters, closingWithin });

  return (
    <div className="filters">
      <form
        className="words"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (words.trim() !== filters.words) onChange({ ...filters, words: words.trim() });
        }}
      >
        <input type="search" value={words} placeholder={t('filters.words')} aria-label={t('filters.words')} onChange={(e) => setWords(e.target.value)} />
        <button type="submit" className="primary">{t('filters.search')}</button>
      </form>
      <div className="tiles" role="group" aria-label={t('filters.kinds')}>
        {CONTRACT_KINDS.map((kind) => (
          <button key={kind} type="button" className={`chip-tile${filters.kinds.includes(kind) ? ' chosen' : ''}`} aria-pressed={filters.kinds.includes(kind)} onClick={() => toggleKind(kind)}>
            {t(`kind.${kind}`)}
          </button>
        ))}
      </div>
      <div className="segmented" role="group" aria-label={t('filters.closing')}>
        {[null, ...CLOSING_WINDOWS].map((w) => (
          <button key={String(w)} type="button" className={filters.closingWithin === w ? 'chosen' : ''} aria-pressed={filters.closingWithin === w} onClick={() => setWindow(w)}>
            {t(`closing.${w ?? 'any'}`)}
          </button>
        ))}
      </div>
    </div>
  );
}
