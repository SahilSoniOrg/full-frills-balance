import {
  AppButton,
  AppText,
  Badge,
  Icon,
  IconTile,
  ListGroup,
  ListRow,
} from '@/src/components/core';
import { ModalSurface } from '@/src/components/overlays/ModalSurface';
import { Box, Inline, Stack } from '@/src/design-system';
import type { PersonBalanceSummary } from '@/src/domain/people/personTypes';
import { View } from 'react-native';

type Props = {
  closingLines?: readonly {
    accountName: string;
    amount: number;
    currencyCode: string;
    exchangeRate?: number;
    role?: 'receivable' | 'payable';
  }[];
  repaymentAllocationCount?: number;
  visible: boolean;
  isConfirming?: boolean;
  personName: string;
  summary: PersonBalanceSummary;
  workplaceCurrency: string;
  closingResidual: number;
  forgivenAccountName: string;
  forgivenAccountType: 'Expense' | 'Income';
  blockedReason?: string;
  formatAmount?: (amount: number, currencyCode: string) => string;
  onCancel: () => void;
  onConfirm: () => void;
};

export function WeAreSettledPreviewModal({
  visible,
  isConfirming = false,
  personName,
  closingLines = [],
  repaymentAllocationCount = 0,
  summary,
  workplaceCurrency,
  closingResidual,
  forgivenAccountName,
  forgivenAccountType,
  blockedReason,
  formatAmount = (amount, currency) => `${currency} ${amount.toFixed(2)}`,
  onCancel,
  onConfirm,
}: Props) {
  return (
    <ModalSurface
      visible={visible}
      title={`Settle with ${personName}`}
      onClose={isConfirming ? () => {} : onCancel}
      position="bottomSheet"
      fixedHeight={false}
      footer={
        <Inline gap="sm" alignItems="center">
          <Box flex={1}>
            <AppButton
              variant="outline"
              onPress={onCancel}
              disabled={isConfirming}
              accessibilityLabel="Cancel"
            >
              Cancel
            </AppButton>
          </Box>
          <Box flex={1}>
            <AppButton
              variant="primary"
              onPress={onConfirm}
              disabled={Boolean(blockedReason) || isConfirming}
              loading={isConfirming}
              accessibilityLabel="Confirm"
            >
              Confirm
            </AppButton>
          </Box>
        </Inline>
      }
    >
      <Stack gap="lg">
        {summary.currencies.length > 0 ? (
          <ListGroup header="OPEN BALANCES BY CURRENCY">
            {summary.currencies.map(b => (
              <ListRow
                key={b.currencyCode}
                leading={<IconTile icon={Icon.Bank} tint="primary" />}
                title={
                  <AppText
                    variant="body"
                    color={b.net > 0 ? 'income' : b.net < 0 ? 'expense' : 'text'}
                  >
                    {b.currencyCode} Net: {formatAmount(b.net, b.currencyCode)}
                  </AppText>
                }
                subtitle={
                  <AppText variant="caption" color="secondary">
                    <AppText variant="caption" color="income">
                      {personName} owes you: {formatAmount(b.owedToYou, b.currencyCode)}
                    </AppText>
                    {' · '}
                    <AppText variant="caption" color="expense">
                      You owe {personName}: {formatAmount(b.youOwe, b.currencyCode)}
                    </AppText>
                  </AppText>
                }
                wrap
              />
            ))}
          </ListGroup>
        ) : null}

        {summary.convertedNet?.isInformational ? (
          <Inline gap="xs" alignItems="center">
            <Badge size="sm">
              Est. net ~
              {formatAmount(summary.convertedNet.amount, summary.convertedNet.currencyCode)}{' '}
              (informational)
            </Badge>
          </Inline>
        ) : null}

        {repaymentAllocationCount > 0 ? (
          <AppText variant="caption" color="secondary">
            Existing repayments will be applied to outstanding items before closing balances.
          </AppText>
        ) : null}

        {!blockedReason && closingLines.length > 0 ? (
          <ListGroup header="CLOSING ADJUSTMENT">
            {closingLines.map((line, index) => (
              <ListRow
                key={`${line.accountName}-${index}`}
                title={line.accountName}
                subtitle={
                  <AppText
                    variant="caption"
                    color={
                      line.role === 'receivable'
                        ? 'income'
                        : line.role === 'payable'
                          ? 'expense'
                          : 'secondary'
                    }
                  >
                    {formatAmount(line.amount, line.currencyCode)}
                    {line.exchangeRate ? ` · Rate ${line.exchangeRate}` : ''}
                  </AppText>
                }
              />
            ))}
            {closingResidual > 0 ? (
              <ListRow
                leading={
                  <IconTile
                    icon={forgivenAccountType === 'Income' ? Icon.ArrowUp : Icon.ArrowDown}
                    tint={forgivenAccountType === 'Income' ? 'income' : 'expense'}
                  />
                }
                title={`Closing residual (${workplaceCurrency})`}
                subtitle={`${formatAmount(closingResidual, workplaceCurrency)} written off to ${forgivenAccountName}`}
                wrap
              />
            ) : null}
          </ListGroup>
        ) : null}

        {blockedReason ? (
          <View accessibilityRole="alert">
            <Badge variant="warning" size="md">
              {blockedReason}
            </Badge>
          </View>
        ) : (
          <AppText variant="caption" color="secondary">
            Zeroes open receivable/payable items in your ledger and writes off any rounding or
            forgiven balance to {forgivenAccountName}.
          </AppText>
        )}
      </Stack>
    </ModalSurface>
  );
}
