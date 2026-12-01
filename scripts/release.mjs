import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  createReadStream,
  existsSync,
  lstatSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { copyFile, mkdir, rm, symlink } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const vercelCli = join(projectRoot, 'node_modules', '.bin', 'vercel');
const directSubmitScript = {
  ios: join(projectRoot, 'scripts', 'submit-ios-local.mjs'),
  android: join(projectRoot, 'scripts', 'submit-android-local.mjs'),
};
const platforms = ['ios', 'android', 'web'];
const legacyVersion = '1.0.1';
const legacyId = `legacy-${legacyVersion}`;
const easProjectId = 'a9311be4-71b9-448c-b147-cb38ef622218';
const phase = {
  pending: 'pending',
  preparing: 'preparing',
  prepareFailed: 'prepare-failed',
  prepared: 'prepared',
  publishing: 'publishing',
  published: 'published',
};
const commitPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const USAGE = {
  start: `Usage: bun run release [--ios] [--android] [--web] [--local] [--submit eas|direct]

Select at least one production target. Builds are prepared before any target is published.

Options:
  --ios       Build and submit the production iOS app
  --android   Build and submit the production Android app
  --web       Build and deploy the production web app through Vercel
  --local     Build the selected native apps on this machine using EAS CLI
  --submit    Use EAS Submit (default) or upload locally built archives directly
  -h, --help  Show this help`,
  resume: `Usage: bun run release:resume [id] [--submit eas|direct] [--reconcile <platform>=<outcome>]...

Omit the ID when exactly one release is unfinished.
Use --submit direct to upload local native archives without EAS Submit.
For an uncertain publish, verify the remote result before reconciling.
Use "published" if it completed, or "prepared" if it is safe to retry.`,
  status: `Usage: bun run release:status [id]

Show local release checkpoints as JSON.`,
  adopt: `Usage: bun run release:adopt --ios-id <id> --android-id <id> --web

Verify the existing production 1.0.1 builds and save a local checkpoint.`,
};

function validateSubmitMode(submitMode, buildMode) {
  if (submitMode !== undefined && !['eas', 'direct'].includes(submitMode)) {
    throw new Error('Use --submit eas or --submit direct.');
  }
  if (submitMode === 'direct' && buildMode !== 'local') {
    throw new Error('--submit direct requires a local native build.');
  }
}

function parseSelection(argv) {
  const seenOptions = new Set();
  for (const argument of argv) {
    const match = /^--(ios|android|web|local|submit)(?:=|$)/.exec(argument);
    if (!match) continue;
    if (seenOptions.has(match[1])) {
      throw new Error(`Option "--${match[1]}" may only be provided once.`);
    }
    seenOptions.add(match[1]);
  }

  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      ios: { type: 'boolean' },
      android: { type: 'boolean' },
      web: { type: 'boolean' },
      local: { type: 'boolean' },
      submit: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    allowPositionals: false,
    strict: true,
  });

  if (positionals.length > 0) throw new Error('Unexpected positional arguments.');
  if (values.help) return { help: true, platforms: [] };

  const selectedPlatforms = platforms.filter(platform => values[platform]);
  if (selectedPlatforms.length === 0) {
    throw new Error('Select at least one target with --ios, --android, or --web.');
  }

  if (values.local && !values.ios && !values.android) {
    throw new Error('--local requires --ios or --android.');
  }

  const buildMode = values.local ? 'local' : 'cloud';
  validateSubmitMode(values.submit, buildMode);
  return { help: false, platforms: selectedPlatforms, buildMode, submitMode: values.submit };
}

function runSync(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: projectRoot,
    encoding: 'utf8',
    ...options,
  });

  if (result.error) throw result.error;
  if (result.signal) throw new Error(`${command} was terminated by ${result.signal}.`);
  if (result.status !== 0) {
    const diagnostic = [result.stderr, result.stdout]
      .filter(Boolean)
      .map(value => value.trim())
      .filter(Boolean)
      .join('\n');
    throw new Error(
      `${command} exited with status ${result.status}${diagnostic ? `:\n${diagnostic}` : '.'}`,
    );
  }

  return result.stdout ?? '';
}

function ensureCli(command) {
  try {
    runSync(command, ['--version'], { stdio: ['ignore', 'ignore', 'ignore'] });
  } catch {
    throw new Error(`Required CLI "${command}" is unavailable. Install it and try again.`);
  }
}

