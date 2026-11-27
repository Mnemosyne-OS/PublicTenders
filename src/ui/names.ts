/**
 * The name of a département on screen. The BOAMP files notices placed outside
 * France under "99": that one is a word of the interface, every other one is
 * a proper noun from the data.
 */
import { departementName } from '../data/departements';
import { useI18n } from '../i18n';

export const ABROAD = '99';

export function useDepartementName(): (code: string) => string {
  const { t } = useI18n();
  return (code) => (code === ABROAD ? t('map.abroad') : departementName(code));
}
