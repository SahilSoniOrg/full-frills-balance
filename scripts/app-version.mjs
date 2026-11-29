import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const canonicalFile = 'app-version.json';
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

// Build numbers (versionCode, CURRENT_PROJECT_VERSION, CFBundleVersion) are EAS-managed; keep them out of this list.
const mirrors = [
  { file: 'package.json', pattern: /^(  "version": ")([^"]*)(")/gm },
  { file: 'android/app/build.gradle', pattern: /(\bversionName ")([^"]*)(")/g },
  { file: 'ios/FullFrillsBalance.xcodeproj/project.pbxproj', pattern: /(\bMARKETING_VERSION = )([^;]*)(;)/g },
  {
    file: 'ios/FullFrillsBalance/Info.plist',
    pattern: /(<key>CFBundleShortVersionString<\/key>\s*<string>)([^<]*)(<\/string>)/g,
  },
];

function fail(message) {
  console.error(message);
  process.exit(1);
}

const read = file => readFileSync(join(root, file), 'utf8');

function write(file, contents) {
  const path = join(root, file);
  writeFileSync(`${path}.tmp`, contents);
  renameSync(`${path}.tmp`, path);
}

function parseSemver(raw, source) {
  if (typeof raw !== 'string' || !semver.test(raw)) {
    fail(`${source}: expected a version like 1.2.3, got ${JSON.stringify(raw)}.`);
  }
  return raw;
}

function plan(version) {
  return mirrors.map(({ file, pattern }) => {
    const before = read(file);
    const found = [...before.matchAll(pattern)].map(match => match[2]);
    if (found.length === 0) fail(`${file}: no version entry matches ${pattern}.`);
    const after = before.replace(pattern, (_, head, _old, tail) => head + version + tail);
    return { file, found, after, drifted: after !== before };
  });
}

function apply(version, changes) {
  for (const { file, after, drifted } of changes) {
    if (drifted) write(file, after);
    console.log(`${drifted ? 'updated' : 'in sync'}  ${file}`);
  }
  console.log(`App version ${version}`);
}

function check(version) {
  const drifted = plan(version).filter(change => change.drifted);
  for (const { file, found } of drifted) {
    const wrong = [...new Set(found.filter(value => value !== version))];
    console.error(`${file}: found ${wrong.join(', ')}, expected ${version}`);
  }
  if (drifted.length > 0) {
    fail(`App version mirrors drifted from ${canonicalFile} (${version}). Run: bun run version:sync`);
  }
  console.log(`App version ${version}: all mirrors match ${canonicalFile}.`);
}

const readCanonical = () => parseSemver(JSON.parse(read(canonicalFile)).version, canonicalFile);

const [command, arg] = process.argv.slice(2);

if (command === 'set') {
  const version = parseSemver(arg, 'version:set');
  const changes = plan(version);
  const contents = `${JSON.stringify({ version }, null, 2)}\n`;
  const canonicalDrifted = read(canonicalFile) !== contents;
  if (canonicalDrifted) write(canonicalFile, contents);
  console.log(`${canonicalDrifted ? 'updated' : 'in sync'}  ${canonicalFile}`);
  apply(version, changes);
} else if (command === 'sync') {
  const version = readCanonical();
  apply(version, plan(version));
} else if (command === 'check') {
  check(readCanonical());
} else {
  fail('Usage: node scripts/app-version.mjs set <x.y.z> | sync | check');
}
