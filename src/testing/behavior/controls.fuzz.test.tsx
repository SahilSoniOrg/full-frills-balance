import { AppButton } from '@/src/components/core/AppButton';
import { AppInput } from '@/src/components/core/AppInput';
import { AppInputField } from '@/src/components/core/AppInputField';
import { AppSegmentedControl } from '@/src/components/core/AppSegmentedControl';
import { AppTabs } from '@/src/components/core/AppTabs';
import { AppText } from '@/src/components/core/AppText';
import { AppToggle } from '@/src/components/core/AppToggle';
import { ErrorBoundary } from '@/src/components/core/ErrorBoundary';
import { InlineSearchField } from '@/src/components/core/InlineSearchField';
import { ListRow } from '@/src/components/core/ListRow';
import { SearchField } from '@/src/components/core/SearchField';
import { SwipeToRemove } from '@/src/components/core/SwipeToRemove';
import { ConfirmDialog } from '@/src/components/overlays/ConfirmDialog';
import { act, fireEvent, render } from '@/src/testing/render';
import { useState } from 'react';
import { View } from 'react-native';
import { fuzzInputControl, fuzzSelectionControl, fuzzToggleControl } from './componentFuzz';
import { explore } from './explore';
import { withLeakGuard } from './leakGuard';

describe('Interactive selection, toggle, input & dialog fuzzing', () => {
  it('fuzzes AppToggle and ListRow.Toggle across enabled/disabled states without leaks', async () => {
    await fuzzToggleControl({
      name: 'AppToggle',
      states: [{ disabled: false }, { disabled: true }],
      render: (value, state, onToggle) => (
        <AppToggle
          value={value}
          disabled={state.disabled}
          accessibilityLabel="Auto sync"
          onValueChange={onToggle}
        />
      ),
      getElement: ui => ui.getByRole('switch', { name: 'Auto sync' }),
      isEnabled: state => !state.disabled,
    });

    await fuzzToggleControl({
      name: 'ListRow.Toggle',
      states: [{ disabled: false }, { disabled: true }],
      render: (value, state, onToggle) => (
        <ListRow
          title="Include archived"
          disabled={state.disabled}
          accessibilityLabel="Include archived"
          trailing={<ListRow.Toggle value={value} onValueChange={onToggle} />}
        />
      ),
      getElement: ui => ui.getByRole('switch', { name: 'Include archived' }),
      isEnabled: state => !state.disabled,
    });
  }, 60000);

  it('fuzzes AppSegmentedControl and AppTabs across rapid option switches and disabled options', async () => {
    await fuzzSelectionControl({
      name: 'AppSegmentedControl',
      options: ['expense', 'income', 'transfer'] as const,
      render: ({ value, disabled, disabledOptions, onChange }) => (
        <AppSegmentedControl
          value={value}
          disabled={disabled}
          disabledOptions={[...disabledOptions]}
          onChange={onChange}
          options={[
            { id: 'expense', label: 'Expense' },
            { id: 'income', label: 'Income' },
            { id: 'transfer', label: 'Transfer' },
          ]}
        />
      ),
      getOptionElement: (ui, option) => {
        const labels = { expense: 'Expense', income: 'Income', transfer: 'Transfer' } as const;
        return ui.getByRole('tab', { name: labels[option] });
      },
    });

    await withLeakGuard(async () => {
      let current: 'overview' | 'ledger' | 'reports' = 'overview';
      let calls = 0;
      const onChange = jest.fn((next: 'overview' | 'ledger' | 'reports') => {
        current = next;
      });
      const options = [
        { id: 'overview' as const, label: 'Overview' },
        { id: 'ledger' as const, label: 'Ledger', badge: 4 },
        { id: 'reports' as const, label: 'Reports' },
      ];
      const ui = render(<AppTabs options={options} value={current} onChange={onChange} />);
      try {
        await explore(
          pick => ({ target: pick(['overview', 'ledger', 'reports'] as const) }),
          ({ target }) => {
            const wasSame = current === target;
            const labels = { overview: 'Overview', ledger: 'Ledger', reports: 'Reports' } as const;
            fireEvent.press(ui.getByRole('tab', { name: labels[target] }));
            if (!wasSame) {
              calls++;
              ui.rerender(<AppTabs options={options} value={current} onChange={onChange} />);
            }
            expect(onChange).toHaveBeenCalledTimes(calls);
          },
        );
      } finally {
        ui.unmount();
      }
    });
  }, 60000);

  it('fuzzes SearchField, InlineSearchField, AppInput, and AppInputField across edge strings without leaks', async () => {
    await fuzzInputControl({
      name: 'SearchField',
      render: ({ value, onChangeText }) => (
        <SearchField
          value={value}
          onChangeText={onChangeText}
          placeholder="Search entries"
          accessibilityLabel="Search entries"
          clearAccessibilityLabel="Clear search"
        />
      ),
      getInput: ui => ui.getByLabelText('Search entries'),
      getClearButton: ui => ui.queryByRole('button', { name: 'Clear search' }),
    });

    await fuzzInputControl({
      name: 'AppInput',
      render: ({ value, onChangeText }) => (
        <AppInput
          label="Account name"
          value={value}
          onChangeText={onChangeText}
          accessibilityLabel="Account name input"
          error={value.trim() === '' ? 'Required' : undefined}
        />
      ),
      getInput: ui => ui.getByLabelText('Account name input'),
    });

    await fuzzInputControl({
      name: 'AppInputField',
      render: ({ value, onChangeText }) => (
        <AppInputField
          variant="hero"
          keyboardType="decimal-pad"
          value={value}
          onChangeText={onChangeText}
          accessibilityLabel="Amount field"
        />
      ),
      getInput: ui => ui.getByLabelText('Amount field'),
    });

    await withLeakGuard(async () => {
      function Harness() {
        const [query, setQuery] = useState('');
        return (
          <InlineSearchField
            value={query}
            onChangeText={setQuery}
            placeholder="Filter accounts"
            autoFocus={false}
          />
        );
      }
      const ui = render(<Harness />);
      try {
        await explore(
          (pick, _step, rng) => ({
            action: pick(['expand', 'type', 'clear', 'collapse'] as const),
            text: rng.string(1, 16),
          }),
          ({ action, text }) => {
            const collapsed = ui.queryByRole('search', { name: 'Filter accounts' });
            if (action === 'expand' && collapsed) {
              fireEvent.press(collapsed);
              return;
            }
            const input = ui.queryByPlaceholderText('Filter accounts');
            if (!input) return;
            if (action === 'type') {
              fireEvent.changeText(input, text);
            } else if (action === 'clear') {
              const clearBtn = ui.queryByRole('button', { name: 'Clear search' });
              if (clearBtn) fireEvent.press(clearBtn);
            } else if (action === 'collapse') {
              const clearBtn = ui.queryByRole('button', { name: 'Clear search' });
              if (clearBtn) fireEvent.press(clearBtn);
              const collapseBtn = ui.queryByRole('button', { name: 'Collapse search' });
              if (collapseBtn) fireEvent.press(collapseBtn);
            }
          },
        );
      } finally {
        ui.unmount();
      }
    });
  }, 60000);

  it('fuzzes ConfirmDialog confirmation phrase gate and visibility transitions without leaks', async () => {
    await withLeakGuard(async () => {
      const onConfirm = jest.fn();
      const onClose = jest.fn();
      let confirmCount = 0;

      const ui = render(
        <ConfirmDialog
          visible
          title="Delete Workspace"
          onClose={onClose}
          requiredConfirmationValue="DELETE"
          primaryAction={{ label: 'Delete', onPress: onConfirm, variant: 'destructive' }}
          secondaryAction={{ label: 'Cancel', onPress: onClose }}
        />,
      );

      try {
        await explore(
          (pick, step) => ({
            visible: step < 2 ? true : pick([true, true, false]),
            phrase: pick(['', 'delete', 'DELETE ', ' DELETE', 'WRONG', 'DELETE']),
            pressPrimary: pick([true, false]),
          }),
          async ({ visible, phrase, pressPrimary }) => {
            ui.rerender(
              <ConfirmDialog
                visible={visible}
                title="Delete Workspace"
                onClose={onClose}
                requiredConfirmationValue="DELETE"
                primaryAction={{ label: 'Delete', onPress: onConfirm, variant: 'destructive' }}
                secondaryAction={{ label: 'Cancel', onPress: onClose }}
              />,
            );
            if (!visible) {
              await act(async () => {
                await new Promise(resolve => setTimeout(resolve, 1));
              });
              return;
            }
            const input = ui.getByTestId('confirmation-value-input');
            fireEvent.changeText(input, phrase);
            if (pressPrimary) {
              const button = ui.getByTestId('confirmation-primary-action');
              fireEvent.press(button);
              if (phrase.trim() === 'DELETE') confirmCount++;
              expect(onConfirm).toHaveBeenCalledTimes(confirmCount);
            }
          },
        );
      } finally {
        ui.unmount();
      }
    });
  }, 60000);

  it('fuzzes ErrorBoundary recovery and SwipeToRemove container interactions without leaks', async () => {
    await withLeakGuard(
      async () => {
        function MaybeBomb({ shouldThrow }: { shouldThrow: boolean }) {
          if (shouldThrow) throw new Error('fuzz-boom');
          return <AppText>Healthy child</AppText>;
        }

        let shouldThrow = false;
        const ui = render(
          <ErrorBoundary>
            <MaybeBomb shouldThrow={shouldThrow} />
          </ErrorBoundary>,
        );

        try {
          await explore(
            pick => ({ triggerError: pick([true, false]) }),
            ({ triggerError }) => {
              if (triggerError && !shouldThrow) {
                shouldThrow = true;
                ui.rerender(
                  <ErrorBoundary>
                    <MaybeBomb shouldThrow />
                  </ErrorBoundary>,
                );
                expect(ui.getByText('Something went wrong')).toBeTruthy();
                shouldThrow = false;
                ui.rerender(
                  <ErrorBoundary>
                    <MaybeBomb shouldThrow={false} />
                  </ErrorBoundary>,
                );
                fireEvent.press(ui.getByText('Try Again'));
              }
              expect(ui.getByText('Healthy child')).toBeTruthy();
            },
          );
        } finally {
          ui.unmount();
        }
      },
      {
        allowedConsoleErrors: [
          /The above error occurred in the <MaybeBomb> component/,
          /Uncaught error in component tree/,
        ],
        allowedConsoleWarnings: [/Uncaught error in component tree/],
      },
    );

    await withLeakGuard(async () => {
      const onRemove = jest.fn();
      const onPressChild = jest.fn();
      let presses = 0;
      const ui = render(
        <SwipeToRemove label="Dismiss" onRemove={onRemove}>
          <View>
            <AppButton accessibilityLabel="Row action" onPress={onPressChild}>
              Open
            </AppButton>
          </View>
        </SwipeToRemove>,
      );

      try {
        await explore(
          pick => ({ radius: pick(['md', 'xxl'] as const) }),
          ({ radius }) => {
            ui.rerender(
              <SwipeToRemove label="Dismiss" borderRadius={radius} onRemove={onRemove}>
                <View>
                  <AppButton accessibilityLabel="Row action" onPress={onPressChild}>
                    Open
                  </AppButton>
                </View>
              </SwipeToRemove>,
            );
            fireEvent.press(ui.getByRole('button', { name: 'Row action' }));
            presses++;
            expect(onPressChild).toHaveBeenCalledTimes(presses);
            expect(onRemove).not.toHaveBeenCalled();
          },
        );
      } finally {
        ui.unmount();
      }
    });
  }, 60000);
});
