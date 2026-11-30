import { FitText } from '@/src/components/shared/FitText';
import { AppText, PressScaleTouchable } from '@/src/components/core';
import { ModalActions } from '@/src/components/overlays/ModalActions';
import { ModalSurface } from '@/src/components/overlays/ModalSurface';
import { BorderWidth, Shape, Size, Spacing, Typography } from '@/src/constants';
import { useTheme } from '@/src/hooks/use-theme';
import {
  evaluateCalculatorExpression,
  formatRationalToCurrency,
} from '@/src/components/overlays/amountExpression';
import { triggerHaptic } from '@/src/design-system/haptics';
import { useEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

const RESULT_FONT_SIZE = Typography.sizes.hero + Spacing.sm;
const RESULT_LINE_HEIGHT = Typography.sizes.hero + Spacing.xxxl;

type CalculatorKeyType = 'utility' | 'digit' | 'decimal' | 'operator' | 'backspace' | 'equals';

type CalculatorKey = {
  label: string;
  value: string;
  type: CalculatorKeyType;
};

interface AmountCalculatorSheetProps {
  visible: boolean;
  currencySymbol: string;
  precision: number;
  /** Accepts a negative result, e.g. an overpaid credit card balance. */
  allowNegative?: boolean;
  onClose: () => void;
  onDone: (amount: string) => void;
  onDismiss?: () => void;
}

const rows: CalculatorKey[][] = [
  [
    { label: 'AC', value: 'AC', type: 'utility' },
    { label: 'C', value: 'C', type: 'utility' },
    { label: '⌫', value: 'backspace', type: 'backspace' },
    { label: '÷', value: '/', type: 'operator' },
  ],
  [
    { label: '7', value: '7', type: 'digit' },
    { label: '8', value: '8', type: 'digit' },
    { label: '9', value: '9', type: 'digit' },
    { label: '×', value: '*', type: 'operator' },
  ],
  [
    { label: '4', value: '4', type: 'digit' },
    { label: '5', value: '5', type: 'digit' },
    { label: '6', value: '6', type: 'digit' },
    { label: '−', value: '-', type: 'operator' },
  ],
  [
    { label: '1', value: '1', type: 'digit' },
    { label: '2', value: '2', type: 'digit' },
    { label: '3', value: '3', type: 'digit' },
    { label: '+', value: '+', type: 'operator' },
  ],
  [
    { label: '.', value: '.', type: 'decimal' },
    { label: '0', value: '0', type: 'digit' },
    { label: '00', value: '00', type: 'digit' },
    { label: '=', value: '=', type: 'equals' },
  ],
];

function isOperator(value: string): boolean {
  return value === '+' || value === '-' || value === '*' || value === '/';
}

function currentOperand(expression: string): string {
  return expression.split(/[+\-*/]/).at(-1) ?? '';
}

function displayExpression(expression: string): string {
  return expression
    .replace(/\s+/g, '')
    .replace(/\*/g, ' × ')
    .replace(/\//g, ' ÷ ')
    .replace(/-/g, ' − ')
    .replace(/\+/g, ' + ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeTypedExpression(value: string): string {
  const normalized = value
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/[^0-9.+*/\-]/g, '');
  return normalized.replace(/(^|[+\-*/])0+(?=\d)/g, '$1');
}

function zeroForPrecision(precision: number): string {
  return formatRationalToCurrency({ numerator: 0n, denominator: 1n }, precision);
}

export function AmountCalculatorSheet({
  visible,
  currencySymbol,
  precision,
  allowNegative = false,
  onClose,
  onDone,
  onDismiss,
}: AmountCalculatorSheetProps) {
  const { theme, themeMode, fonts } = useTheme();
  const expressionInputRef = useRef<TextInput>(null);
  const [expression, setExpression] = useState('');
  const [detailsExpanded, setDetailsExpanded] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const focusTimer = setTimeout(() => expressionInputRef.current?.focus(), 100);
    return () => clearTimeout(focusTimer);
  }, [visible]);

  const evaluation = useMemo(
    () => evaluateCalculatorExpression(expression, precision, { allowNegative }),
    [expression, precision, allowNegative],
  );
  const hasUserInput = expression.length > 0;
  const resultDisplay =
    evaluation.formattedValue ?? (hasUserInput ? '—' : zeroForPrecision(precision));
  const detailsAvailable = Boolean(evaluation.detailedValue);
  const showError = Boolean(evaluation.errorMessage && hasUserInput);
  const resultColor = evaluation.error === 'NEGATIVE_RESULT' ? theme.error : theme.primary;

  const editExpression = (update: SetStateAction<string>) => {
    setExpression(update);
    setDetailsExpanded(false);
  };

  const setExpressionFromInput = (value: string) => {
    editExpression(normalizeTypedExpression(value));
  };

  const appendDigit = (value: string) => {
    editExpression(current => {
      const operand = currentOperand(current);
      const hasDecimal = operand.includes('.');
      const fractionalDigits = operand.split('.')[1]?.length ?? 0;
      const nextDigits = value === '00' ? 2 : 1;
      if (hasDecimal && fractionalDigits + nextDigits > precision) return current;
      if (!hasDecimal && operand === '0') {
        if (value === '00') return current;
        return `${current.slice(0, -1)}${value}`;
      }
      if (!current && value === '00') return '0';
      return `${current}${value}`;
    });
  };

  const appendDecimal = () => {
    if (precision === 0) return;
    editExpression(current => {
      const operand = currentOperand(current);
      if (operand.includes('.')) return current;
      return `${current}${operand ? '.' : '0.'}`;
    });
  };

  const appendOperator = (operator: string) => {
    editExpression(current => {
      if (!current) return current;
      if (isOperator(current.at(-1) ?? '')) {
        return `${current.slice(0, -1)}${operator}`;
      }
      return `${current}${operator}`;
    });
  };

  const clearCurrentOperand = () => {
    editExpression(current => {
      if (!current || isOperator(current.at(-1) ?? '')) return current;
      const operatorIndex = Math.max(
        current.lastIndexOf('+'),
        current.lastIndexOf('-'),
        current.lastIndexOf('*'),
        current.lastIndexOf('/'),
      );
      return current.slice(0, operatorIndex + 1);
    });
  };

  const backspace = () => {
    editExpression(current => (current ? current.slice(0, -1) : current));
  };

  const resetCalculator = () => {
    editExpression('');
  };

  const handleClose = () => {
    resetCalculator();
    onClose();
  };

  const handleDismiss = () => {
    resetCalculator();
    onDismiss?.();
  };

  const handleEquals = () => {
    if (!evaluation.canSubmit || !evaluation.formattedValue) return;
    editExpression(evaluation.formattedValue);
  };

  const handleDone = () => {
    if (!evaluation.canSubmit || !evaluation.formattedValue) return;
    resetCalculator();
    onDone(evaluation.formattedValue);
  };

  const handleKey = (key: CalculatorKey) => {
    void triggerHaptic('light');
    switch (key.type) {
      case 'digit':
        appendDigit(key.value);
        break;
      case 'decimal':
        appendDecimal();
        break;
      case 'operator':
        appendOperator(key.value);
        break;
      case 'backspace':
        backspace();
        break;
      case 'utility':
        if (key.value === 'AC') {
          resetCalculator();
        } else {
          clearCurrentOperand();
        }
        break;
      case 'equals':
        handleEquals();
        break;
    }
  };

  return (
    <ModalSurface
      visible={visible}
      title="Enter amount"
      onClose={handleClose}
      position="bottomSheet"
      fixedHeight={false}
      scrollable={false}
      accessibilityCloseLabel="Close amount calculator"
      closeTestID="amount-calculator-close"
      onDismiss={handleDismiss}
      footer={
        <ModalActions
          actions={[
            {
              label: 'Done',
              onPress: handleDone,
              disabled: !evaluation.canSubmit,
              accessibilityLabel: 'Done',
              testID: 'amount-calculator-done',
            },
          ]}
        />
      }
    >
      <View style={styles.display} testID="amount-calculator-display">
        <TextInput
          ref={expressionInputRef}
          value={displayExpression(expression)}
          onChangeText={setExpressionFromInput}
          showSoftInputOnFocus={false}
          keyboardAppearance={themeMode}
          caretHidden
          contextMenuHidden
          placeholder="Enter amount"
          placeholderTextColor={theme.textTertiary}
          style={[
            styles.expression,
            {
              color: theme.textSecondary,
              fontFamily: (fonts.numeric ?? fonts).regular,
              fontVariant: ['tabular-nums', 'lining-nums'],
            },
          ]}
          numberOfLines={1}
          textAlign="right"
          accessibilityLabel={`Expression${expression ? ` ${displayExpression(expression)}` : ''}`}
          testID="amount-calculator-expression"
        />

        <View style={styles.resultRow}>
          <AppText
            variant="heading"
            weight="bold"
            style={[styles.currencyPrefix, { color: resultColor }]}
            accessible={false}
          >
            {currencySymbol}
          </AppText>
          <FitText
            variant="hero"
            fontRole="numeric"
            tabular
            weight="semibold"
            align="right"
            hug
            maxFontSize={RESULT_FONT_SIZE}
            minFontSize={Math.round(RESULT_FONT_SIZE * 0.45)}
            lineHeightRatio={RESULT_LINE_HEIGHT / RESULT_FONT_SIZE}
            style={[styles.resultAmount, { color: resultColor }]}
            accessibilityLabel={`Calculated amount ${currencySymbol}${resultDisplay}`}
          >
            {resultDisplay}
          </FitText>
        </View>

        {showError && (
          <AppText
            variant="caption"
            align="right"
            style={{ color: theme.error, marginTop: Spacing.xs }}
            testID="amount-calculator-error"
          >
            {evaluation.errorMessage}
          </AppText>
        )}

        {detailsAvailable && (
          <>
            <PressScaleTouchable
              onPress={() => setDetailsExpanded(current => !current)}
              style={styles.detailsToggle}
              accessibilityRole="button"
              accessibilityLabel={
                detailsExpanded ? 'Hide calculation details' : 'Calculation details'
              }
              testID="amount-calculator-details-toggle"
            >
              <AppText variant="caption" weight="semibold" style={{ color: theme.primary }}>
                {detailsExpanded ? 'Hide details' : 'Calculation details'}
              </AppText>
            </PressScaleTouchable>

            {detailsExpanded && (
              <View
                style={[styles.detailsPanel, { backgroundColor: theme.surfaceSecondary }]}
                testID="amount-calculator-details"
              >
                <AppText variant="caption" color="secondary">
                  Expression
                </AppText>
                <AppText variant="body" weight="semibold" align="right">
                  {displayExpression(expression)}
                </AppText>
                <AppText variant="caption" color="secondary">
                  Detailed result
                </AppText>
                <AppText variant="body" weight="semibold" align="right">
                  {evaluation.detailedValue}
                </AppText>
                <AppText variant="caption" color="secondary">
                  Amount on submission
                </AppText>
                <AppText variant="body" weight="semibold" align="right">
                  {currencySymbol}
                  {evaluation.formattedValue}
                </AppText>
              </View>
            )}
          </>
        )}
      </View>

      <View style={styles.keypad}>
        {rows.map((row, rowIndex) => (
          <View style={styles.keyRow} key={`calculator-row-${rowIndex}`}>
            {row.map(key => {
              const isEquals = key.type === 'equals';
              const isOperatorKey = key.type === 'operator';
              const isDisabled =
                (key.type === 'decimal' && precision === 0) || (isEquals && !evaluation.canSubmit);
              const backgroundColor = isDisabled
                ? theme.surfaceSecondary
                : isEquals || isOperatorKey
                  ? theme.primaryLight
                  : theme.surfaceSecondary;
              const textColor = isDisabled
                ? theme.textTertiary
                : isEquals || isOperatorKey
                  ? theme.onPrimaryLight
                  : theme.text;
              const testID = isEquals
                ? 'amount-calculator-equals'
                : `amount-calculator-key-${key.value}`;

              return (
                <PressScaleTouchable
                  key={`${key.type}-${key.value}`}
                  onPress={() => handleKey(key)}
                  disabled={isDisabled}
                  style={styles.keyTouchable}
                  surfaceStyle={[
                    styles.key,
                    { backgroundColor },
                    isDisabled && { borderColor: theme.border, borderWidth: BorderWidth.thin },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={key.label}
                  accessibilityState={{ disabled: isDisabled }}
                  testID={testID}
                >
                  <AppText
                    variant="subheading"
                    weight="bold"
                    style={[styles.keyLabel, { color: textColor }]}
                  >
                    {key.label}
                  </AppText>
                </PressScaleTouchable>
              );
            })}
          </View>
        ))}
      </View>
    </ModalSurface>
  );
}

const styles = StyleSheet.create({
  display: {
    minHeight: Size.calculatorPreview,
    justifyContent: 'flex-end',
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.xs,
    borderRadius: Shape.radius.xl,
  },
  expression: {
    minHeight: Size.buttonMd,
    width: '100%',
    paddingHorizontal: Spacing.xs,
    paddingVertical: 0,
    fontSize: Typography.sizes.lg,
    fontVariant: ['tabular-nums'],
    outlineStyle: 'solid',
    outlineWidth: 0,
  },
  resultRow: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'baseline',
    paddingTop: Spacing.xs,
  },
  resultAmount: {
    flexShrink: 1,
    includeFontPadding: true,
    textAlign: 'right',
  },
  currencyPrefix: {
    fontSize: Typography.sizes.lg,
    lineHeight: Typography.sizes.lg,
    marginRight: Spacing.xs,
  },
  detailsToggle: {
    alignSelf: 'flex-end',
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.xs,
  },
  detailsPanel: {
    gap: Spacing.xs,
    padding: Spacing.md,
    borderRadius: Shape.radius.xl,
  },
  keypad: {
    gap: Spacing.sm,
  },
  keyRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  keyTouchable: {
    flex: 1,
  },
  key: {
    minHeight: Size.buttonLg,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Shape.radius.xl,
  },
  keyLabel: {
    fontSize: Typography.sizes.xxl,
    lineHeight: Typography.sizes.xxl + Spacing.xs,
  },
});
