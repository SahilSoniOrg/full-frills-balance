/**
 * Constants Index - Clear separation of concerns
 */

// Design tokens - Visual appearance only
export * from './design-tokens';
export * from './report-constants';
export * from './account-constants';
export * from './chrome-motion';
export * from './journal-details-constants';

// App configuration - Behavior and settings only
export * from './app-config';
export * from './copy/copyTone';
export { getCopyCatalog, getActiveCopyCatalog } from './copy/copyRegistry';