function ensureVercelCli() {
  const { devDependencies } = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8'));
  const expected = devDependencies?.vercel;
  if (!expected)
    throw new Error('Pin the Vercel CLI version in package.json before releasing web.');

  const installHint = 'Run "bun install" in this checkout and try again.';
  let actual;
  try {
    actual = runSync(vercelCli, ['--version']).trim();
  } catch (error) {
    throw new Error(`Could not run Vercel CLI ${expected}. ${installHint}\n${error.message}`);
  }
  if (actual !== expected) {
    throw new Error(
      `Expected Vercel CLI ${expected}, found ${actual || 'no version'}. ${installHint}`,
    );
  }
}

function ensureAuthenticated(command) {
  try {
    runSync(command, ['whoami'], { stdio: ['ignore', 'ignore', 'ignore'] });
  } catch {
    throw new Error(
      `${basename(command)} is not authenticated. Sign in before starting the release.`,
    );
  }
}

function requireTerminal() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('An interactive terminal is required to confirm publication.');
  }
}

async function confirmWithWord(prompt, word) {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const closed = new AbortController();
  terminal.once('close', () => closed.abort());
  try {
    const answer = await terminal.question(prompt, { signal: closed.signal });
    return answer.trim().toLowerCase() === word;
  } catch (error) {
    if (closed.signal.aborted) return false;
    throw error;
  } finally {
    terminal.close();
  }
}

function readUserKeychains(command) {
  return runSync('/usr/bin/security', [command, '-d', 'user'])
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(line => {
      const match = /^\s*"([^"]+)"\s*$/.exec(line);
      if (!match) throw new Error('Could not read the macOS user keychain list.');
      return match[1];
    });
}

async function prepareIosKeychainSearchList() {
  if (process.platform !== 'darwin') return;

  const searchList = readUserKeychains('list-keychains');
  const tempRoot = realpathSync(tmpdir());
  const temporary = searchList.filter(entry => {
    const match = /^eas-build-(.+)\.keychain(?:-db)?$/.exec(basename(entry));
    return (
      match &&
      uuidPattern.test(match[1]) &&
      existsSync(dirname(entry)) &&
      realpathSync(dirname(entry)) === tempRoot
    );
  });
  if (temporary.length === 0) return;

  const [defaultKeychain] = readUserKeychains('default-keychain');
  if (!defaultKeychain) throw new Error('Could not identify the default macOS keychain.');
  const defaultName = basename(defaultKeychain).replace(/-db$/, '');
  const remove = new Set();
  const existing = [];
  for (const entry of temporary) {
    const keychainFile = entry.replace(/-db$/, '');
    if (basename(keychainFile) === defaultName) continue;
    const hasFile = [keychainFile, `${keychainFile}-db`].some(
      path => lstatSync(path, { throwIfNoEntry: false }),
    );
    if (hasFile) existing.push(entry);
    else remove.add(entry);
  }

  if (existing.length > 0) {
    console.log('Temporary EAS keychains are still in your macOS user keychain search list.');
    for (const entry of existing) console.log(`  ${entry}`);
    const confirmed = await confirmWithWord(
      'If no other EAS iOS builds are running, type "remove" to unlink these entries. Press Enter to keep them: ',
      'remove',
    );
    if (confirmed) {
      for (const entry of existing) remove.add(entry);
    }
  }

  if (remove.size === 0) return;
  const remaining = searchList.filter(entry => !remove.has(entry));
  if (remaining.length === 0) {
    console.warn('Kept the macOS keychain search list because removal would leave it empty.');
    return;
  }
  if (
    JSON.stringify(readUserKeychains('list-keychains')) !== JSON.stringify(searchList) ||
    readUserKeychains('default-keychain')[0] !== defaultKeychain
  ) {
    console.warn('The macOS keychain list changed during preflight. Kept the current list.');
    return;
  }
  runSync('/usr/bin/security', ['list-keychains', '-d', 'user', '-s', ...remaining]);
  console.log(`Removed ${remove.size} temporary EAS entries from the macOS keychain search list.`);
}

function requireCleanHead() {
  const gitHead = runSync('git', ['rev-parse', '--verify', 'HEAD']).trim();
  if (!gitHead) throw new Error('This release requires a committed Git checkout.');

  const workingTree = runSync('git', ['status', '--porcelain', '--untracked-files=all']);
  if (workingTree.trim()) {
    throw new Error('Commit or remove working tree changes before starting a release.');
  }

  return gitHead;
}

function versionAtCommit(gitHead) {
  if (!commitPattern.test(gitHead)) throw new Error('A full Git commit hash is required.');
  const { version } = JSON.parse(runSync('git', ['show', `${gitHead}:app-version.json`]));
  if (typeof version !== 'string' || version.length === 0) {
    throw new Error('app-version.json must contain a non-empty version string.');
  }

  return version;
}

