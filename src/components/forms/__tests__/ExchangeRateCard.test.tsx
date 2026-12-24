import { AppConfig, Spacing } from '@/src/constants';
import { fireEvent, render, screen } from '@/src/testing/render';
import { StyleSheet, Text } from 'react-native';
import {
  ExchangeRateCard,
  type ExchangeRateCardProps,
} from '@/src/components/forms/ExchangeRateCard';
import { RATE_UNAVAILABLE, resolveFxPair, type FxPairInput } from '@/src/domain/accounting/fxPair';

const pairInput: FxPairInput = {
  sourceCurrency: 'USD',
  destCurrency: 'EUR',
  baseCurrency: 'USD',
  fetched: { sourceBaseRate: 1, destBaseRate: 0.8, isLoading: false, error: null },
  sourceAmount: 10,
};

const baseProps: ExchangeRateCardProps = {
  pair: resolveFxPair(pairInput),
  destLabel: 'Money to',
  onManualBaseRateChange: jest.fn(),
  onConvertedAmountChange: jest.fn(),
  onResetToApiRate: jest.fn(),
  testIDPrefix: 'exchange-rate',
};

function renderCard(
  overrides: Partial<ExchangeRateCardProps> = {},
  input: Partial<FxPairInput> = {},
) {
  return render(
    <ExchangeRateCard
      {...baseProps}
      pair={resolveFxPair({ ...pairInput, ...input })}
      {...overrides}
    />,
  );
}

