import { Typography, AppConfig, Opacity } from '@/src/constants';
import { LIST_SELECTION_LONG_PRESS_MS } from '@/src/constants/gesture-constants';
import { View } from 'react-native';
import { useMoneyFormat } from '@/src/components/shared/moneyFormat';
import { MoneyText } from '@/src/components/shared/MoneyText';
import {
  AppIcon,
  AppText,
  Badge,
  Icon,
  type IconName,
  PressScaleTouchable,
} from '@/src/components/core';
import { SelectionIndicator } from '@/src/components/shared/SelectionIndicator';
import { Stack, Inline } from '@/src/design-system';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { useTheme } from '@/src/hooks/use-theme';
import { formatDate } from '@/src/utils/dateFormatting';
import { JournalDisplayType } from '@/src/types/enums';
import { getVariantColors, type ComponentVariant } from '@/src/design-system/variants';

export interface PlannedPaymentHistoryCardProps {
  testID: string;
  journalAmount: number;
  /** Journal flow; income amounts render green and expense amounts red, as elsewhere. */
  displayType?: JournalDisplayType | string;
  currencyCode: string;
  journalDate: number | Date;
  journalTitle: string;
  plannedTitle: string;
  plannedAmount: number;
  plannedCurrencyCode: string;
  presentation: {
    label: string;
    subtitle: string;
    color: ComponentVariant;
    dotIcon: IconName;
    isSkipped: boolean;
    /** Not posted yet: neutral amount and an outlined "Not posted yet" pill. */
    isPending?: boolean;
    differenceAmount?: number;
    differenceCurrencyCode?: string;
    differenceDirection?: 'more' | 'less';
    expectedAmount?: number;
    expectedCurrencyCode?: string;
  };
  isSelected?: boolean;
  isSelectionModeActive?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
}

export function PlannedPaymentHistoryCard({
  testID,
  journalAmount,
  displayType,
  currencyCode,
  journalDate,
  journalTitle,
  plannedTitle,
  presentation,
  isSelected,
  isSelectionModeActive,
  onPress,
  onLongPress,
}: PlannedPaymentHistoryCardProps) {
  useCopyTone();
  const copy = AppConfig.strings.plannedDetailRedesign;
  const { theme } = useTheme();
  const formatMoney = useMoneyFormat();
  const date = formatDate(journalDate);
  const formattedAmount = presentation.isSkipped ? '—' : formatMoney(journalAmount, currencyCode);
  const expectedAmount = presentation.expectedAmount;
  const expectedCurrencyCode = presentation.expectedCurrencyCode;
  const subtitle =
    presentation.differenceAmount != null && presentation.differenceCurrencyCode
      ? presentation.differenceDirection === 'more'
        ? copy.paidMore(
            formatMoney(presentation.differenceAmount, presentation.differenceCurrencyCode),
          )
        : copy.paidLess(
            formatMoney(presentation.differenceAmount, presentation.differenceCurrencyCode),
          )
      : expectedAmount != null && expectedCurrencyCode
        ? `${presentation.subtitle} · ${copy.usualAmount} ${formatMoney(expectedAmount, expectedCurrencyCode)}`
        : presentation.subtitle;
  const isPending = !!presentation.isPending;
  // Only posted money is income/expense; pending rows stay neutral so they never read as moved.
  const amountColor: ComponentVariant = isPending
    ? 'secondary'
    : displayType === JournalDisplayType.INCOME
      ? 'income'
      : displayType === JournalDisplayType.EXPENSE
        ? 'expense'
        : 'text';
  const titleChanged = journalTitle !== plannedTitle;
  const paidAmountWarning = presentation.label === copy.paid && presentation.color === 'warning';

  const content = (
    <Inline
      align="center"
      gap="sm"
      flexWrap="wrap"
      paddingHorizontal="md"
      paddingVertical="sm"
      style={{ minHeight: 64 }}
    >
      <View
        accessible={false}
        style={{
          width: 22,
          height: 22,
          borderRadius: 11,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: isPending ? 'transparent' : theme.surfaceSecondary,
          borderWidth: isPending ? 1 : 0,
          borderStyle: 'dashed',
          borderColor: theme.textSecondary,
        }}
      >
        {isSelectionModeActive ? (
          <SelectionIndicator selected={!!isSelected} size={22} />
        ) : (
          <AppIcon
            name={presentation.dotIcon}
            size={14}
            color={
              getVariantColors(
                theme,
                () => theme.text,
                paidAmountWarning ? 'secondary' : presentation.color,
              ).main
            }
          />
        )}
      </View>
      <Stack flexGrow={1} flexShrink={1} flexBasis={120} gap="xs" style={{ minWidth: 0 }}>
        <AppText
          variant="body"
          weight={isPending ? 'medium' : 'semibold'}
          color={isPending ? 'secondary' : paidAmountWarning ? 'text' : presentation.color}
        >
          {date}
        </AppText>
        {isPending ? (
          <Badge
            size="sm"
            icon={Icon.Clock}
            backgroundColor="transparent"
            textColor={theme.textSecondary}
            testID={`${testID}-pending`}
            style={{
              alignSelf: 'flex-start',
              borderWidth: 1,
              borderStyle: 'dashed',
              borderColor: theme.textSecondary,
            }}
          >
            {copy.notPosted}
          </Badge>
        ) : (
          <AppText
            variant="caption"
            color={paidAmountWarning || presentation.color === 'warning' ? 'warning' : 'secondary'}
          >
            {subtitle}
          </AppText>
        )}
      </Stack>
      {presentation.isSkipped ? (
        <AppText variant="body" color="secondary">
          —
        </AppText>
      ) : (
        <MoneyText
          amount={journalAmount}
          currencyCode={currencyCode}
          variant="body"
          weight={isPending ? 'regular' : 'semibold'}
          color={amountColor}
          align="right"
          fit={{
            maxFontSize: Typography.roles.body.fontSize,
            minFontSize: Typography.sizes.xs - 1,
            lineHeightRatio: Typography.roles.body.lineHeight / Typography.roles.body.fontSize,
            hug: true,
            containerStyle: { marginLeft: 'auto' },
          }}
        />
      )}
    </Inline>
  );

  return (
    <PressScaleTouchable
      pressScale="subtle"
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={LIST_SELECTION_LONG_PRESS_MS}
      activeOpacity={Opacity.heavy}
      accessibilityRole="button"
      accessibilityLabel={
        titleChanged
          ? `${copy.historyRowLabel(date, presentation.label, formattedAmount)}, ${journalTitle}`
          : copy.historyRowLabel(date, presentation.label, formattedAmount)
      }
      testID={testID}
      accessibilityState={isSelectionModeActive ? { selected: !!isSelected } : undefined}
      style={isSelected ? { backgroundColor: theme.surfaceSecondary } : undefined}
    >
      {content}
    </PressScaleTouchable>
  );
}
