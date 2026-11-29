import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const platforms = ['ios', 'android', 'web'];
const USAGE = `Usage: bun run release [--ios] [--android] [--web]

Select at least one production target. Builds are prepared before any target is published.

Options:
  --ios       Build and submit the production iOS app
  --android   Build and submit the production Android app
  --web       Build and deploy the production web app through Vercel
  -h, --help  Show this help`;

function parseSelection(argv) {
  const seenPlatforms = new Set();
  for (const argument of argv) {
    const match = /^--(ios|android|web)(?:=|$)/.exec(argument);
    if (!match) continue;
    if (seenPlatforms.has(match[1])) {
      throw new Error(`Option "--${match[1]}" may only be provided once.`);
    }
    seenPlatforms.add(match[1]);
  }

  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      ios: { type: 'boolean' },
      android: { type: 'boolean' },
      web: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
    allowPositionals: false,
    strict: true,
  });

  if (positionals.length > 0) throw new Error('Unexpected positional arguments.');
  if (values.help) return { help: true, platforms: [] };

  const selectedPlatforms = platforms.filter((platform) => values[platform]);
  if (selectedPlatforms.length === 0) {
    throw new Error('Select at least one target with --ios, --android, or --web.');
  }

  return { help: false, platforms: selectedPlatforms };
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
      .map((value) => value.trim())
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

function ensureAuthenticated(command) {
  try {
    runSync(command, ['whoami'], { stdio: ['ignore', 'ignore', 'ignore'] });
  } catch {
    throw new Error(`${command} is not authenticated. Sign in before starting the release.`);
  }
}

function runPreflight(selectedPlatforms) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('An interactive terminal is required to confirm publication.');
  }

  const gitHead = runSync('git', ['rev-parse', '--verify', 'HEAD']).trim();
  if (!gitHead) throw new Error('This release requires a committed Git checkout.');

  const workingTree = runSync('git', ['status', '--porcelain', '--untracked-files=all']);
  if (workingTree.trim()) {
    throw new Error('Commit or remove working tree changes before starting a release.');
  }

  runSync('node', ['scripts/app-version.mjs', 'check'], { stdio: 'inherit' });
  const { version } = JSON.parse(readFileSync(join(projectRoot, 'app-version.json'), 'utf8'));
  if (typeof version !== 'string' || version.length === 0) {
    throw new Error('app-version.json must contain a non-empty version string.');
  }

  if (selectedPlatforms.some((platform) => platform === 'ios' || platform === 'android')) {
    ensureCli('eas');
    ensureAuthenticated('eas');
  }
  if (selectedPlatforms.includes('web')) {
    ensureCli('vercel');
    if (!existsSync(join(projectRoot, '.vercel', 'project.json'))) {
      throw new Error('This checkout is not linked to a Vercel project. Run "vercel link" first.');
    }
    ensureAuthenticated('vercel');
  }

  return { version, gitHead };
}

function runAsync(command, args, { captureStdout = false, cwd = projectRoot } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: captureStdout ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    });
    let stdout = '';

    if (captureStdout) {
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        stdout += chunk;
      });
    }

    child.on('error', (error) => {
      reject(new Error(`Could not start ${command}: ${error.message}`));
    });
    child.on('close', (code, signal) => {
      if (signal) {
        reject(new Error(`${command} was terminated by ${signal}.`));
      } else if (code !== 0) {
        reject(new Error(`${command} exited with status ${code ?? 'unknown'}.`));
      } else {
        resolve(stdout);
      }
    });
  });
}

function parseBuildId(stdout, platform) {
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
    (record) => typeof record?.platform === 'string' && record.platform.toLowerCase() === platform,
  );
  if (matches.length !== 1 || typeof matches[0]?.id !== 'string' || matches[0].id.length === 0) {
    throw new Error(`EAS did not return exactly one ${platform} build ID.`);
  }
  if (matches[0].status !== 'FINISHED') {
    throw new Error(
      `EAS ${platform} build ${matches[0].id} has status "${matches[0].status ?? 'unknown'}"; expected FINISHED.`,
    );
  }

  return matches[0].id;
}

async function prepareMobile(platform) {
  const stdout = await runAsync(
    'eas',
    [
      'build',
      '--platform',
      platform,
      '--profile',
      'production',
      '--json',
      '--wait',
    ],
    { captureStdout: true },
  );

  return { platform, buildId: parseBuildId(stdout, platform) };
}

async function createWebWorkspace(gitHead) {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'full-frills-release-web-'));
  const checkout = join(workspaceRoot, 'checkout');
  let worktreeAdded = false;

  try {
    runSync('git', ['worktree', 'add', '--detach', checkout, gitHead]);
    worktreeAdded = true;
    await mkdir(join(checkout, '.vercel'), { recursive: true });
    await copyFile(
      join(projectRoot, '.vercel', 'project.json'),
      join(checkout, '.vercel', 'project.json'),
    );
    return { root: workspaceRoot, cwd: checkout };
  } catch (error) {
    if (worktreeAdded) {
      try {
        runSync('git', ['worktree', 'remove', '--force', checkout]);
      } catch {}
    }
    await rm(workspaceRoot, { recursive: true, force: true });
    throw error;
  }
}

async function removeWebWorkspace(workspace) {
  try {
    runSync('git', ['worktree', 'remove', '--force', workspace.cwd]);
  } catch (error) {
    console.error(`Could not remove temporary web checkout: ${error.message}`);
  }
  try {
    await rm(workspace.root, { recursive: true, force: true });
  } catch (error) {
    console.error(`Could not remove temporary web files: ${error.message}`);
  }
}

