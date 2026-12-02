import { isUsableExchangeRate } from '@/src/domain/accounting/usableExchangeRate';
import { exchangeRateService } from '@/src/services/exchange-rate-service';
import { getCurrencyPrecision } from '@/src/domain/money/currencyPrecision';
import { roundToPrecision } from '@/src/domain/money/money';

export type ConversionMode = 'historical' | 'spot';

type ConvertAmountBaseInput = {
  amount: number;
  fromCurrency: string;
  toCurrency: string;
  /** Pass null to defer rounding until after aggregation. */
  precision?: number | null;
};

export type ConvertAmountInput = ConvertAmountBaseInput &
  (
    | {
        mode: 'historical';
        storedExchangeRate?: number;
        /** Required event date for historical conversion. */
        rateDate: number;
      }
    | { mode: 'spot'; storedExchangeRate?: never; rateDate?: never }
  );

export type ConvertAmountSuccess = { ok: true; amount: number };
export type ConvertAmountFailure = {
  ok: false;
  reason: 'missing_rate';
};
export type ConvertAmountResult = ConvertAmountSuccess | ConvertAmountFailure;

export type SpotExchangeRateResult =
  { ok: true; rate: number } | { ok: false; reason: 'missing_rate' };

/** Resolves an unrounded multiplier without treating money amounts as rates. */
export async function resolveSpotExchangeRate(
  fromCurrency: string,
  toCurrency: string,
): Promise<SpotExchangeRateResult> {
  if (!fromCurrency || !toCurrency) return { ok: false, reason: 'missing_rate' };
  if (fromCurrency === toCurrency) return { ok: true, rate: 1 };
  const rate = await exchangeRateService.getRate(fromCurrency, toCurrency);
  return isUsableExchangeRate(rate, { fromCurrency, toCurrency })
    ? { ok: true, rate }
    : { ok: false, reason: 'missing_rate' };
}

/** Required spot quote for posting; never uses the read-side parity fallback getter. */
export async function resolveRequiredExchangeRate(
  fromCurrency: string,
  toCurrency: string,
): Promise<SpotExchangeRateResult> {
  if (!fromCurrency || !toCurrency) return { ok: false, reason: 'missing_rate' };
  if (fromCurrency === toCurrency) return { ok: true, rate: 1 };
  try {
    const rate = await exchangeRateService.getRequiredRate(fromCurrency, toCurrency);
    return isUsableExchangeRate(rate) ? { ok: true, rate } : { ok: false, reason: 'missing_rate' };
  } catch {
    return { ok: false, reason: 'missing_rate' };
  }
}

/**
 * Single entry point for currency conversion (ADR-0005).
 * Never treats a missing cross-currency rate as 1.0.
 */
export async function convertAmount(input: ConvertAmountInput): Promise<ConvertAmountResult> {
  const {
    amount,
    fromCurrency,
    toCurrency,
    mode,
    storedExchangeRate,
    rateDate,
    precision = getCurrencyPrecision(toCurrency),
  } = input;

  if (!fromCurrency || !toCurrency) {
    return { ok: false, reason: 'missing_rate' };
  }

  if (mode === 'historical' && rateDate === undefined) {
    return { ok: false, reason: 'missing_rate' };
  }

  const round = (value: number) =>
    precision === null ? value : roundToPrecision(value, precision);
  if (fromCurrency === toCurrency) {
    return { ok: true, amount: round(amount) };
  }

  if (mode === 'historical') {
    let historicalRate: number | undefined;
    if (isUsableExchangeRate(storedExchangeRate)) {
      historicalRate = storedExchangeRate;
    } else {
      try {
        historicalRate = (
          await exchangeRateService.getHistoricalRate(fromCurrency, toCurrency, rateDate)
        ).rate;
      } catch {
        return { ok: false, reason: 'missing_rate' };
      }
    }
    if (!isUsableExchangeRate(historicalRate)) {
      return { ok: false, reason: 'missing_rate' };
    }
    return {
      ok: true,
      amount: round(amount * historicalRate),
    };
  }

  const rate = await resolveSpotExchangeRate(fromCurrency, toCurrency);
  if (!rate.ok) {
    return { ok: false, reason: 'missing_rate' };
  }
  return { ok: true, amount: round(amount * rate.rate) };
}

export type JournalLineConversionInput = {
  amount: number;
  lineCurrency: string;
  journalCurrency: string;
  targetCurrency: string;
  storedLineRate?: number;
  journalDate: number;
  /** Pass null to defer target rounding. Journal-currency valuation still uses its own precision. */
  targetPrecision?: number | null;
};

export type JournalLineConversionResult =
  | ConvertAmountSuccess
  | {
      ok: false;
      reason: 'missing_rate';
      missingRate: { fromCurrency: string; toCurrency: string };
    };

/** Converts a journal line through its saved journal currency using the journal-date valuation. */
export async function convertJournalLineAmount(
  input: JournalLineConversionInput,
): Promise<JournalLineConversionResult> {
  const {
    amount,
    lineCurrency,
    journalCurrency,
    targetCurrency,
    storedLineRate,
    journalDate,
    targetPrecision,
  } = input;

  const lineToJournal = await convertAmount({
    amount,
    fromCurrency: lineCurrency,
    toCurrency: journalCurrency,
    mode: 'historical',
    storedExchangeRate: storedLineRate,
    rateDate: journalDate,
    precision: getCurrencyPrecision(journalCurrency),
  });
  if (!lineToJournal.ok) {
    return {
      ok: false,
      reason: 'missing_rate',
      missingRate: { fromCurrency: lineCurrency, toCurrency: journalCurrency },
    };
  }

  const journalToTarget = await convertAmount({
    amount: lineToJournal.amount,
    fromCurrency: journalCurrency,
    toCurrency: targetCurrency,
    mode: 'historical',
    rateDate: journalDate,
    precision: targetPrecision,
  });
  if (!journalToTarget.ok) {
    return {
      ok: false,
      reason: 'missing_rate',
      missingRate: { fromCurrency: journalCurrency, toCurrency: targetCurrency },
    };
  }

  return journalToTarget;
}
