// Serializes changes to the active account with local cloud-data commits and cleanup.
let tail: Promise<void> = Promise.resolve();
let generation = 0;
const activeTransitions = new Set<number>();
let snapshot = { generation, pending: false };
const listeners = new Set<() => void>();

function publishTransitionSnapshot() {
  snapshot = { generation, pending: activeTransitions.size > 0 };
  for (const listener of listeners) listener();
}

export function subscribeAccountTransition(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function beginAccountTransition(): number {
  generation += 1;
  activeTransitions.add(generation);
  publishTransitionSnapshot();
  return generation;
}

export function currentAccountTransition(): number {
  return generation;
}

export async function withAccountTransitionLock<T>(work: () => Promise<T>): Promise<T> {
  const previous = tail;
  let release!: () => void;
  tail = new Promise<void>(resolve => {
    release = resolve;
  });
  await previous;
  try {
    return await work();
  } finally {
    release();
  }
}

export function getAccountTransitionSnapshot(): { generation: number; pending: boolean } {
  return snapshot;
}

export function completeAccountTransition(expectedGeneration: number): void {
  if (!activeTransitions.delete(expectedGeneration)) return;
  publishTransitionSnapshot();
}