async function prepareWeb(gitHead) {
  const workspace = await createWebWorkspace(gitHead);
  try {
    await runAsync('vercel', ['pull', '--yes', '--environment=production'], {
      cwd: workspace.cwd,
    });
    await runAsync('vercel', ['build', '--prod'], { cwd: workspace.cwd });
    if (!existsSync(join(workspace.cwd, '.vercel', 'output'))) {
      throw new Error('Vercel build completed without creating .vercel/output.');
    }
    return { platform: 'web', workspace };
  } catch (error) {
    await removeWebWorkspace(workspace);
    throw error;
  }
}

async function prepareTargets(selectedPlatforms, gitHead) {
  const jobs = selectedPlatforms.map((platform) =>
    platform === 'web' ? prepareWeb(gitHead) : prepareMobile(platform),
  );
  const results = await Promise.allSettled(jobs);
  const prepared = { buildIds: {}, web: false, webWorkspace: null };
  const failures = [];

  for (const [index, result] of results.entries()) {
    const platform = selectedPlatforms[index];
    if (result.status === 'rejected') {
      failures.push({ platform, error: result.reason.message });
    } else if (platform === 'web') {
      prepared.web = true;
      prepared.webWorkspace = result.value.workspace;
    } else {
      prepared.buildIds[platform] = result.value.buildId;
    }
  }

  return { prepared, failures };
}

function reportPreparation(selectedPlatforms, prepared, failures) {
  console.log('Preparation results:');
  for (const platform of selectedPlatforms) {
    const failure = failures.find((result) => result.platform === platform);
    if (failure) {
      console.error(`${platform} preparation failed: ${failure.error}`);
    } else if (platform === 'web') {
      console.log('web: Vercel production build ready');
    } else {
      console.log(`${platform}: EAS build ${prepared.buildIds[platform]} is FINISHED`);
    }
  }
}

async function confirmPublish({ version, gitHead, platforms, prepared }) {
  console.log('Ready to publish:');
  console.log(`Version: ${version}`);
  console.log(`Commit: ${gitHead}`);
  for (const platform of platforms) {
    if (platform === 'ios') console.log('ios: App Store Connect upload');
    if (platform === 'android') console.log('android: Google Play internal track');
    if (platform === 'web') console.log('web: Vercel production deployment');
    const buildId = prepared.buildIds[platform];
    if (buildId) console.log(`  EAS build ID: ${buildId}`);
  }

  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await terminal.question('Type "publish" to submit these targets: ');
    return answer.trim().toLowerCase() === 'publish';
  } finally {
    terminal.close();
  }
}

async function publishTargets(prepared, selectedPlatforms) {
  const missingBuild = selectedPlatforms.find(
    (platform) =>
      (platform === 'web' && !prepared.web) ||
      (platform !== 'web' && typeof prepared.buildIds[platform] !== 'string'),
  );
  if (missingBuild) throw new Error(`No prepared output is available for ${missingBuild}.`);

  const targets = selectedPlatforms.map((platform) => {
    if (platform === 'web') {
      return {
        platform,
        operation: runAsync('vercel', ['deploy', '--prebuilt', '--prod', '--yes'], {
          cwd: prepared.webWorkspace.cwd,
        }),
      };
    }

    const buildId = prepared.buildIds[platform];

    return {
      platform,
      operation: runAsync('eas', [
        'submit',
        '--platform',
        platform,
        '--profile',
        'production',
        '--id',
        buildId,
        '--non-interactive',
        '--wait',
      ]),
    };
  });

  const results = await Promise.allSettled(targets.map(({ operation }) => operation));
  return targets.map(({ platform }, index) => {
    const result = results[index];
    return result.status === 'fulfilled'
      ? { platform, status: 'published' }
      : { platform, status: 'failed', error: result.reason.message };
  });
}

async function main() {
  let selection;
  try {
    selection = parseSelection(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message}\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }

  if (selection.help) {
    console.log(USAGE);
    return;
  }

  let webWorkspace = null;
  try {
    const { version, gitHead } = runPreflight(selection.platforms);
    console.log(`Preparing ${selection.platforms.join(', ')} for ${version} at ${gitHead.slice(0, 12)}.`);
    const { prepared, failures } = await prepareTargets(selection.platforms, gitHead);
    webWorkspace = prepared.webWorkspace;
    reportPreparation(selection.platforms, prepared, failures);
    if (failures.length > 0) {
      console.error('No target was published because preparation did not finish for every selected target.');
      process.exitCode = 1;
      return;
    }

    const approved = await confirmPublish({
      version,
      gitHead,
      platforms: selection.platforms,
      prepared,
    });
    if (!approved) {
      console.log('Release cancelled before any target was published.');
      return;
    }

    const results = await publishTargets(prepared, selection.platforms);
    const publishFailures = results.filter((result) => result.status === 'failed');
    for (const result of results) {
      if (result.status === 'published') {
        console.log(`${result.platform} publish completed.`);
      } else {
        console.error(`${result.platform} publish failed: ${result.error}`);
      }
    }
    if (publishFailures.length > 0) {
      console.error('Some targets may already be published. Completed publishes are not rolled back.');
      process.exitCode = 1;
      return;
    }

    console.log(`All selected publish commands completed for ${version}.`);
  } catch (error) {
    console.error(`Release failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    if (webWorkspace) await removeWebWorkspace(webWorkspace);
  }
}

main();
