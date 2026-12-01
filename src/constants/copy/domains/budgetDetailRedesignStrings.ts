import { getActiveCopyCatalog } from '../copyRegistry';
import { createLiveCopyProxy } from '../copyTypes';
import type { AppCopyCatalog } from '../classic/classicCatalog';

type Branch = ReturnType<typeof select>;
function select(c: AppCopyCatalog) {
  return c.ui.budgetDetailRedesign;
}

export const budgetDetailRedesignStrings: Branch = createLiveCopyProxy(() =>
  select(getActiveCopyCatalog()),
);