function checkServices(selectedPlatforms, needsVercelLink, needsEas) {
  if (needsEas) {
    ensureCli('eas');
    ensureAuthenticated('eas');
  }
  if (selectedPlatforms.includes('web')) {
    ensureVercelCli();
    if (needsVercelLink && !existsSync(join(projectRoot, '.vercel', 'project.json'))) {
      throw new Error(
        'This checkout is not linked to a Vercel project. Run "bun run vercel link" first.',
      );
    }
    ensureAuthenticated(vercelCli);
  }
}

function runAsync(command, args, { captureStdout = false, cwd = projectRoot, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: captureStdout ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    });
    let stdout = '';

    if (captureStdout) {
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', chunk => {
        stdout += chunk;
      });
    }

    child.on('error', error => {
      reject(new Error(`Could not start ${command}: ${error.message}`));
    });
    child.on('close', (code, signal) => {
      if (signal) {
        reject(Object.assign(new Error(`${command} was terminated by ${signal}.`), { stdout }));
      } else if (code !== 0) {
        reject(
          Object.assign(new Error(`${command} exited with status ${code ?? 'unknown'}.`), {
            stdout,
          }),
        );
      } else {
        resolve(stdout);
      }
    });
  });
}

function checkpointDirectory() {
  const commonDir = runSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  return join(commonDir.trim(), 'release-checkpoints');
}

function isReleaseId(id) {
  return id === legacyId || uuidPattern.test(id);
}

function checkpointPath(directory, id) {
  if (!isReleaseId(id)) throw new Error(`Invalid release ID "${id}".`);
  return join(directory, `${id}.json`);
}

function localArchivePath(path, platform) {
  return join(`${path}.artifacts`, platform === 'ios' ? 'app.ipa' : 'app.aab');
}

function validPreparedTarget(path, release, platform, target) {
  if (platform === 'web') return target.workspace === releaseWorkspace(path, 'web');
  if (release.buildMode === 'local') {
    return (
      target.archivePath === localArchivePath(path, platform) &&
      /^[a-f0-9]{64}$/.test(target.sha256)
    );
  }
  return uuidPattern.test(target.buildId);
}

function readRelease(directory, id) {
  const path = checkpointPath(directory, id);
  if (!existsSync(path)) throw new Error(`Release "${id}" was not found.`);
  const release = JSON.parse(readFileSync(path, 'utf8'));
  const targets = Object.entries(release?.targets ?? {});
  if (
    release?.schemaVersion !== 1 ||
    (release.buildMode !== undefined && !['local', 'cloud'].includes(release.buildMode)) ||
    (release.submitMode !== undefined && !['eas', 'direct'].includes(release.submitMode)) ||
    (release.submitMode === 'direct' && release.buildMode !== 'local') ||
    release.id !== id ||
    !commitPattern.test(release.gitHead) ||
    typeof release.version !== 'string' ||
    targets.length === 0 ||
    targets.some(([platform, target]) => {
      if (!platforms.includes(platform) || !Object.values(phase).includes(target?.phase))
        return true;
      return (
        [phase.prepared, phase.publishing, phase.published].includes(target.phase) &&
        !validPreparedTarget(path, release, platform, target)
      );
    })
  ) {
    throw new Error(`Invalid or unsupported release checkpoint at ${path}.`);
  }
  return release;
}

function listReleases(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter(name => name.endsWith('.json') && isReleaseId(name.slice(0, -5)))
    .map(name => readRelease(directory, name.slice(0, -5)));
}

function isComplete(release) {
  return Object.values(release.targets).every(target => target.phase === phase.published);
}

function selectRelease(directory, id) {
  if (id) return id;
  const unfinished = listReleases(directory).filter(release => !isComplete(release));
  if (unfinished.length === 0) throw new Error('No unfinished releases.');
  if (unfinished.length > 1) {
    throw new Error(
      `Pass one unfinished release ID: ${unfinished.map(release => release.id).join(', ')}.`,
    );
  }
  return unfinished[0].id;
}

async function withReleaseLock(directory, id, operation) {
  const path = checkpointPath(directory, id);
  const lock = `${path}.lock`;
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  try {
    mkdirSync(lock);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error(
      `Release "${id}" is locked. If the previous release process and its CLI children have stopped, remove the empty lock directory at ${lock} and resume.`,
    );
  }

  try {
    return await operation(path);
  } finally {
    rmdirSync(lock);
  }
}

