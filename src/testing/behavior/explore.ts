import { recordTrace } from './evidence';
export type PickOne = <T>(values: readonly [T, ...T[]]) => T;

export interface FuzzRng {
  readonly seed: number;
  nextUint32(): number;
  pick: PickOne;
  int(minInclusive: number, maxInclusive: number): number;
  bool(trueProbability?: number): boolean;
  sample<T>(values: readonly T[], count: number): T[];
  string(minLength?: number, maxLength?: number): string;
}

export interface FuzzOptions {
  seed?: number;
  steps?: number;
}

export interface ActionSpec<Model, Action> {
  name: string;
  canRun?: (model: Model) => boolean;
  generate: (rng: FuzzRng, model: Model, step: number) => Action;
  run: (model: Model, action: Action) => Promise<void> | void;
}

export interface StateMachineFuzzSpec<Model, Action extends { type: string }> {
  initialModel: () => Promise<Model> | Model;
  actions: readonly ActionSpec<Model, Action>[];
  boundaryActions?: readonly Action[];
  assertInvariants: (model: Model, action: Action, step: number) => Promise<void> | void;
  teardown?: (model: Model) => Promise<void> | void;
  options?: FuzzOptions;
  shrink?: boolean;
}

const FUZZ_ALPHABET =
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 _-./:@#$%^&*()[]{}日本語éàü';

