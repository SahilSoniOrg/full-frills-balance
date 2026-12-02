import { useTheme } from '@/src/hooks/use-theme';
import { useAppStrings } from '@/src/hooks/useCopyTone';
import { MetricHeroCard } from './MetricHeroCard';

interface NetWorthCardProps {
  netWorth: number;
  totalAssets: number;
  totalLiabilities: number;
  currencyCode: string;
  isLoading?: boolean;
}

export const NetWorthCard = ({
  netWorth,
  totalAssets,
  totalLiabilities,
  currencyCode,
  isLoading = false,
}: NetWorthCardProps) => {
  const { theme } = useTheme();
  const strings = useAppStrings();

  return (
    <MetricHeroCard
      title="Net Worth"
      amount={netWorth}
      currencyCode={currencyCode}
      isLoading={isLoading}
      left={{
        dotColor: theme.asset,
        label: strings.accounts.sections.assets,
        amount: totalAssets,
        moneyColor: 'asset',
      }}
      right={{
        dotColor: theme.liability,
        label: strings.accounts.sections.liabilities,
        amount: totalLiabilities,
        moneyColor: 'liability',
      }}
    />
  );
};
