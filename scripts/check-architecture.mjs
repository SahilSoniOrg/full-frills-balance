import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const testFiles = readdirSync(join(projectRoot, 'scripts', '__tests__'))
  .filter((filename) => filename.endsWith('.test.mjs'))
  .sort()
  .map((filename) => join(projectRoot, 'scripts', '__tests__', filename));

if (testFiles.length === 0) {
  throw new Error('No architecture script tests were found.');
}

const checks = [
  ['Architecture script tests', process.execPath, ['--test', ...testFiles]],
  ['Unsafe type ratchet', process.execPath, ['scripts/check-unsafe-type-ratchet.mjs']],
  ['Journal repository facade', process.execPath, ['scripts/check-journal-repository-facade.mjs']],
  ['Journal write boundary', process.execPath, ['scripts/check-journal-write-boundary.mjs']],
  ['Read boundaries', process.execPath, ['scripts/check-read-boundaries.mjs']],
  ['Feature boundaries', process.execPath, ['scripts/check-feature-boundaries.mjs']],
  ['Dependency cycles', process.execPath, ['scripts/check-dependency-cycles.mjs']],
  ['Route registry agreement', process.execPath, ['scripts/check-route-registry-agreement.mjs']],
  ['Query ordering parity', process.execPath, ['scripts/check-query-ordering-parity.mjs']],
  ['Architecture ratchets', process.execPath, ['scripts/check-architecture-ratchets.mjs']],
  ['Raw SQL ownership', process.execPath, ['scripts/check-raw-sql-ownership.mjs']],
  ['Redundant branded casts', process.execPath, ['scripts/check-redundant-branded-casts.mjs']],
  ['E2E typecheck', 'bun', ['run', 'typecheck:e2e']],
];

for (const [name, command, args] of checks) {
  console.log(`\n==> ${name}`);
  const result = spawnSync(command, args, { cwd: projectRoot, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.signal) throw new Error(`${name} was terminated by ${result.signal}.`);
  if (result.status !== 0) process.exit(result.status ?? 1);
}

console.log('\n==> Client credential isolation');
const forbiddenClientPatterns = [
  /EXPO_PUBLIC_[A-Z0-9_]*SERVICE_ROLE/i,
  /SUPABASE_SERVICE_ROLE_KEY/,
];
function scanClientFiles(targetPath) {
  if (!existsSync(targetPath)) return;
  if (statSync(targetPath).isDirectory()) {
    for (const child of readdirSync(targetPath)) {
      if (child === '__tests__' || child === 'node_modules') continue;
      scanClientFiles(join(targetPath, child));
    }
    return;
  }
  if (!/\.(ts|tsx|js|jsx|json)$/.test(targetPath)) return;
  const content = readFileSync(targetPath, 'utf8');
  for (const pattern of forbiddenClientPatterns) {
    if (pattern.test(content)) {
      throw new Error(
        `Credential isolation violation: ${relative(projectRoot, targetPath)} matches ${pattern}`,
      );
    }
  }
}
for (const entry of ['src', 'app', 'app.config.ts', 'eas.json']) {
  scanClientFiles(join(projectRoot, entry));
}
console.log('Client credential isolation OK (zero service-role references in client bundle).');
