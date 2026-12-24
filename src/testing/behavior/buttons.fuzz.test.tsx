import { AppButton } from '@/src/components/core/AppButton';
import { DisclosureToggle } from '@/src/components/core/DisclosureToggle';
import { FilterChipButton } from '@/src/components/core/FilterChipButton';
import { FloatingActionButton } from '@/src/components/core/FloatingActionButton';
import { IconButton } from '@/src/components/core/IconButton';
import { ListRow } from '@/src/components/core/ListRow';
import { PressScaleTouchable } from '@/src/components/core/PressScaleTouchable';
import { ActionButtonPair } from '@/src/components/shared/ActionButtonPair';
import { PrivacyToggleButton } from '@/src/components/shared/PrivacyToggleButton';
import { fireEvent, render } from '@/src/testing/render';
import { Icon } from '@/src/types/domainIcons';
import { View } from 'react-native';
import { fuzzPressableControl } from './componentFuzz';
import { explore } from './explore';
import { withLeakGuard } from './leakGuard';

describe('Interactive button & pressable fuzzing', () => {
  it('dispatches each enabled press once and blocks disabled or loading controls', async () => {
    await withLeakGuard(async () => {
      const save = jest.fn();
      const remove = jest.fn();
      const ui = render(<View />);
      let saves = 0;
      let removals = 0;
      try {
        await explore(
          (pick, step) => ({
            // Cover all eight combinations before sampling repeated transitions.
            flags: step < 8 ? step : pick([0, 1, 2, 3, 4, 5, 6, 7]),
            taps: pick([1, 2, 4]),
            reverse: pick([true, false]),
          }),
          ({ flags, taps, reverse }) => {
            const disabled = Boolean(flags & 1);
            const loading = Boolean(flags & 2);
            const locked = Boolean(flags & 4);
            ui.rerender(
              <View>
                <AppButton
                  accessibilityLabel="Save"
                  disabled={disabled}
                  loading={loading}
                  onPress={save}
                >
                  Save
                </AppButton>
                <IconButton
                  name={Icon.Delete}
                  accessibilityLabel="Remove"
                  disabled={locked}
                  onPress={remove}
                />
              </View>,
            );
            const primary = ui.getByRole('button', {
              name: 'Save',
              disabled: disabled || loading,
              busy: loading,
            });
            const secondary = ui.getByRole('button', { name: 'Remove', disabled: locked });
            for (let i = 0; i < taps; i++) {
              for (const control of reverse ? [secondary, primary] : [primary, secondary]) {
                fireEvent.press(control);
                if (control === primary && !disabled && !loading) saves++;
                if (control === secondary && !locked) removals++;
                expect(save).toHaveBeenCalledTimes(saves);
                expect(remove).toHaveBeenCalledTimes(removals);
              }
            }
          },
        );
      } finally {
        ui.unmount();
      }
    });
  }, 60000);

  it('fuzzes PressScaleTouchable across disabled, pressScale, and async-unmount transitions', async () => {
    await fuzzPressableControl({
      name: 'PressScaleTouchable',
      states: [
        { disabled: false, pressScale: 'default' as const },
        { disabled: true, pressScale: 'default' as const },
        { disabled: false, pressScale: 'subtle' as const },
        { disabled: true, pressScale: 'none' as const },
      ],
      render: (state, onPress) => (
        <PressScaleTouchable
          accessibilityRole="button"
          accessibilityLabel="Touch target"
          accessibilityState={{ disabled: state.disabled }}
          disabled={state.disabled}
          pressScale={state.pressScale}
          onPress={onPress}
        >
          <View />
        </PressScaleTouchable>
      ),
      getElement: ui => ui.getByRole('button', { name: 'Touch target' }),
      isEnabled: state => !state.disabled,
      assertAccessibility: (element, state) => {
        expect(element.props.accessibilityState).toMatchObject({ disabled: state.disabled });
      },
    });
  }, 60000);

  it('fuzzes FloatingActionButton, FilterChipButton, and DisclosureToggle without leaks', async () => {
    await fuzzPressableControl({
      name: 'FloatingActionButton',
      states: [
        { label: undefined, placement: 'end' as const },
        { label: 'Add Entry', placement: 'center' as const },
      ],
      render: (state, onPress) => (
        <FloatingActionButton
          label={state.label}
          placement={state.placement}
          accessibilityLabel={state.label ?? 'Create entry'}
          onPress={onPress}
        />
      ),
      getElement: (ui, state) => ui.getByRole('button', { name: state.label ?? 'Create entry' }),
      isEnabled: () => true,
    });

    await fuzzPressableControl({
      name: 'FilterChipButton',
      states: [
        { isActive: false, density: 'default' as const, caption: undefined },
        { isActive: true, density: 'compact' as const, caption: '$12.00' },
      ],
      render: (state, onPress) => (
        <FilterChipButton
          label="Food"
          caption={state.caption}
          isActive={state.isActive}
          density={state.density}
          accessibilityLabel="Filter Food"
          onPress={onPress}
        />
      ),
      getElement: ui => ui.getByRole('button', { name: 'Filter Food' }),
      isEnabled: () => true,
      assertAccessibility: (element, state) => {
        expect(element.props.accessibilityState).toMatchObject({ selected: state.isActive });
      },
    });

    await fuzzPressableControl({
      name: 'DisclosureToggle',
      states: [
        { expanded: false, meta: '3 items' },
        { expanded: true, meta: undefined },
      ],
      render: (state, onPress) => (
        <DisclosureToggle
          label="Details"
          meta={state.meta}
          expanded={state.expanded}
          onToggle={onPress}
          accessibilityLabel="Toggle details"
        />
      ),
      getElement: ui => ui.getByRole('button', { name: 'Toggle details' }),
      isEnabled: () => true,
      assertAccessibility: (element, state) => {
        expect(element.props.accessibilityState).toMatchObject({ expanded: state.expanded });
      },
    });
  }, 60000);

  it('fuzzes ListRow pressable, ActionButtonPair, and PrivacyToggleButton guards', async () => {
    await fuzzPressableControl({
      name: 'ListRow',
      states: [
        { disabled: false, destructive: false, variant: 'card' as const },
        { disabled: true, destructive: false, variant: 'card' as const },
        { disabled: false, destructive: true, variant: 'plain' as const },
        { disabled: true, destructive: true, variant: 'plain' as const },
      ],
      render: (state, onPress) => (
        <ListRow
          title="Delete account"
          disabled={state.disabled}
          destructive={state.destructive}
          accessibilityLabel="Delete account row"
          onPress={onPress}
        />
      ),
      getElement: ui => ui.getByRole('button', { name: 'Delete account row' }),
      isEnabled: state => !state.disabled,
    });

    await fuzzPressableControl({
      name: 'ActionButtonPair',
      states: [
        { disabled: false, loading: false },
        { disabled: true, loading: false },
        { disabled: false, loading: true },
        { disabled: true, loading: true },
      ],
      render: (state, onPress) => (
        <ActionButtonPair
          disabled={state.disabled}
          primary={{ label: 'Confirm', loading: state.loading, onPress }}
          secondary={{ label: 'Cancel', onPress: jest.fn() }}
        />
      ),
      getElement: ui => ui.getByRole('button', { name: 'Confirm' }),
      isEnabled: state => !state.disabled && !state.loading,
      assertAccessibility: (element, state) => {
        expect(element.props.accessibilityState).toMatchObject({
          disabled: state.disabled || state.loading,
          busy: state.loading,
        });
      },
    });

    await withLeakGuard(async () => {
      const ui = render(<PrivacyToggleButton />);
      try {
        await explore(
          pick => ({ taps: pick([1, 2, 3] as const) }),
          ({ taps }) => {
            for (let i = 0; i < taps; i++) {
              const toggle = ui.getByTestId('privacy-toggle');
              const beforeLabel = toggle.props.accessibilityLabel;
              fireEvent.press(toggle);
              const afterLabel = ui.getByTestId('privacy-toggle').props.accessibilityLabel;
              expect(afterLabel).not.toBe(beforeLabel);
            }
          },
        );
      } finally {
        ui.unmount();
      }
    });
  }, 60000);
});