function option(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name] ?? String(fallback);
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer from ${min} to ${max}`);
  }
  return value;
}

export function getFuzzConfig(overrides?: FuzzOptions): { seed: number; steps: number } {
  return {
    seed: overrides?.seed ?? option('FUZZ_SEED', 4729, 1, 0xffffffff),
    steps: overrides?.steps ?? option('FUZZ_STEPS', 32, 1, 1000),
  };
}

export function createFuzzRng(seed: number): FuzzRng {
  let state = seed >>> 0 || 1;
  const nextUint32 = (): number => {
    // xorshift32, isolated from app randomness.
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
  const pick: PickOne = values => values[nextUint32() % values.length];
  const int = (minInclusive: number, maxInclusive: number): number => {
    if (maxInclusive < minInclusive) {
      throw new Error(`Invalid int range [${minInclusive}, ${maxInclusive}]`);
    }
    const span = maxInclusive - minInclusive + 1;
    return minInclusive + (nextUint32() % span);
  };
  const bool = (trueProbability = 0.5): boolean => nextUint32() / 0x100000000 < trueProbability;
  const sample = <T>(values: readonly T[], count: number): T[] => {
    const copy = [...values];
    const limit = Math.min(copy.length, Math.max(0, count));
    for (let i = 0; i < limit; i++) {
      const swapIndex = i + (nextUint32() % (copy.length - i));
      [copy[i], copy[swapIndex]] = [copy[swapIndex], copy[i]];
    }
    return copy.slice(0, limit);
  };
  const string = (minLength = 0, maxLength = 24): string => {
    const len = int(minLength, maxLength);
    let out = '';
    for (let i = 0; i < len; i++) {
      out += FUZZ_ALPHABET[nextUint32() % FUZZ_ALPHABET.length];
    }
    return out;
  };

  return { seed, nextUint32, pick, int, bool, sample, string };
}

export async function explore<Action>(
  generate: (pick: PickOne, step: number, rng: FuzzRng) => Action,
  execute: (action: Action) => Promise<void> | void,
  options?: FuzzOptions,
): Promise<void> {
  const { seed, steps } = getFuzzConfig(options);
  const rng = createFuzzRng(seed);
  const trace: Action[] = [];
  try {
    for (let step = 0; step < steps; step++) {
      const action = generate(rng.pick, step, rng);
      trace.push(action);
      await execute(action);
    }
    recordTrace(trace, seed);
  } catch (error) {
    throw new Error(
      `FUZZ_SEED=${seed} FUZZ_STEPS=${steps} bun run test:fuzz\nTrace (${trace.length} steps): ${JSON.stringify(trace)}\n${String(error)}`,
      { cause: error },
    );
  }
}

async function runSequence<Model, Action extends { type: string }>(
  spec: StateMachineFuzzSpec<Model, Action>,
  sequence: readonly Action[],
): Promise<void> {
  const actionMap = new Map<string, ActionSpec<Model, Action>>();
  for (const actionSpec of spec.actions) {
    actionMap.set(actionSpec.name, actionSpec);
  }

  const model = await spec.initialModel();
  try {
    for (let step = 0; step < sequence.length; step++) {
      const action = sequence[step];
      const actionSpec = actionMap.get(action.type);
      if (!actionSpec) {
        throw new Error(`Unknown action type in trace: ${action.type}`);
      }
      if (actionSpec.canRun && !actionSpec.canRun(model)) {
        return;
      }
      await actionSpec.run(model, action);
      await spec.assertInvariants(model, action, step);
    }
  } finally {
    if (spec.teardown) {
      await spec.teardown(model);
    }
  }
}

async function failsSequence<Model, Action extends { type: string }>(
  spec: StateMachineFuzzSpec<Model, Action>,
  sequence: readonly Action[],
): Promise<boolean> {
  try {
    await runSequence(spec, sequence);
    return false;
  } catch {
    return true;
  }
}

async function shrinkFailingTrace<Model, Action extends { type: string }>(
  spec: StateMachineFuzzSpec<Model, Action>,
  failingTrace: readonly Action[],
): Promise<Action[]> {
  let current = [...failingTrace];

  // Binary search shortest failing prefix first.
  let low = 1;
  let high = current.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (await failsSequence(spec, current.slice(0, mid))) {
      high = mid;
    } else {
      low = mid + 1;
    }
  }
  current = current.slice(0, low);

  // Delta-shrink single elements from the failing prefix while preserving the failure.
  let changed = true;
  let attempts = 0;
  const maxAttempts = 64;
  while (changed && current.length > 1 && attempts < maxAttempts) {
    changed = false;
    for (let i = current.length - 2; i >= 0 && attempts < maxAttempts; i--) {
      attempts++;
      const candidate = [...current.slice(0, i), ...current.slice(i + 1)];
      if (await failsSequence(spec, candidate)) {
        current = candidate;
        changed = true;
        break;
      }
    }
  }

  return current;
}

export async function fuzzStateMachine<Model, Action extends { type: string }>(
  spec: StateMachineFuzzSpec<Model, Action>,
): Promise<void> {
  const { seed, steps } = getFuzzConfig(spec.options);
  const rng = createFuzzRng(seed);
  const trace: Action[] = [];
  const actionMap = new Map<string, ActionSpec<Model, Action>>();
  for (const actionSpec of spec.actions) {
    actionMap.set(actionSpec.name, actionSpec);
  }

  const model = await spec.initialModel();
  try {
    let boundaries = 0;
    const boundary = spec.boundaryActions ?? [];
    for (let step = 0; step < steps; step++) {
      let action: Action;
      if (step < boundary.length) {
        action = boundary[step];
        const actionSpec = actionMap.get(action.type);
        if (!actionSpec) {
          throw new Error(`Unknown boundary action type: ${action.type}`);
        }
        if (!actionSpec.canRun || actionSpec.canRun(model)) {
          boundaries++;
          trace.push(action);
          await actionSpec.run(model, action);
          await spec.assertInvariants(model, action, step);
          continue;
        }
      }

      const eligible = spec.actions.filter(
        candidate => !candidate.canRun || candidate.canRun(model),
      );
      if (eligible.length === 0) {
        throw new Error(`No eligible actions at step ${step}`);
      }
      const chosen = rng.pick(
        eligible as [ActionSpec<Model, Action>, ...ActionSpec<Model, Action>[]],
      );
      action = chosen.generate(rng, model, step);
      trace.push(action);
      await chosen.run(model, action);
      await spec.assertInvariants(model, action, step);
    }
    recordTrace(trace, seed, boundaries, true);
  } catch (error) {
    if (spec.teardown) {
      try {
        await spec.teardown(model);
      } catch {
        // Preserve original failure while ensuring cleanup attempts run.
      }
    }
    const minimal =
      spec.shrink === false || trace.length <= 1 ? trace : await shrinkFailingTrace(spec, trace);
    throw new Error(
      `FUZZ_SEED=${seed} FUZZ_STEPS=${steps} bun run test:fuzz\nMinimal trace (${minimal.length}/${trace.length} steps): ${JSON.stringify(minimal)}\n${String(error)}`,
      { cause: error },
    );
  }

  if (spec.teardown) {
    await spec.teardown(model);
  }
}
