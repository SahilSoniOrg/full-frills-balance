import { getActiveCopyCatalog } from '../copyRegistry';
import { createLiveCopyProxy } from '../copyTypes';
import type { AppCopyCatalog } from '../classic/classicCatalog';

type Branch = ReturnType<typeof select>;
function select(c: AppCopyCatalog) {
  return c.syncConflicts;
}

export const SYNC_CONFLICTS_STRINGS: Branch = createLiveCopyProxy(() =>
  select(getActiveCopyCatalog()),
);
