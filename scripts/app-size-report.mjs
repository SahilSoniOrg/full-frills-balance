#!/usr/bin/env node
/**
 * Measure an `expo export` output directory and print a markdown report.
 *
 * One measurement type per run: this script only covers the JavaScript/asset
 * export. APK/AAB and installed sizes are different measurements and are
 * tracked separately (see docs/operations/app-size.md).
 *
 * Usage:
 *   node scripts/app-size-report.mjs <export-directory> [--json] [--top <n>]
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const args = process.argv.slice(2);
const exportDir = args.find(argument => !argument.startsWith('--'));
const asJson = args.includes('--json');
const topIndex = args.indexOf('--top');
const topCount = topIndex === -1 ? 10 : Number(args[topIndex + 1]);

if (!exportDir) {
  console.error('Usage: node scripts/app-size-report.mjs <export-directory> [--json] [--top <n>]');
  process.exit(2);
}

if (!fs.existsSync(exportDir)) {
  console.error(`Export directory not found: ${exportDir}`);
  process.exit(2);
}

// Exports emit `.hbc` (Hermes bytecode) by default; `--no-bytecode` emits `.js`.
const isMap = file => file.endsWith('.map');
const isBundle = file => (file.endsWith('.hbc') || file.endsWith('.js')) && !isMap(file);
const isTextBundle = file => file.endsWith('.js') && !isMap(file);

const files = [];
function walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(absolutePath);
    else files.push(absolutePath);
  }
}
walk(exportDir);

const byExtension = new Map();
for (const file of files) {
  const extension = path.extname(file).toLowerCase() || '(none)';
  const size = fs.statSync(file).size;
  const entry = byExtension.get(extension) ?? { count: 0, bytes: 0 };
  entry.count += 1;
  entry.bytes += size;
  byExtension.set(extension, entry);
}

const bundles = files.filter(isBundle);
const bundleBytes = bundles.reduce((total, file) => total + fs.statSync(file).size, 0);
// Gzip only applies to text bundles; Hermes bytecode is already compressed.
const bundleGzipBytes = bundles
  .filter(isTextBundle)
  .reduce((total, file) => total + zlib.gzipSync(fs.readFileSync(file), { level: 9 }).length, 0);
const bundleFormat = bundles.some(file => file.endsWith('.hbc')) ? 'Hermes bytecode' : 'JavaScript (minified)';

const assets = files.filter(file => file.includes(`${path.sep}assets${path.sep}`) && !isMap(file));
const assetBytes = assets.reduce((total, file) => total + fs.statSync(file).size, 0);

// `.map` files are analysis-only and are never shipped.
const shippedBytes = files.filter(file => !isMap(file)).reduce((total, file) => total + fs.statSync(file).size, 0);

const topAssets = assets
  .map(file => ({ file: path.relative(exportDir, file), bytes: fs.statSync(file).size }))
  .sort((a, b) => b.bytes - a.bytes)
  .slice(0, topCount);

const metadataPath = path.join(exportDir, 'metadata.json');
const metadata = fs.existsSync(metadataPath) ? JSON.parse(fs.readFileSync(metadataPath, 'utf8')) : null;

const formatBytes = bytes => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const report = {
  exportDir,
  measuredAt: new Date().toISOString(),
  bundle: {
    format: bundleFormat,
    files: bundles.map(file => path.relative(exportDir, file)),
    bytes: bundleBytes,
    gzipBytes: bundleGzipBytes,
  },
  assets: { count: assets.length, bytes: assetBytes },
  shipped: { bytes: shippedBytes },
  byExtension: Object.fromEntries(
    [...byExtension.entries()].sort((a, b) => b[1].bytes - a[1].bytes),
  ),
  topAssets,
  exporter: metadata?.bundler ?? null,
};

if (asJson) {
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

console.log(`# App size report — ${exportDir}`);
console.log('');
console.log(`Measured: ${report.measuredAt}`);
console.log('');
console.log('| Measurement | Size |');
console.log('| --- | --- |');
console.log(`| JS bundle (${bundleFormat}) | ${formatBytes(bundleBytes)} |`);
if (bundleGzipBytes > 0) console.log(`| JS bundle (gzip) | ${formatBytes(bundleGzipBytes)} |`);
console.log(`| Assets (${assets.length} files) | ${formatBytes(assetBytes)} |`);
console.log(`| Export total (excluding source maps) | ${formatBytes(shippedBytes)} |`);
console.log('');
console.log(`## Largest assets`);
console.log('');
console.log('| Asset | Size |');
console.log('| --- | --- |');
for (const asset of topAssets) console.log(`| \`${asset.file}\` | ${formatBytes(asset.bytes)} |`);
console.log('');
console.log('## By extension');
console.log('');
console.log('| Extension | Files | Total |');
console.log('| --- | --- | --- |');
for (const [extension, entry] of Object.entries(report.byExtension)) {
  console.log(`| ${extension} | ${entry.count} | ${formatBytes(entry.bytes)} |`);
}