describe('ExchangeRateCard', () => {
  it.each(['card', 'attached'] as const)(
    'renders a read-only %s preview with slots and a working refresh control',
    variant => {
      const onResetToApiRate = jest.fn();
      renderCard({
        variant,
        editableConvertedAmount: false,
        onConvertedAmountChange: undefined,
        onResetToApiRate,
        header: <Text>Currency conversion</Text>,
        footer: <Text>Preview caption</Text>,
        precision: 3,
      });

      expect(screen.getByText('Currency conversion')).toBeTruthy();
      expect(screen.getByText('Preview caption')).toBeTruthy();
      expect(screen.getByText('1 USD = 1.2500 EUR')).toBeTruthy();
      expect(screen.getByTestId('exchange-rate-converted-amount-preview')).toHaveTextContent(
        '12.500',
      );
      expect(screen.queryByTestId('exchange-rate-converted-amount-input')).toBeNull();
      expect(screen.queryByTestId('exchange-rate-converted-amount-measure')).toBeNull();
      fireEvent.press(screen.getByTestId('exchange-rate-reset-fx-rate-button'));
      expect(onResetToApiRate).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps slots visible while fetching and shows an unavailable preview as text', () => {
    const view = renderCard(
      {
        editableConvertedAmount: false,
        header: <Text>Currency conversion</Text>,
        footer: <Text>Preview caption</Text>,
      },
      {
        fetched: {
          sourceBaseRate: null,
          destBaseRate: null,
          isLoading: true,
          error: null,
        },
      },
    );

    expect(screen.getByText('Currency conversion')).toBeTruthy();
    expect(screen.getByText('Preview caption')).toBeTruthy();
    expect(screen.getByText(AppConfig.strings.transactionFlow.fetchingRate)).toBeTruthy();

    view.rerender(
      <ExchangeRateCard
        {...baseProps}
        editableConvertedAmount={false}
        pair={resolveFxPair({ ...pairInput, fetched: undefined })}
      />,
    );

    expect(screen.getByTestId('exchange-rate-converted-amount-preview')).toHaveTextContent('—');
    expect(screen.queryByTestId('exchange-rate-converted-amount-input')).toBeNull();
    expect(screen.getByTestId('exchange-rate-reset-fx-rate-button')).toBeTruthy();
  });

  it('preserves an unfinished converted draft across header and market-rate updates', () => {
    const view = renderCard();
    const input = screen.getByTestId('exchange-rate-converted-amount-input');
    fireEvent(input, 'focus');
    fireEvent.changeText(input, '99.');

    view.rerender(
      <ExchangeRateCard
        {...baseProps}
        header={<Text>Currency conversion</Text>}
        pair={resolveFxPair({
          ...pairInput,
          fetched: { sourceBaseRate: 1, destBaseRate: 0.5, isLoading: false, error: null },
        })}
      />,
    );

    expect(screen.getByTestId('exchange-rate-converted-amount-input')).toHaveProp('value', '99.');
    expect(screen.getByText('1 USD = 2.0000 EUR')).toBeTruthy();
  });

  it('shows the unavailable message instead of a rate when the pair has none', () => {
    renderCard(
      {},
      {
        fetched: {
          sourceBaseRate: null,
          destBaseRate: null,
          isLoading: false,
          error: RATE_UNAVAILABLE,
        },
      },
    );

    expect(screen.queryByText(/1 USD =/)).toBeNull();
    expect(screen.getByText(/Rate unavailable\./)).toBeTruthy();
  });

  it('offers one base rate field when both accounts use IDR and the INR quote is missing', () => {
    const onManualBaseRateChange = jest.fn();
    renderCard(
      { onManualBaseRateChange },
      {
        sourceCurrency: 'IDR',
        destCurrency: 'IDR',
        baseCurrency: 'INR',
        fetched: {
          sourceBaseRate: null,
          destBaseRate: null,
          isLoading: false,
          error: RATE_UNAVAILABLE,
        },
      },
    );
    expect(screen.getByText(RATE_UNAVAILABLE)).toBeTruthy();
    expect(screen.queryByTestId('exchange-rate-converted-amount-input')).toBeNull();
    fireEvent.changeText(screen.getByPlaceholderText('Rate'), '0.0051');
    expect(onManualBaseRateChange).toHaveBeenCalledWith('source', '0.0051');
  });

  it('renders nothing for a same-currency pair without manual input', () => {
    renderCard({}, { destCurrency: 'USD' });

    expect(screen.queryByTestId('exchange-rate-card')).toBeNull();
  });

  it('sizes the converted input from layout and resets the local draft from an accessible control', () => {
    const onConvertedAmountChange = jest.fn();
    const onResetToApiRate = jest.fn();
    renderCard({ onConvertedAmountChange, onResetToApiRate });

    const input = screen.getByTestId('exchange-rate-converted-amount-input');
    const measure = screen.getByTestId('exchange-rate-converted-amount-measure');
    const longAmount = '123456789012345.67';

    fireEvent.changeText(input, longAmount);
    fireEvent(measure, 'layout', {
      nativeEvent: { layout: { width: 156, height: 20, x: 0, y: 0 } },
    });

    expect(onConvertedAmountChange).toHaveBeenCalledWith(longAmount);
    expect(input.props.value).toBe(longAmount);
    expect(StyleSheet.flatten(input.props.style).width).toBe(156 + Spacing.xs);

    fireEvent.changeText(input, '99.99');
    const resetButton = screen.getByTestId('exchange-rate-reset-fx-rate-button');
    expect(resetButton.props.accessibilityRole).toBe('button');
    expect(resetButton.props.accessibilityLabel).toBe(
      AppConfig.strings.transactionFlow.resetToMarketRate,
    );
    fireEvent.press(resetButton);

    expect(onResetToApiRate).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('exchange-rate-converted-amount-input').props.value).toBe('12.50');
  });

  it('shows manual base-rate fields only when the pair needs them', () => {
    const onManualBaseRateChange = jest.fn();
    renderCard(
      { onManualBaseRateChange },
      {
        sourceCurrency: 'EUR',
        destCurrency: 'GBP',
        fetched: {
          sourceBaseRate: null,
          destBaseRate: null,
          isLoading: false,
          error: RATE_UNAVAILABLE,
        },
      },
    );

    fireEvent.changeText(screen.getAllByPlaceholderText('Rate')[1], '1.25');
    expect(onManualBaseRateChange).toHaveBeenCalledWith('destination', '1.25');
  });

  describe('attached variant', () => {
    const attachedInput: Partial<FxPairInput> = {
      sourceCurrency: 'INR',
      destCurrency: 'USD',
      baseCurrency: 'USD',
      fetched: { sourceBaseRate: 0.0104, destBaseRate: 1, isLoading: false, error: null },
      sourceAmount: 1,
    };

    const renderAttached = (
      overrides: Partial<ExchangeRateCardProps> = {},
      input: Partial<FxPairInput> = {},
    ) =>
      renderCard(
        { variant: 'attached', testIDPrefix: 'split-fx', ...overrides },
        { ...attachedInput, ...input },
      );

    it('renders the converted currency symbol once', () => {
      renderAttached();

      expect(screen.getAllByText('$')).toHaveLength(1);
      expect(screen.getByTestId('split-fx-card')).toBeTruthy();
    });

    it('quotes a sub-one rate in the direction that stays above one', () => {
      renderAttached();

      expect(screen.getByText('1 USD = 96.1538 INR')).toBeTruthy();
      expect(screen.queryByText('1 INR = 0.0104 USD')).toBeNull();
    });

    it('keeps the converted amount editable', () => {
      const onConvertedAmountChange = jest.fn();
      renderAttached({ onConvertedAmountChange });

      fireEvent.changeText(screen.getByTestId('split-fx-converted-amount-input'), '0.02');

      expect(onConvertedAmountChange).toHaveBeenCalledWith('0.02');
    });

    it('never renders manual base-rate fields', () => {
      renderAttached(
        {},
        {
          fetched: {
            sourceBaseRate: null,
            destBaseRate: null,
            isLoading: false,
            error: RATE_UNAVAILABLE,
          },
        },
      );

      expect(screen.getByText(RATE_UNAVAILABLE)).toBeTruthy();
      expect(screen.queryByText(AppConfig.strings.transactionFlow.resetToMarketRate)).toBeNull();
      expect(screen.getByTestId('split-fx-reset-fx-rate-button').props.accessibilityLabel).toBe(
        AppConfig.strings.transactionFlow.resetToMarketRate,
      );
      expect(screen.queryByPlaceholderText('Rate')).toBeNull();
    });
  });
});
