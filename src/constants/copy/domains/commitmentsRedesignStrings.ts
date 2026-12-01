import { getActiveCopyCatalog } from '../copyRegistry';
import { createLiveCopyProxy } from '../copyTypes';
import type { AppCopyCatalog } from '../classic/classicCatalog';

type Branch = ReturnType<typeof select>;
function select(c: AppCopyCatalog) {
  return c.ui.commitmentsRedesign;
}

export const commitmentsRedesignStrings: Branch = createLiveCopyProxy(() =>
  select(getActiveCopyCatalog()),
);
