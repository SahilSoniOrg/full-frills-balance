import {
  CLOUD_WORKPLACE_DELETION_RETENTION_DAYS,
  CLOUD_WORKPLACE_PURGE_MAX_DELAY_MINUTES,
  SYNC_CLIENT_SCHEMA_VERSION,
  SYNC_CONTRACT_VERSION,
  SYNC_MIN_SUPPORTED_CLIENT_SCHEMA_VERSION,
} from './contracts';

export type SyncCompatibilityStatus =
  'supported_current' | 'supported_additive' | 'unsupported_schema' | 'unsupported_protocol';

export interface SyncCompatibilityMatrixEntry {
  readonly serverContractVersion: string;
  readonly clientContractVersion: string;
  readonly clientSchemaVersionRange: string;
  readonly minClientSchemaVersion: number | null;
  readonly maxClientSchemaVersion: number | null;
  readonly status: SyncCompatibilityStatus;
  readonly compatible: boolean;
  readonly notes: string;
}

export interface SyncCompatibilityEvaluation {
  readonly compatible: boolean;
  readonly status: SyncCompatibilityStatus;
  readonly reason: 'CONTRACT_VERSION_UNSUPPORTED' | 'CLIENT_SCHEMA_VERSION_UNSUPPORTED' | null;
  readonly currentContractVersion: string;
  readonly minSupportedContractVersion: string;
  readonly minSupportedClientSchemaVersion: number;
  readonly currentClientSchemaVersion: number;
}

export const SYNC_SUPPORTED_CONTRACT_VERSIONS: readonly string[] = [SYNC_CONTRACT_VERSION];

/**
 * Authoritative compatibility matrix between client schema/protocol versions
 * and the Phase 1 server sync contract (`workplace-sync.v1`).
 *
 * Additive Postgres migrations must keep every supported `workplace-sync.v1`
 * client schema version (`>= 42`) working without requiring an immediate app update.
 */
export const SYNC_COMPATIBILITY_MATRIX: readonly SyncCompatibilityMatrixEntry[] = [
  {
    serverContractVersion: SYNC_CONTRACT_VERSION,
    clientContractVersion: SYNC_CONTRACT_VERSION,
    clientSchemaVersionRange: '45',
    minClientSchemaVersion: 45,
    maxClientSchemaVersion: 45,
    status: 'supported_current',
    compatible: true,
    notes:
      'Current build: full Phase 1 sync with legacy budget interval repair and 30-day cloud deletion/restore metadata.',
  },
  {
    serverContractVersion: SYNC_CONTRACT_VERSION,
    clientContractVersion: SYNC_CONTRACT_VERSION,
    clientSchemaVersionRange: '44',
    minClientSchemaVersion: 44,
    maxClientSchemaVersion: 44,
    status: 'supported_additive',
    compatible: true,
    notes:
      'Supported older build (PR 9b/10): full Phase 1 sync and 30-day cloud deletion/restore metadata.',
  },
  {
    serverContractVersion: SYNC_CONTRACT_VERSION,
    clientContractVersion: SYNC_CONTRACT_VERSION,
    clientSchemaVersionRange: '43',
    minClientSchemaVersion: 43,
    maxClientSchemaVersion: 43,
    status: 'supported_additive',
    compatible: true,
    notes:
      'Supported older build (PR 5–9a): incremental sync, durable conflicts, Planned Payment convergence; additive PR 9b/10 server columns remain backwards-compatible.',
  },
  {
    serverContractVersion: SYNC_CONTRACT_VERSION,
    clientContractVersion: SYNC_CONTRACT_VERSION,
    clientSchemaVersionRange: '42',
    minClientSchemaVersion: 42,
    maxClientSchemaVersion: 42,
    status: 'supported_additive',
    compatible: true,
    notes:
      'Oldest supported build (PR 1–4 baseline): publish/download and baseline v1 contract; compatible across additive server migrations.',
  },
  {
    serverContractVersion: SYNC_CONTRACT_VERSION,
    clientContractVersion: SYNC_CONTRACT_VERSION,
    clientSchemaVersionRange: '<= 41',
    minClientSchemaVersion: null,
    maxClientSchemaVersion: 41,
    status: 'unsupported_schema',
    compatible: false,
    notes:
      'Pre-sync local schema without sync_outbox_actions / workplace_sync_states; rejected with CLIENT_SCHEMA_VERSION_UNSUPPORTED so sync pauses safely.',
  },
  {
    serverContractVersion: SYNC_CONTRACT_VERSION,
    clientContractVersion: 'other (e.g. workplace-sync.v0, workplace-sync.v2)',
    clientSchemaVersionRange: 'any',
    minClientSchemaVersion: null,
    maxClientSchemaVersion: null,
    status: 'unsupported_protocol',
    compatible: false,
    notes:
      'Unknown or retired sync protocol version; rejected with CONTRACT_VERSION_UNSUPPORTED. Client pauses sync with Update required to sync and preserves local data, checkpoint, and outbox.',
  },
] as const;