function writeCheckpoint(path, release) {
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(release, null, 2)}\n`, { mode: 0o600, flush: true });
  renameSync(temporary, path);
}

function updateTarget(path, release, platform, state) {
  const targets = { ...release.targets, [platform]: state };
  writeCheckpoint(path, { ...release, targets });
  release.targets = targets;
}

function newRelease(
  id,
  version,
  gitHead,
  selectedPlatforms,
  { buildMode = 'cloud', submitMode = 'eas' } = {},
) {
  return {
    schemaVersion: 1,
    id,
    version,
    gitHead,
    buildMode,
    submitMode,
    targets: Object.fromEntries(
      selectedPlatforms.map(platform => [platform, { phase: phase.pending }]),
    ),
  };
}

function parseBuild(stdout, platform) {
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error(`EAS returned invalid JSON for the ${platform} build.`);
  }
  const records = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.builds)
      ? parsed.builds
      : [parsed];
  const matches = records.filter(
    record => typeof record?.platform === 'string' && record.platform.toLowerCase() === platform,
  );
  if (matches.length !== 1 || !uuidPattern.test(matches[0].id)) {
    throw new Error(`EAS did not return exactly one ${platform} build ID.`);
  }
  return matches[0];
}

function verifyBuild(build, platform, version, gitHead, expectedId = build.id) {
  if (build.id !== expectedId || build.status !== 'FINISHED') {
    throw new Error(
      `Expected FINISHED ${platform} build ${expectedId}. EAS returned ${build.id} with status ${build.status}.`,
    );
  }
  if (
    build.buildProfile !== 'production' ||
    build.distribution !== 'STORE' ||
    build.appVersion !== version ||
    build.gitCommitHash !== gitHead
  ) {
    throw new Error(
      `EAS ${platform} build ${build.id} must be a production store build for ${version} at ${gitHead}.`,
    );
  }
}

async function prepareMobile(platform, release, cwd) {
  let build;
  try {
    const stdout = await runAsync(
      'eas',
      ['build', '--platform', platform, '--profile', 'production', '--json', '--wait'],
      { cwd, captureStdout: true },
    );
    build = parseBuild(stdout, platform);
  } catch (error) {
    if (error.stdout) {
      try {
        error.buildId = parseBuild(error.stdout, platform).id;
      } catch {}
    }
    throw error;
  }
  try {
    verifyBuild(build, platform, release.version, release.gitHead);
  } catch (error) {
    error.buildId = build.id;
    throw error;
  }
  return { buildId: build.id };
}

function hasLocalArchive(archivePath) {
  const archive = statSync(archivePath, { throwIfNoEntry: false });
  return archive?.isFile() && archive.size > 0;
}

async function archiveChecksum(archivePath) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(archivePath)) hash.update(chunk);
  return hash.digest('hex');
}

async function prepareLocalMobile(path, platform, cwd) {
  const archivePath = localArchivePath(path, platform);
  await mkdir(dirname(archivePath), { recursive: true, mode: 0o700 });
  await rm(archivePath, { force: true });
  await runAsync(
    'eas',
    [
      'build',
      '--platform',
      platform,
      '--profile',
      'production',
      '--local',
      '--output',
      archivePath,
      '--non-interactive',
    ],
    { cwd },
  );
  if (!hasLocalArchive(archivePath)) {
    throw new Error(`EAS did not produce a local archive at ${archivePath}.`);
  }
  if (platform === 'android') {
    // Play Console reads the R8 mapping embedded in the AAB.
    runSync('unzip', [
      '-l',
      archivePath,
      'BUNDLE-METADATA/com.android.tools.build.obfuscation/proguard.map',
    ]);
  }
  return { archivePath, sha256: await archiveChecksum(archivePath) };
}

function releaseWorkspace(path, purpose) {
  const directoryKey = createHash('sha256').update(dirname(path)).digest('hex').slice(0, 16);
  return join(
    homedir(),
    '.cache',
    'full-frills-balance',
    'release-worktrees',
    directoryKey,
    `${basename(path, '.json')}-${purpose}`,
  );
}

function hasWebOutput(workspace) {
  return statSync(join(workspace, '.vercel', 'output'), { throwIfNoEntry: false })?.isDirectory();
}

function ensurePinnedWorkspace(workspace, gitHead) {
  if (!existsSync(join(workspace, '.git'))) {
    mkdirSync(dirname(workspace), { recursive: true, mode: 0o700 });
    runSync('git', ['worktree', 'add', '--force', '--detach', workspace, gitHead]);
  }
  const actualHead = runSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: workspace }).trim();
  if (actualHead !== gitHead) {
    throw new Error(`Release worktree at ${workspace} must be at ${gitHead}.`);
  }
  return workspace;
}

async function linkWorkspaceDependencies(cwd) {
  const dependencies = join(projectRoot, 'node_modules');
  const workspaceDependencies = join(cwd, 'node_modules');
  if (!existsSync(workspaceDependencies)) {
    if (!existsSync(dependencies)) {
      throw new Error('Run bun install before preparing an EAS workspace.');
    }
    await symlink(dependencies, workspaceDependencies, 'junction');
  }
}

async function prepareSubmitWorkspace(workspace, gitHead) {
  const cwd = ensurePinnedWorkspace(workspace, gitHead);
  await linkWorkspaceDependencies(cwd);
  return cwd;
}

async function prepareWeb(workspace, gitHead) {
  const cwd = ensurePinnedWorkspace(workspace, gitHead);
  if (runSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd }).trim()) {
    throw new Error(
      `The release web worktree at ${workspace} has tracked changes or untracked files. Resolve them before retrying.`,
    );
  }
  await mkdir(join(workspace, '.vercel'), { recursive: true });
  const link = join('.vercel', 'project.json');
  if (!existsSync(join(workspace, link)))
    await copyFile(join(projectRoot, link), join(workspace, link));
  await rm(join(workspace, '.vercel', 'output'), { recursive: true, force: true });
  await runAsync(vercelCli, ['pull', '--yes', '--environment=production'], { cwd });
  await runAsync(vercelCli, ['build', '--prod'], { cwd });
  if (!hasWebOutput(workspace)) throw new Error('Vercel did not create .vercel/output.');
  return { workspace };
}

function needsPreparation(release, platform) {
  const target = release.targets[platform];
  if (platform !== 'web' && release.buildMode !== 'local') {
    return target.phase === phase.pending;
  }
  if (target.phase === phase.prepared) {
    return platform === 'web' ? !hasWebOutput(target.workspace) : !hasLocalArchive(target.archivePath);
  }
  return [phase.pending, phase.preparing, phase.prepareFailed].includes(target.phase);
}

async function prepareTarget(path, release, platform) {
  const artifact = platform === 'web' ? { workspace: releaseWorkspace(path, 'web') } : {};
  const buildWorkspace = artifact.workspace
    ? undefined
    : mkdtempSync(join(tmpdir(), `full-frills-release-${platform}-`));
  try {
    if (buildWorkspace) {
      // EAS changes local Git config while archiving. Give each build its own clone.
      runSync('git', ['clone', '--no-checkout', projectRoot, buildWorkspace]);
      runSync('git', ['checkout', '--detach', release.gitHead], { cwd: buildWorkspace });
      await linkWorkspaceDependencies(buildWorkspace);
    }

    updateTarget(path, release, platform, { ...artifact, phase: phase.preparing });
    let prepared;
    try {
      if (platform === 'web') {
        prepared = await prepareWeb(artifact.workspace, release.gitHead);
      } else if (release.buildMode === 'local') {
        prepared = await prepareLocalMobile(path, platform, buildWorkspace);
      } else {
        prepared = await prepareMobile(platform, release, buildWorkspace);
      }
    } catch (error) {
      if (error.buildId) artifact.buildId = error.buildId;
      updateTarget(path, release, platform, {
        ...artifact,
        phase: phase.prepareFailed,
        lastError: error.message,
      });
      throw error;
    }
    updateTarget(path, release, platform, { ...prepared, phase: phase.prepared });
    const source = mobileArtifactLabel(prepared);
    console.log(`${platform} prepared${source ? ` with ${source}` : ''}.`);
  } finally {
    if (buildWorkspace) {
      await rm(buildWorkspace, { recursive: true, force: true }).catch(error => {
        console.error(
          `Could not remove temporary EAS checkout at ${buildWorkspace}. ${error.message}`,
        );
      });
    }
  }
}

function mobileArtifactLabel({ buildId, archivePath }) {
  if (archivePath) return archivePath;
  if (buildId) return `EAS build ${buildId}`;
  return '';
}

async function confirmPublish(release, selectedPlatforms) {
  const destinations = {
    ios: 'App Store Connect upload',
    android: 'Google Play internal track',
    web: 'Vercel production deployment',
  };
  console.log(`Ready to publish version ${release.version} at ${release.gitHead}.`);
  for (const platform of selectedPlatforms) {
    const source = mobileArtifactLabel(release.targets[platform]);
    const method = release.submitMode === 'direct' && platform !== 'web' ? ' directly' : '';
    console.log(`${platform}: ${destinations[platform]}${method}${source ? ` (${source})` : ''}`);
  }

  return confirmWithWord('Type "publish" to submit these targets: ', 'publish');
}

function submitDirect(platform, target, configDir) {
  const args = [directSubmitScript[platform], '--config-dir', configDir];
  const env = { ...process.env };
  if (platform === 'ios') {
    args.push('--confirmed');
    env.IOS_IPA_PATH = target.archivePath;
    env.IOS_IPA_SHA256 = target.sha256;
  } else {
    env.ANDROID_AAB_PATH = target.archivePath;
  }
  return runAsync(process.execPath, args, { env });
}

async function publishTarget(path, release, platform, cwd) {
  const { lastError, ...target } = release.targets[platform];
  updateTarget(path, release, platform, { ...target, phase: phase.publishing });
  try {
    if (platform === 'web') {
      await runAsync(vercelCli, ['deploy', '--prebuilt', '--prod', '--yes'], { cwd });
    } else if (release.submitMode === 'direct') {
      await submitDirect(platform, target, cwd);
    } else {
      await runAsync(
        'eas',
        [
          'submit',
          '--platform',
          platform,
          '--profile',
          'production',
          ...(release.buildMode === 'local'
            ? ['--path', target.archivePath]
            : ['--id', target.buildId]),
          '--non-interactive',
          '--wait',
        ],
        { cwd },
      );
    }
  } catch (error) {
    updateTarget(path, release, platform, {
      ...target,
      phase: phase.publishing,
      lastError: error.message,
    });
    throw error;
  }
  updateTarget(path, release, platform, { ...target, phase: phase.published });
  console.log(`${platform} publish completed.`);
}

async function runTargets(selectedPlatforms, action, operation) {
  const results = await Promise.allSettled(selectedPlatforms.map(operation));
  let failed = false;
  for (const [index, result] of results.entries()) {
    if (result.status === 'rejected') {
      console.error(`${selectedPlatforms[index]} ${action} failed. ${result.reason.message}`);
      failed = true;
    }
  }
  return !failed;
}

function reconcilePublish(path, release, reconciliationValues = []) {
  const reconciliations = Array.isArray(reconciliationValues)
    ? reconciliationValues
    : [reconciliationValues];
  if (reconciliations.length === 0) return;

  const updates = {};
  for (const reconciliation of reconciliations) {
    const match = /^(ios|android|web)=(prepared|published)$/.exec(reconciliation);
    if (!match) throw new Error('Use --reconcile <platform>=prepared or <platform>=published.');
    const [, platform, outcome] = match;
    if (Object.hasOwn(updates, platform)) {
      throw new Error(`Reconcile ${platform} only once per command.`);
    }
    const target = release.targets[platform];
    if (target?.phase !== phase.publishing) {
      throw new Error(`${platform} has no uncertain publish.`);
    }
    const { lastError, ...artifact } = target;
    updates[platform] = { ...artifact, phase: outcome };
  }

  const targets = { ...release.targets, ...updates };
  writeCheckpoint(path, { ...release, targets });
  release.targets = targets;
}

function cleanupWorkspaces(path) {
  for (const purpose of ['web', 'submit']) {
    const workspace = releaseWorkspace(path, purpose);
    if (!existsSync(workspace)) continue;
    try {
      runSync('git', ['worktree', 'remove', workspace]);
    } catch (error) {
      console.error(
        `Could not remove the completed release's worktree at ${workspace}. ${error.message}`,
      );
    }
  }
}

