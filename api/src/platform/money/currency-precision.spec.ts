import { MARKETPLACE_CURRENCIES } from '~/platform/config/marketplace.config';
import { getCurrencyScale } from './currency-precision';

// Newer CLDR/ICU data reports 0 display decimals for these cash-rounded
// currencies, while ISO 4217 minor units (what stored money uses) stay at 2.
const CLDR_DISPLAY_DIVERGENCES: Record<string, true> = { HUF: true, IDR: true };

describe('getCurrencyScale', () => {
  it('agrees with CLDR for accepted currencies with stable minor-unit data', () => {
    for (const currency of MARKETPLACE_CURRENCIES) {
      if (CLDR_DISPLAY_DIVERGENCES[currency]) {
        continue;
      }

      const cldrScale = new Intl.NumberFormat('en', {
        style: 'currency',
        currency,
      }).resolvedOptions().maximumFractionDigits;

      expect([currency, getCurrencyScale(currency)]).toEqual([currency, cldrScale]);
    }
  });

  it('keeps ISO 4217 two-decimal minor units for HUF and IDR across ICU versions', () => {
    expect(getCurrencyScale('HUF')).toBe(2);
    expect(getCurrencyScale('IDR')).toBe(2);
  });

  it('reports zero decimals for zero-decimal presentment currencies', () => {
    expect(getCurrencyScale('JPY')).toBe(0);
    expect(getCurrencyScale('KRW')).toBe(0);
    expect(getCurrencyScale('VND')).toBe(0);
  });

  it('falls back to CLDR for currencies outside the accepted list', () => {
    expect(getCurrencyScale('CLP')).toBe(0);
    expect(getCurrencyScale('KWD')).toBe(3);
  });
});
