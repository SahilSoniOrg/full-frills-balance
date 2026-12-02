import { AppConfig } from '@/src/constants/app-config';
import { PlannedPaymentInterval } from '@/src/types/enums';

const strings = AppConfig.strings.plannedPayments;

const UNITS: Record<PlannedPaymentInterval, { long: string; short: string }> = {
  [PlannedPaymentInterval.DAILY]: { long: 'day', short: 'day' },
  [PlannedPaymentInterval.WEEKLY]: { long: 'week', short: 'wk' },
  [PlannedPaymentInterval.MONTHLY]: { long: 'month', short: 'mo' },
  [PlannedPaymentInterval.YEARLY]: { long: 'year', short: 'yr' },
};

function singleUnitLabel(intervalType: PlannedPaymentInterval): string {
  switch (intervalType) {
    case PlannedPaymentInterval.DAILY:
      return strings.everyDay;
    case PlannedPaymentInterval.WEEKLY:
      return strings.everyWeek;
    case PlannedPaymentInterval.YEARLY:
      return strings.everyYear;
    case PlannedPaymentInterval.MONTHLY:
    default:
      return strings.everyMonth;
  }
}

/** `long` reads "Monthly" / "Every 2 months"; `short` is the compact list form "1 mo" / "2 wk". */
export function formatRecurrence(
  { intervalType = 'MONTHLY', intervalN = 1 }: { intervalType?: string; intervalN?: number },
  style: 'long' | 'short' = 'long',
): string {
  const unit =
    UNITS[intervalType as PlannedPaymentInterval] ?? UNITS[PlannedPaymentInterval.MONTHLY];
  const count = intervalN || 1;
  if (style === 'short') {
    return `${count} ${unit.short === 'day' && count !== 1 ? 'days' : unit.short}`;
  }
  return count === 1
    ? singleUnitLabel(intervalType as PlannedPaymentInterval)
    : strings.everyN(count, unit.long);
}
