const { spawnSync } = require('node:child_process');
const criteria = require('./criteria.json');

const result = spawnSync(
  process.execPath,
  [
    require.resolve('jest/bin/jest'),
    '--ci',
    '--runInBand',
    '--silent',
    '--reporters=default',
    '--reporters=./scripts/behavior/reporter.cjs',
    '--runTestsByPath',
    ...new Set(criteria.map(group => group.suite)),
  ],
  { stdio: 'inherit' },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