async function continueRelease(path, release, { reconcile, submit } = {}) {
  validateSubmitMode(submit, release.buildMode);
  reconcilePublish(path, release, reconcile);
  if (isComplete(release)) {
    console.log(`Release ${release.id} is complete.`);
    cleanupWorkspaces(path);
    return;
  }

  const resumeCommand = `bun run release:resume ${release.id}`;
  try {
    const selected = platforms.filter(platform => release.targets[platform]);
    const remaining = selected.filter(
      platform => release.targets[platform].phase !== phase.published,
    );
    for (const platform of remaining) {
      const { phase: currentPhase, lastError } = release.targets[platform];
      if (currentPhase === phase.publishing) {
        const service = platform === 'web'
          ? 'Vercel'
          : release.submitMode === 'direct'
            ? 'the destination store'
            : 'EAS Submit and the destination store';
        throw new Error(
          `${platform} publish outcome requires verification in ${service}. Run ${resumeCommand} --reconcile ${platform}=published after confirming completion, or use ${platform}=prepared after confirming it is safe to retry.`,
        );
      }
      if (
        platform !== 'web' &&
        release.buildMode !== 'local' &&
        [phase.preparing, phase.prepareFailed].includes(currentPhase)
      ) {
        throw new Error(
          `${platform} preparation is blocked. Check the original build in the EAS dashboard. Resume will not start another paid build.${lastError ? ` Last error: ${lastError}` : ''}`,
        );
      }
    }

    requireTerminal();
    if (versionAtCommit(release.gitHead) !== release.version) {
      throw new Error(`Version at ${release.gitHead} does not match the release checkpoint.`);
    }
    const mobile = remaining.filter(platform => platform !== 'web');
    const submitMode = submit ?? release.submitMode ?? 'eas';
    const direct = submitMode === 'direct';
    const prepare = remaining.filter(platform => needsPreparation(release, platform));
    if (prepare.some(platform => platform !== 'web') && requireCleanHead() !== release.gitHead) {
      throw new Error(
        `Check out the pinned commit ${release.gitHead} before starting pending EAS builds.`,
      );
    }
    const webWorkspace = releaseWorkspace(path, 'web');
    checkServices(
      remaining,
      prepare.includes('web') && !existsSync(join(webWorkspace, '.vercel', 'project.json')),
      direct ? prepare.some(platform => platform !== 'web') : mobile.length > 0,
    );
    if (direct) {
      for (const platform of mobile) {
        runSync(process.execPath, [directSubmitScript[platform], '--check']);
      }
    }
    if (submitMode !== release.submitMode) {
      writeCheckpoint(path, { ...release, submitMode });
      release.submitMode = submitMode;
    }
    if (release.buildMode === 'local' && prepare.includes('ios')) {
      await prepareIosKeychainSearchList();
    }
    console.log(`Release ${release.id} for ${release.version} at ${release.gitHead}.`);
    const prepared = await runTargets(prepare, 'preparation', platform =>
      prepareTarget(path, release, platform),
    );
    if (!prepared) throw new Error('Finish preparing every target before publishing.');
    if (remaining.includes('web')) ensurePinnedWorkspace(webWorkspace, release.gitHead);
    const easSubmitWorkspace = !direct && mobile.length > 0
      ? await prepareSubmitWorkspace(releaseWorkspace(path, 'submit'), release.gitHead)
      : undefined;
    if (!(await confirmPublish(release, remaining))) {
      console.log('Publication deferred.');
      return;
    }
    if (remaining.includes('web') && !hasWebOutput(webWorkspace)) {
      throw new Error('The prepared Vercel output is missing. Resume to rebuild web.');
    }
    if (release.buildMode === 'local') {
      for (const platform of mobile) {
        const { archivePath, sha256 } = release.targets[platform];
        if (!hasLocalArchive(archivePath)) {
          throw new Error(`The prepared ${platform} archive is missing. Resume to rebuild it.`);
        }
        if ((await archiveChecksum(archivePath)) !== sha256) {
          throw new Error(
            `The prepared ${platform} archive changed. Move it out of ${archivePath} and resume to rebuild it.`,
          );
        }
      }
    }

    const directConfigDir = direct && mobile.length > 0
      ? mkdtempSync(join(tmpdir(), 'full-frills-submit-config-'))
      : undefined;
    let published;
    try {
      if (directConfigDir) {
        for (const file of ['app-variants.json', 'eas.json']) {
          const content = runSync('git', ['show', `${release.gitHead}:${file}`]);
          writeFileSync(join(directConfigDir, file), content);
        }
      }
      const submitWorkspace = directConfigDir ?? easSubmitWorkspace;
      published = await runTargets(remaining, 'publish', platform =>
        publishTarget(path, release, platform, platform === 'web' ? webWorkspace : submitWorkspace),
      );
    } finally {
      if (directConfigDir) {
        await rm(directConfigDir, { recursive: true, force: true }).catch(error => {
          console.error(
            `Could not remove temporary submit config at ${directConfigDir}. ${error.message}`,
          );
        });
      }
    }
    if (!published)
      throw new Error(`Inspect partial publication with bun run release:status ${release.id}.`);

    console.log(`All selected publish commands completed for ${release.version}.`);
    cleanupWorkspaces(path);
  } finally {
    if (!isComplete(release)) console.log(`Resume with ${resumeCommand}`);
  }
}

