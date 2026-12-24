import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { walkDirectory } from './lib/source-walk.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function collectRouteFiles(appDirectory) {
  const routes = [];
  walkDirectory(
    appDirectory,
    (absolutePath, entry) => {
      const relativePath = path.relative(appDirectory, absolutePath);
      if (entry.isDirectory()) {
        if (relativePath && fs.existsSync(path.join(absolutePath, '_layout.tsx'))) {
          routes.push(relativePath.split(path.sep).join('/'));
        }
        return;
      }
      if (!/\.(?:tsx?|jsx?)$/.test(entry.name)) return;
      const routePath = relativePath
        .replace(/\.(?:tsx?|jsx?)$/, '')
        .split(path.sep)
        .join('/');
      if (routePath === '+native-intent') return; // Expo URL rewrite hook, not a screen.
      if (routePath === '_layout' || routePath.endsWith('/_layout')) return;
      routes.push(routePath);
    },
    { skipDotEntries: true },
  );
  return routes.sort();
}

export function getAppRouteNames(appDirectory) {
  return collectRouteFiles(appDirectory);
}

export function getManifestRouteNames(manifestPath) {
  const source = fs.readFileSync(manifestPath, 'utf8');
  const names = new Set();

  // Object route entries always declare presentation; nested switchFallback
  // destinations use name without presentation and must not count as routes.
  for (const match of source.matchAll(/\bname:\s*['"]([^'"]+)['"](?=[^}]*\bpresentation\s*:)/gs)) {
    names.add(match[1]);
  }
  // Tuple route entries may span lines when they carry a switchFallback object.
  for (const match of source.matchAll(/\[\s*['"]([^'"]+)['"]\s*,/g)) {
    names.add(match[1]);
  }

  // Primary leaf routes are generated from the same page registry used by
  // the navigator, so include its bare and group-qualified route names.
  const primaryPagesPath = path.join(path.dirname(manifestPath), 'primaryPages.ts');
  if (fs.existsSync(primaryPagesPath)) {
    const primaryPagesSource = fs.readFileSync(primaryPagesPath, 'utf8');
    for (const match of primaryPagesSource.matchAll(/routeName:\s*['"]([^'"]+)['"]/g)) {
      names.add(`(tabs)/${match[1]}`);
      if (match[1] === 'index') names.add(match[1]);
    }
  }

  return [...names].sort();
}

export function findRouteRegistryMismatches(appRoutes, manifestRoutes) {
  const manifest = new Set(manifestRoutes);
  const app = new Set(appRoutes);
  return {
    missingFromManifest: appRoutes.filter(route => !manifest.has(route)),
    missingFromApp: manifestRoutes.filter(route => !app.has(route)),
  };
}

export function checkRouteRegistryAgreement({
  appDirectory = path.join(ROOT, 'app'),
  manifestPath = path.join(ROOT, 'src/navigation/routeManifest.ts'),
} = {}) {
  const appRoutes = getAppRouteNames(appDirectory);
  const manifestRoutes = getManifestRouteNames(manifestPath);
  const mismatches = findRouteRegistryMismatches(appRoutes, manifestRoutes);
  return { appRoutes, manifestRoutes, ...mismatches };
}

function run() {
  const result = checkRouteRegistryAgreement();
  if (result.missingFromManifest.length || result.missingFromApp.length) {
    console.error('Route registry agreement FAILED:');
    if (result.missingFromManifest.length) {
      console.error(`Missing from routeManifest.ts: ${result.missingFromManifest.join(', ')}`);
    }
    if (result.missingFromApp.length) {
      console.error(`Missing from app/: ${result.missingFromApp.join(', ')}`);
    }
    process.exitCode = 1;
    return;
  }
  console.log(`Route registry agreement passed (${result.appRoutes.length} routes).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run();
}
