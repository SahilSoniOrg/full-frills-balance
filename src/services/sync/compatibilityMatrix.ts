import {
  CLOUD_WORKPLACE_DELETION_RETENTION_DAYS,
  CLOUD_WORKPLACE_PURGE_MAX_DELAY_MINUTES,
  SYNC_CLIENT_SCHEMA_VERSION,
  SYNC_CONTRACT_VERSION,
  SYNC_MIN_SUPPORTED_CLIENT_SCHEMA_VERSION,
} from './contracts';

export type SyncCompatibilityStatus =
  'supported_current' | 'unsupported_schema' | 'unsupported_protocol';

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

/** Schema 45 is the first build supported by the Phase 1 server. */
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
    clientSchemaVersionRange: '< 45',
    minClientSchemaVersion: null,
    maxClientSchemaVersion: 44,
    status: 'unsupported_schema',
    compatible: false,
    notes:
      'Version-gated RPCs reject schemas before the first rollout; clients pause sync after receiving CLIENT_SCHEMA_VERSION_UNSUPPORTED.',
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

  return {
    compatible: true,
    status: 'supported_current',
    reason: null,
    currentContractVersion: SYNC_CONTRACT_VERSION,
    minSupportedContractVersion: SYNC_CONTRACT_VERSION,
    minSupportedClientSchemaVersion: SYNC_MIN_SUPPORTED_CLIENT_SCHEMA_VERSION,
    currentClientSchemaVersion: SYNC_CLIENT_SCHEMA_VERSION,
  };
}
