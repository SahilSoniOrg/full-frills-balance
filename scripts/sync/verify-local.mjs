import { createVerifyContext } from './checks/context.mjs';
import { runIdentityAccessChecks } from './checks/01-identity-access.mjs';
import { runSnapshotChecks } from './checks/02-snapshots.mjs';
import { runIncrementalSyncChecks } from './checks/03-incremental-sync.mjs';
import { runConflictChecks } from './checks/04-conflicts.mjs';
import { runPlannedPaymentConvergenceChecks } from './checks/05-planned-payment-convergence.mjs';
import { runCloudDeletionChecks } from './checks/06-cloud-deletion.mjs';
import { runCompatibilityAndRealtimeChecks } from './checks/07-compatibility-realtime.mjs';

const ctx = createVerifyContext();
let state = await runIdentityAccessChecks(ctx);
state = await runSnapshotChecks(ctx, state);
state = await runIncrementalSyncChecks(ctx, state);
state = await runConflictChecks(ctx, state);
state = await runPlannedPaymentConvergenceChecks(ctx, state);
state = await runCloudDeletionChecks(ctx, state);
await runCompatibilityAndRealtimeChecks(ctx, state);
