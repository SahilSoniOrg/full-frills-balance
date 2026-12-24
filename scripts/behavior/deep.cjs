const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

// Always replay the known FX failure alongside a stable baseline and a rotating seed.
const seeds = [
  ...new Set([4729, 89231, Number(process.env.FUZZ_SEED ?? Math.floor(Date.now() / 86400000) + 1)]),
];
const history = [];
const dir = 'coverage/behavior-history';
fs.mkdirSync(dir, { recursive: true });
for (const seed of seeds) {
  const file = path.join(dir, seed + '.json');
  fs.rmSync(file, { force: true });
  const result = spawnSync(process.execPath, [path.join(__dirname, 'run.cjs')], {
    stdio: 'inherit',
    env: {
      ...process.env,
      FUZZ_SEED: String(seed),
      FUZZ_STEPS: process.env.FUZZ_STEPS ?? '150',
      BEHAVIOR_OUTPUT: file,
    },
  });
  if (result.error) throw result.error;
  const report = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  const passed = result.status === 0 && report?.seed === seed && !report.errors.length;
  history.push({
    seed,
    passed,
    steps: report?.steps,
    criteria: report?.checks.length,
    mounts: report?.mounted.length,
    actions: report?.traces.reduce((n, t) => n + t.completed, 0),
    invariantRuns: report?.traces.reduce((n, t) => n + t.invariantRuns, 0),
  });
  fs.writeFileSync(
    path.join(dir, 'summary.json'),
    JSON.stringify(
      { commit: process.env.GITHUB_SHA, at: new Date().toISOString(), history },
      null,
      2,
    ),
  );
  if (!passed) process.exitCode = 1;
}
console.table(history);
if (process.env.GITHUB_STEP_SUMMARY)
  fs.appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    '## Seeded release evidence\n\n' +
      history
        .map(
          row =>
            '- Seed ' +
            row.seed +
            ' — ' +
            (row.passed ? 'passed' : 'failed') +
            ', ' +
            row.actions +
            ' completed actions, ' +
            row.invariantRuns +
            ' state invariant checks',
        )
        .join('\n') +
      '\n',
  );