export const SERVER_COMPATIBILITY_METADATA = {
  currentContractVersion: SYNC_CONTRACT_VERSION,
  supportedContractVersions: SYNC_SUPPORTED_CONTRACT_VERSIONS,
  minSupportedClientSchemaVersion: SYNC_MIN_SUPPORTED_CLIENT_SCHEMA_VERSION,
  currentClientSchemaVersion: SYNC_CLIENT_SCHEMA_VERSION,
  retentionDays: CLOUD_WORKPLACE_DELETION_RETENTION_DAYS,
  maxPurgeDelayMinutes: CLOUD_WORKPLACE_PURGE_MAX_DELAY_MINUTES,
} as const;

export function evaluateSyncCompatibility(
  clientContractVersion: string,
  clientSchemaVersion: number | null,
): SyncCompatibilityEvaluation {
  if (!SYNC_SUPPORTED_CONTRACT_VERSIONS.includes(clientContractVersion)) {
    return {
      compatible: false,
      status: 'unsupported_protocol',
      reason: 'CONTRACT_VERSION_UNSUPPORTED',
      currentContractVersion: SYNC_CONTRACT_VERSION,
      minSupportedContractVersion: SYNC_CONTRACT_VERSION,
      minSupportedClientSchemaVersion: SYNC_MIN_SUPPORTED_CLIENT_SCHEMA_VERSION,
      currentClientSchemaVersion: SYNC_CLIENT_SCHEMA_VERSION,
    };
  }

  if (
    clientSchemaVersion !== null &&
    (!Number.isInteger(clientSchemaVersion) ||
      clientSchemaVersion < SYNC_MIN_SUPPORTED_CLIENT_SCHEMA_VERSION)
  ) {
    return {
      compatible: false,
      status: 'unsupported_schema',
      reason: 'CLIENT_SCHEMA_VERSION_UNSUPPORTED',
      currentContractVersion: SYNC_CONTRACT_VERSION,
      minSupportedContractVersion: SYNC_CONTRACT_VERSION,
      minSupportedClientSchemaVersion: SYNC_MIN_SUPPORTED_CLIENT_SCHEMA_VERSION,
      currentClientSchemaVersion: SYNC_CLIENT_SCHEMA_VERSION,
    };
  }

  const status: SyncCompatibilityStatus =
    clientSchemaVersion === null || clientSchemaVersion >= SYNC_CLIENT_SCHEMA_VERSION
      ? 'supported_current'
      : 'supported_additive';

  return {
    compatible: true,
    status,
    reason: null,
    currentContractVersion: SYNC_CONTRACT_VERSION,
    minSupportedContractVersion: SYNC_CONTRACT_VERSION,
    minSupportedClientSchemaVersion: SYNC_MIN_SUPPORTED_CLIENT_SCHEMA_VERSION,
    currentClientSchemaVersion: SYNC_CLIENT_SCHEMA_VERSION,
  };
}