async function adoptRelease(path, id, iosId, androidId) {
  if (existsSync(path))
    throw new Error(`Release ${id} already exists. Inspect it with bun run release:status ${id}.`);
  ensureCli('eas');
  ensureAuthenticated('eas');
  const cwd = mkdtempSync(join(tmpdir(), 'full-frills-release-adopt-'));
  let ios;
  let android;
  try {
    // EAS build:view evaluates app config even for a specific ID. Use a static lookup project.
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'full-frills-balance' }));
    writeFileSync(
      join(cwd, 'app.json'),
      JSON.stringify({
        expo: {
          name: 'Full Frills Balance',
          slug: 'full-frills-balance',
          extra: { eas: { projectId: easProjectId } },
        },
      }),
    );
    const env = { ...process.env, EAS_NO_VCS: '1', EAS_PROJECT_ROOT: cwd };
    ios = parseBuild(
      await runAsync('eas', ['build:view', iosId, '--json'], { cwd, env, captureStdout: true }),
      'ios',
    );
    android = parseBuild(
      await runAsync('eas', ['build:view', androidId, '--json'], { cwd, env, captureStdout: true }),
      'android',
    );
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
  if (ios.project?.id !== easProjectId || android.project?.id !== easProjectId) {
    throw new Error('Both adopted builds must belong to the Full Frills Balance EAS project.');
  }
  const gitHead = ios.gitCommitHash;
  if (!commitPattern.test(gitHead) || gitHead !== android.gitCommitHash) {
    throw new Error('The adopted builds must share a full Git commit hash.');
  }
  runSync('git', ['cat-file', '-e', `${gitHead}^{commit}`]);
  verifyBuild(ios, 'ios', legacyVersion, gitHead, iosId);
  verifyBuild(android, 'android', legacyVersion, gitHead, androidId);
  if (versionAtCommit(gitHead) !== legacyVersion) {
    throw new Error(`The adopted commit must pin app version ${legacyVersion}.`);
  }

  const release = newRelease(id, legacyVersion, gitHead, platforms);
  release.targets.ios = { phase: phase.prepared, buildId: ios.id };
  release.targets.android = { phase: phase.prepared, buildId: android.id };
  writeCheckpoint(path, release);
  console.log(`Adopted release ${id} at ${gitHead}. Resume with bun run release:resume ${id}`);
}

