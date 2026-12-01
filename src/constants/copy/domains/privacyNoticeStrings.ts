import { getActiveCopyCatalog } from '../copyRegistry';
import { createLiveCopyProxy } from '../copyTypes';
import type { AppCopyCatalog } from '../classic/classicCatalog';

type Branch = ReturnType<typeof select>;
function select(c: AppCopyCatalog) {
  return c.privacyNotice;
}

export const PRIVACY_NOTICE_STRINGS: Branch = createLiveCopyProxy(() =>
  select(getActiveCopyCatalog()),
);
