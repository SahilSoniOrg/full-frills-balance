import type { AccountFields } from '@/src/types/plainDtos';
import type { AccountSection } from '@/src/design-system/accountPresentation';
import type { PersonPickerGroup } from './personAccountGrouping';

export type AccountPickerSections = AccountSection[];

export type AccountPickerListItem =
  | {
      key: string;
      kind: 'section';
      section: AccountPickerSections[number];
      sectionIndex: number;
      collapsed: boolean;
    }
  | {
      key: string;
      kind: 'accounts';
      sectionKey: string;
      isLastInSection: boolean;
      accounts: AccountFields[];
      people?: readonly PersonPickerGroup[];
    };

const PILLS_PER_CHUNK = 24;

/** Each recycled item retains the folder's original wrapping pill layout. */
export function buildAccountPickerRows(
  sections: AccountPickerSections,
  collapsedSections: ReadonlySet<string>,
  peopleWithoutEligibleAccounts: readonly PersonPickerGroup[] = [],
): AccountPickerListItem[] {
  const rows: AccountPickerListItem[] = [];
  for (const [sectionIndex, section] of sections.entries()) {
    const collapsed = collapsedSections.has(section.key);
    rows.push({ key: section.key, kind: 'section', section, sectionIndex, collapsed });
    if (collapsed) continue;
    const people = section.key === 'people' ? peopleWithoutEligibleAccounts : [];
    const itemCount = section.data.length + people.length;
    for (let index = 0; index < itemCount; index += PILLS_PER_CHUNK) {
      const accounts = section.data.slice(index, index + PILLS_PER_CHUNK);
      const peopleStart = Math.max(0, index - section.data.length);
      const peopleInRow = people.slice(peopleStart, peopleStart + PILLS_PER_CHUNK - accounts.length);
      rows.push({
        key: accounts[0]
          ? `${section.key}:${accounts[0].id}`
          : `${section.key}:person:${peopleInRow[0].personId}`,
        kind: 'accounts',
        sectionKey: section.key,
        isLastInSection: index + PILLS_PER_CHUNK >= itemCount,
        accounts,
        ...(peopleInRow.length ? { people: peopleInRow } : {}),
      });
    }
  }
  return rows;
}