function parseCommand(command, args) {
  if (command === 'start') return parseSelection(args);
  const options = { help: { type: 'boolean', short: 'h' } };
  if (command === 'adopt') {
    Object.assign(options, {
      'ios-id': { type: 'string' },
      'android-id': { type: 'string' },
      web: { type: 'boolean' },
    });
  }
  if (command === 'resume') {
    options.reconcile = { type: 'string', multiple: true };
    options.submit = { type: 'string' };
  }

  const { values, positionals } = parseArgs({
    args,
    options,
    allowPositionals: command !== 'adopt',
  });
  if (values.help) return { help: true };
  if (positionals.length > 1) throw new Error('Pass at most one release ID.');
  if (
    command === 'adopt' &&
    (!uuidPattern.test(values['ios-id']) || !uuidPattern.test(values['android-id']) || !values.web)
  ) {
    throw new Error('Pass both EAS build IDs and --web to adopt the legacy release.');
  }
  return { id: positionals[0], values };
}

async function main() {
  const args = process.argv.slice(2);
  const command = ['adopt', 'resume', 'status'].includes(args[0]) ? args.shift() : 'start';
  let selection;
  try {
    selection = parseCommand(command, args);
  } catch (error) {
    console.error(`${error.message}\n\n${USAGE[command]}`);
    process.exitCode = 2;
    return;
  }

  if (selection.help) {
    console.log(USAGE[command]);
    return;
  }

  const directory = checkpointDirectory();
  if (command === 'status') {
    const releases = selection.id ? readRelease(directory, selection.id) : listReleases(directory);
    console.log(JSON.stringify(releases, null, 2));
    return;
  }
  if (command === 'adopt') {
    const id = legacyId;
    await withReleaseLock(directory, id, path =>
      adoptRelease(path, id, selection.values['ios-id'], selection.values['android-id']),
    );
    return;
  }
  if (command === 'resume') {
    const id = selectRelease(directory, selection.id);
    await withReleaseLock(directory, id, path =>
      continueRelease(path, readRelease(directory, id), selection.values),
    );
    return;
  }

  requireTerminal();
  const gitHead = requireCleanHead();
  runSync('node', ['scripts/app-version.mjs', 'check'], { stdio: 'inherit' });
  const release = newRelease(
    randomUUID(),
    versionAtCommit(gitHead),
    gitHead,
    selection.platforms,
    selection,
  );
  await withReleaseLock(directory, release.id, async path => {
    writeCheckpoint(path, release);
    await continueRelease(path, release);
  });
}

main().catch(error => {
  console.error(`Release failed. ${error.message}`);
  process.exitCode = 1;
});
