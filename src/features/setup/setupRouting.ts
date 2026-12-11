import type { RestoreJourneyId, SetupDraft } from './setupTypes';

const CREATION_JOURNEYS = new Set(['first_run', 'add_workplace']);

export const SETUP_GATE_ROUTES = new Set(['/onboarding', '/import-selection', '/privacy-notice', '/cloud-account', '/reset-password']);

export function setupEntryPath(): '/onboarding' {
  return '/onboarding';
}

export function isCreationJourney(value: unknown): value is 'first_run' | 'add_workplace' {
  return typeof value === 'string' && CREATION_JOURNEYS.has(value);
}

export function normalizeCreationJourney(
  value: unknown,
): 'first_run' | 'add_workplace' | undefined {
  if (value === 'first_run' || value === 'add_workplace') return value;
  if (value === 'create_workplace' || value === 'empty_device_workplace') return 'add_workplace';
  return undefined;
}

/** Route-boundary compatibility for links emitted by the retired setup wizard. */
export function normalizeCreationRoute(params: {
  journey?: unknown;
  mode?: unknown;
}): 'first_run' | 'add_workplace' | undefined {
  if (params.mode === 'full') return 'add_workplace';
  return normalizeCreationJourney(params.journey);
}

export function shouldShowCashClarity(
  journeyId: string | undefined,
  routeJourney?: string,
  routeMode?: string,
  hasBlockingDraft = false,
): boolean {
  // A persisted blocker owns the route even when an old link carries another intent.
  if (hasBlockingDraft) return journeyId !== undefined && CREATION_JOURNEYS.has(journeyId);
  if (routeJourney !== undefined || routeMode !== undefined) {
    return normalizeCreationRoute({ journey: routeJourney, mode: routeMode }) !== undefined;
  }
  return journeyId !== undefined && CREATION_JOURNEYS.has(journeyId);
}

export function shouldRenderSetupGateChildren(pathname: string, journeyId?: string): boolean {
  if (isCreationJourney(journeyId)) {
    return pathname === '/onboarding' || pathname === '/privacy-notice' || pathname === '/cloud-account' || pathname === '/reset-password';
  }
  return SETUP_GATE_ROUTES.has(pathname);
}

export function shouldRedirectSetupToEntry(journeyId: string, pathname: string): boolean {
  if (pathname === '/privacy-notice' || pathname === '/cloud-account' || pathname === '/reset-password') return false;
  if (isCreationJourney(journeyId)) return pathname !== '/onboarding';
  return !SETUP_GATE_ROUTES.has(pathname);
}

/**
 * The restore journey carried by this visit. A saved draft must not replace it
 * before `setupJourneyConflicts` runs, or a different restore resumes itself.
 */
export function requestedRestoreJourney(
  journey: string | undefined,
  override?: RestoreJourneyId,
): RestoreJourneyId | undefined {
  if (override) return override;
  switch (journey) {
    case 'first_run_restore':
    case 'empty_device_restore':
    case 'picker_restore':
    case 'settings_restore':
      return journey;
    default:
      return undefined;
  }
}

/** A different saved session must be resumed or discarded before this journey is written. */
export function setupJourneyConflicts(
  existing: SetupDraft | undefined,
  requestedJourneyId: RestoreJourneyId | undefined,
): existing is SetupDraft {
  if (!existing || !requestedJourneyId) return false;
  return existing.kind !== 'restore' || existing.journeyId !== requestedJourneyId;
}
