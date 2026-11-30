import { MoneyText } from '@/src/components/shared/MoneyText';
import {
  flowSignForAmount,
  signColorKey,
  signPrefix,
} from '@/src/domain/accounting/presentationPolicy';
import { useTheme } from '@/src/hooks/use-theme';

type ListSectionAmountProps = {
  amount: number;
  currencyCode: string;
} & (
  | { kind: 'netFlow' }
  | { kind: 'outgoing'; secondaryCurrency?: boolean }
  | { kind: 'accountTotal'; color: string }
);

export function ListSectionAmount(props: ListSectionAmountProps) {
  const { theme } = useTheme();
  const { amount, currencyCode } = props;

  if (props.kind === 'accountTotal') {
    return (
      <MoneyText
        amount={amount}
        currencyCode={currencyCode}
        formatStyle="short"
        variant="body"
        weight="bold"
        style={{ color: props.color }}
      />
    );
  }

  const isNetFlow = props.kind === 'netFlow';
  // Outgoing subtotals are stored as positive magnitudes.
  const sign = flowSignForAmount(isNetFlow ? amount : -amount);

  return (
    <MoneyText
      amount={isNetFlow ? Math.abs(amount) : amount}
      currencyCode={currencyCode}
      formatStyle={isNetFlow ? undefined : 'compact'}
      prefix={isNetFlow ? signPrefix(sign) : undefined}
      variant={isNetFlow || props.secondaryCurrency ? 'caption' : 'bodySmall'}
      style={{ color: theme[signColorKey(sign)] }}
    />
  );
}
