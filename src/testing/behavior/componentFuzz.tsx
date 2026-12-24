import { act, fireEvent, render, type RenderAPI } from '@/src/testing/render';
import { type ReactElement } from 'react';
import { explore, type FuzzOptions } from './explore';
import { withLeakGuard, type LeakGuardOptions } from './leakGuard';

export interface PressableControlSpec<State> {
  name: string;
  states: readonly [State, ...State[]];
  render: (state: State, onPress: () => void) => ReactElement;
  getElement: (ui: RenderAPI, state: State) => ReturnType<RenderAPI['getByRole']>;
  isEnabled: (state: State) => boolean;
  assertAccessibility?: (element: ReturnType<RenderAPI['getByRole']>, state: State) => void;
  fuzzOptions?: FuzzOptions;
  leakOptions?: LeakGuardOptions;
}

export interface ToggleControlSpec<State> {
  name: string;
  states: readonly [State, ...State[]];
  render: (value: boolean, state: State, onToggle: (next: boolean) => void) => ReactElement;
  getElement: (ui: RenderAPI, value: boolean, state: State) => ReturnType<RenderAPI['getByRole']>;
  isEnabled: (state: State) => boolean;
  fuzzOptions?: FuzzOptions;
  leakOptions?: LeakGuardOptions;
}

export interface SelectionControlSpec<T extends string> {
  name: string;
  options: readonly [T, ...T[]];
  render: (params: {
    value: T;
    disabled: boolean;
    disabledOptions: readonly T[];
    onChange: (next: T) => void;
  }) => ReactElement;
  getOptionElement: (ui: RenderAPI, option: T) => ReturnType<RenderAPI['getByRole']>;
  fuzzOptions?: FuzzOptions;
  leakOptions?: LeakGuardOptions;
}

export interface InputControlSpec {
  name: string;
  render: (params: {
    value: string;
    onChangeText: (next: string) => void;
    disabled?: boolean;
  }) => ReactElement;
  getInput: (ui: RenderAPI) => ReturnType<RenderAPI['getByLabelText']>;
  getClearButton?: (ui: RenderAPI) => ReturnType<RenderAPI['queryByRole']>;
  fuzzOptions?: FuzzOptions;
  leakOptions?: LeakGuardOptions;
}

export async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

export async function fuzzPressableControl<State>(
  spec: PressableControlSpec<State>,
): Promise<void> {
  await withLeakGuard(async () => {
    let expectedPresses = 0;
    const onPress = jest.fn();
    const ui = render(spec.render(spec.states[0], onPress));

    try {
      await explore(
        (pick, step) => ({
          state: step < spec.states.length ? spec.states[step] : pick(spec.states),
          taps: pick([1, 2, 4] as const),
        }),
        ({ state, taps }) => {
          ui.rerender(spec.render(state, onPress));
          const element = spec.getElement(ui, state);
          if (spec.assertAccessibility) {
            spec.assertAccessibility(element, state);
          }
          const enabled = spec.isEnabled(state);
          for (let i = 0; i < taps; i++) {
            fireEvent.press(element);
            if (enabled) expectedPresses++;
            if (onPress.mock.calls.length !== expectedPresses) {
              throw new Error(
                `${spec.name}: expected ${expectedPresses} presses but saw ${onPress.mock.calls.length} (state=${JSON.stringify(state)})`,
              );
            }
          }
        },
        spec.fuzzOptions,
      );
    } finally {
      ui.unmount();
    }

    // Async-unmount safety: trigger an async onPress, unmount while pending, then resolve and reject.
    for (const outcome of ['resolve', 'reject'] as const) {
      let settle!: () => void;
      const pending = new Promise<void>((resolve, reject) => {
        settle = outcome === 'resolve' ? resolve : () => reject(new Error('fuzz-abort'));
      });
      const asyncPress = jest.fn(() => pending);
      const enabledState = spec.states.find(spec.isEnabled);
      if (enabledState) {
        const asyncUi = render(spec.render(enabledState, () => void asyncPress().catch(() => {})));
        const element = spec.getElement(asyncUi, enabledState);
        fireEvent.press(element);
        asyncUi.unmount();
        settle();
        await flushMicrotasks();
      }
    }
  }, spec.leakOptions);
}

