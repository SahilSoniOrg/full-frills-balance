import { appendFileSync } from 'node:fs';
import { relative, join, sep } from 'node:path';

// Each Jest worker writes its own stream. Never store generated inputs or financial data.
export function recordEvidence(event: Record<string, unknown>) {
  const directory = process.env.BEHAVIOR_RUN_DIR;
  if (!directory) return;
  const { testPath, currentTestName } = expect.getState();
  if (!testPath || !currentTestName) return;
  appendFileSync(
    join(directory, (process.env.JEST_WORKER_ID ?? 'main') + '.jsonl'),
    JSON.stringify({
      suite: relative(process.cwd(), testPath).split(sep).join('/'),
      fullName: currentTestName,
      ...event,
    }) + '\n',
  );
}

export function recordTrace(
  trace: readonly unknown[],
  seed: number,
  boundaries = 0,
  machine = false,
) {
  const actions: Record<string, number> = {};
  const transitions: Record<string, number> = {};
  let last = '';
  let rejections = 0;
  for (const step of trace) {
    const event = step as { type?: unknown; kind?: unknown } | null;
    const label = event?.type ?? event?.kind;
    const name = typeof label === 'string' && /^[a-zA-Z]+$/.test(label) ? label : 'interaction';
    actions[name] = (actions[name] ?? 0) + 1;
    if (last) {
      const edge = last + ' -> ' + name;
      transitions[edge] = (transitions[edge] ?? 0) + 1;
    }
    if (/^reject/i.test(name)) rejections++;
    last = name;
  }
  recordEvidence({
    kind: 'fuzz',
    seed,
    completed: trace.length,
    actions,
    transitions,
    rejections,
    boundaries,
    invariantRuns: machine ? trace.length : 0,
  });
}
