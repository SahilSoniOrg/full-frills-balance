import { CLASSIC_COPY_CATALOG, type AppCopyCatalog } from './classic/classicCatalog';
import { getActiveCopyTone, type CopyToneId } from './copyTone';
import { deepMergeCopy, type CopyOverrides } from './copyTypes';
import { FRIENDLY_COPY_OVERRIDES } from './tones/friendly';
import { MINIMAL_COPY_OVERRIDES } from './tones/minimal';
import { PLAYFUL_COPY_OVERRIDES } from './tones/playful';

const classicCatalog: AppCopyCatalog = CLASSIC_COPY_CATALOG;
const friendlyCatalog: AppCopyCatalog = deepMergeCopy(classicCatalog, FRIENDLY_COPY_OVERRIDES);
const playfulCatalog: AppCopyCatalog = deepMergeCopy(
  friendlyCatalog,
  PLAYFUL_COPY_OVERRIDES as CopyOverrides<AppCopyCatalog>,
);
const minimalCatalog: AppCopyCatalog = deepMergeCopy(friendlyCatalog, MINIMAL_COPY_OVERRIDES);

const COPY_CATALOGS: Record<CopyToneId, AppCopyCatalog> = {
  classic: classicCatalog,
  friendly: friendlyCatalog,
  playful: playfulCatalog,
  minimal: minimalCatalog,
};

export function getCopyCatalog(tone: CopyToneId = getActiveCopyTone()): AppCopyCatalog {
  return COPY_CATALOGS[tone] ?? COPY_CATALOGS.friendly;
}

export function getActiveCopyCatalog(): AppCopyCatalog {
  return getCopyCatalog(getActiveCopyTone());
}