export async function fuzzToggleControl<State>(spec: ToggleControlSpec<State>): Promise<void> {
  await withLeakGuard(async () => {
    let value = false;
    let expectedCalls = 0;
    const onToggle = jest.fn((next: boolean) => {
      value = next;
    });
    const ui = render(spec.render(value, spec.states[0], onToggle));

    try {
      await explore(
        (pick, step) => ({
          state: step < spec.states.length ? spec.states[step] : pick(spec.states),
          taps: pick([1, 2, 3] as const),
        }),
        ({ state, taps }) => {
          ui.rerender(spec.render(value, state, onToggle));
          const enabled = spec.isEnabled(state);
          for (let i = 0; i < taps; i++) {
            const element = spec.getElement(ui, value, state);
            fireEvent.press(element);
            if (enabled) {
              expectedCalls++;
              ui.rerender(spec.render(value, state, onToggle));
            }
            if (onToggle.mock.calls.length !== expectedCalls) {
              throw new Error(
                `${spec.name}: expected ${expectedCalls} toggle calls, got ${onToggle.mock.calls.length}`,
              );
            }
          }
        },
        spec.fuzzOptions,
      );
    } finally {
      ui.unmount();
    }
  }, spec.leakOptions);
}

export async function fuzzSelectionControl<T extends string>(
  spec: SelectionControlSpec<T>,
): Promise<void> {
  await withLeakGuard(async () => {
    let currentValue = spec.options[0];
    let expectedCalls = 0;
    const onChange = jest.fn((next: T) => {
      currentValue = next;
    });
    const ui = render(
      spec.render({
        value: currentValue,
        disabled: false,
        disabledOptions: [],
        onChange,
      }),
    );

    try {
      await explore(
        (pick, step, rng) => ({
          target: spec.options[step % spec.options.length] ?? pick(spec.options),
          disabled: step < 2 ? step === 1 : rng.bool(0.25),
          disabledOption: rng.bool(0.35) ? pick(spec.options) : null,
        }),
        ({ target, disabled, disabledOption }) => {
          const disabledOptions = disabledOption ? [disabledOption] : [];
          ui.rerender(
            spec.render({
              value: currentValue,
              disabled,
              disabledOptions,
              onChange,
            }),
          );
          const optionElement = spec.getOptionElement(ui, target);
          const wasSame = currentValue === target;
          fireEvent.press(optionElement);
          const isTargetDisabled = disabled || disabledOptions.includes(target);
          if (!isTargetDisabled && !wasSame) {
            expectedCalls++;
            if (currentValue !== target) {
              throw new Error(
                `${spec.name}: expected selected value "${target}", got "${currentValue}"`,
              );
            }
          }
          if (onChange.mock.calls.length !== expectedCalls) {
            throw new Error(
              `${spec.name}: expected ${expectedCalls} selection callbacks, got ${onChange.mock.calls.length}`,
            );
          }
        },
        spec.fuzzOptions,
      );
    } finally {
      ui.unmount();
    }
  }, spec.leakOptions);
}

export async function fuzzInputControl(spec: InputControlSpec): Promise<void> {
  const edgeInputs = [
    '',
    ' ',
    '   ',
    'coffee & tea',
    '123.45',
    'USD $1,234.56',
    '.*+?^${}()|[]\\',
    '日本語テスト 🎉',
    'a'.repeat(160),
  ] as const;

  await withLeakGuard(async () => {
    let value = '';
    const onChangeText = jest.fn((next: string) => {
      value = next;
    });
    const ui = render(spec.render({ value, onChangeText }));

    try {
      await explore(
        (pick, step, rng) => ({
          text:
            step < edgeInputs.length
              ? edgeInputs[step]
              : rng.bool(0.5)
                ? pick(edgeInputs)
                : rng.string(0, 32),
          clearAfter: rng.bool(0.3),
        }),
        ({ text, clearAfter }) => {
          const input = spec.getInput(ui);
          fireEvent.changeText(input, text);
          ui.rerender(spec.render({ value, onChangeText }));
          if (value !== text) {
            throw new Error(`${spec.name}: input value mismatch "${value}" !== "${text}"`);
          }
          if (clearAfter && text.length > 0 && spec.getClearButton) {
            const clearBtn = spec.getClearButton(ui);
            if (clearBtn) {
              fireEvent.press(clearBtn);
              ui.rerender(spec.render({ value, onChangeText }));
              if (value !== '') {
                throw new Error(`${spec.name}: clear button left value "${value}"`);
              }
            }
          }
        },
        spec.fuzzOptions,
      );
    } finally {
      ui.unmount();
    }
  }, spec.leakOptions);
}
