import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const migrationsDir = path.join(root, 'supabase', 'migrations');

if (!fs.existsSync(migrationsDir)) {
  throw new Error(`Missing migrations directory: ${migrationsDir}`);
}

const entries = fs
  .readdirSync(migrationsDir)
  .filter(name => !name.startsWith('.'))
  .sort();

const baseline = [
  '20261212000000_workplace_identity_access.sql',
  '20261212000100_workplace_snapshots_and_lifecycle.sql',
  '20261212000200_workplace_incremental_sync.sql',
];
assert.deepEqual(
  entries.slice(0, baseline.length),
  baseline,
  'The three Workplace Sync baseline migrations must precede all later migrations.',
);

const MIGRATION_PATTERN = /^(\d{14})_([a-z0-9_]+)\.sql$/;
let previousTimestamp = null;
let previousFile = null;
let sawPgCronPurgeSchedule = false;
let sawCompatibilityMatrix = false;

for (const file of entries) {
  const match = file.match(MIGRATION_PATTERN);
  assert.ok(
    match,
    `Invalid migration filename "${file}". Expected YYYYMMDDHHMMSS_snake_case.sql.`,
  );

  const timestamp = match[1];
  if (previousTimestamp !== null) {
    assert.ok(
      timestamp > previousTimestamp,
      `Migration ordering violation: "${file}" (${timestamp}) must sort strictly after "${previousFile}" (${previousTimestamp}).`,
    );
  }
  previousTimestamp = timestamp;
  previousFile = file;

  const fullPath = path.join(migrationsDir, file);
  const sql = fs.readFileSync(fullPath, 'utf8');
  assert.ok(sql.trim().length > 0, `Migration "${file}" must not be empty.`);

  const lines = sql.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('--')) continue;
    const isDestructive =
      /\bdrop\s+table\b/i.test(trimmed) || /\bdrop\s+column\b/i.test(trimmed);
    if (isDestructive && !line.includes('-- allow-destructive-migration:')) {
      throw new Error(
        `Non-additive migration statement in ${file}:${i + 1}: "${trimmed}". ` +
          'Phase 1 migrations must be additive before client rollout (or annotate with -- allow-destructive-migration: <reason>).',
      );
    }
  }

  if (sql.includes("cron.schedule") && sql.includes("purge-expired-cloud-workplaces")) {
    sawPgCronPurgeSchedule = true;
  }
  if (sql.includes("get_sync_compatibility_matrix")) {
    sawCompatibilityMatrix = true;
  }
}

assert.ok(
  sawPgCronPurgeSchedule,
  'Expected pg_cron schedule for purge-expired-cloud-workplaces in supabase/migrations/.',
);
assert.ok(
  sawCompatibilityMatrix,
  'Expected get_sync_compatibility_matrix() in supabase/migrations/.',
);

// Credential isolation check: never expose service-role credentials to the Expo app bundle.
const forbiddenClientPatterns = [
  /EXPO_PUBLIC_[A-Z0-9_]*SERVICE_ROLE/i,
  /SUPABASE_SERVICE_ROLE_KEY/,
];

function scanClientFiles(targetPath) {
  if (!fs.existsSync(targetPath)) return;
  const stat = fs.statSync(targetPath);
  if (stat.isDirectory()) {
    for (const child of fs.readdirSync(targetPath)) {
      if (child === '__tests__' || child === 'node_modules') continue;
      scanClientFiles(path.join(targetPath, child));
    }
    return;
  }
  if (!/\.(ts|tsx|js|jsx|json)$/.test(targetPath)) return;
  const content = fs.readFileSync(targetPath, 'utf8');
  for (const pattern of forbiddenClientPatterns) {
    if (pattern.test(content)) {
      throw new Error(
        `Credential isolation violation: ${path.relative(root, targetPath)} matches ${pattern}`,
      );
    }
  }
}

scanClientFiles(path.join(root, 'src'));
scanClientFiles(path.join(root, 'app'));
scanClientFiles(path.join(root, 'app.config.ts'));
scanClientFiles(path.join(root, 'eas.json'));

// Upload flag gate check: cloudWorkplaceUploadEnabled must remain env-gated, never hardcoded true.
const appConfigPath = path.join(root, 'src', 'constants', 'app-config.ts');
const appConfigContent = fs.readFileSync(appConfigPath, 'utf8');
assert.ok(
  /cloudWorkplaceUploadEnabled:\s*process\.env\.EXPO_PUBLIC_ENABLE_CLOUD_WORKPLACE_UPLOAD\s*===\s*'1'/.test(
    appConfigContent,
  ),
  'AppConfig.features.cloudWorkplaceUploadEnabled must stay gated by EXPO_PUBLIC_ENABLE_CLOUD_WORKPLACE_UPLOAD === "1".',
);

console.log(
  `Sync migration and rollout guard checks passed (${entries.length} ordered additive migrations, pg_cron purge scheduled, compatibility matrix present, zero service-role client exposure).`,
);
