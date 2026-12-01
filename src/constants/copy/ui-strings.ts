import { getActiveCopyCatalog } from './copyRegistry';
import { createLiveCopyProxy } from './copyTypes';
import type { UiStringsCatalog } from './classic/classicCatalog';

/** Live copy catalog resolved against the active Wording preference. */
export const UI_STRINGS: UiStringsCatalog = createLiveCopyProxy(() => getActiveCopyCatalog().ui);
