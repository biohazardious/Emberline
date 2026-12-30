import { language, t } from './i18n';

export const dollars = (usd: number): string =>
  new Intl.NumberFormat(language, { style: 'currency', currency: 'USD' }).format(usd);

/** An estimate is never shown as nothing. */
export const costText = (usd: number): string =>
  usd > 0 && usd < 0.01 ? t('less than {cost}', { cost: dollars(0.01) }) : dollars(usd);
