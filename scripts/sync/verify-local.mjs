import { createVerifyContext } from './checks/context.mjs';
import { runIdentityAccessChecks } from './checks/01-identity-access.mjs';
import { runSnapshotChecks } from './checks/02-snapshots.mjs';
import { runIncrementalSyncChecks } from './checks/03-incremental-sync.mjs';
import { runConflictChecks } from './checks/04-conflicts.mjs';
import { runOpaqueRecordChecks } from './checks/05-opaque-records.mjs';
import { runCloudDeletionChecks } from './checks/06-cloud-deletion.mjs';
import { runProtocolAndRealtimeChecks } from './checks/07-protocol-realtime.mjs';

const ctx = createVerifyContext();
const state = await runIdentityAccessChecks(ctx);
await runSnapshotChecks(ctx);
await runIncrementalSyncChecks(ctx);
await runConflictChecks(ctx);
await runOpaqueRecordChecks(ctx);
await runCloudDeletionChecks(ctx);
await runProtocolAndRealtimeChecks(ctx, state);
console.log('Local workplace sync checks passed.');
