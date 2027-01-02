import { ArchiveVisibilityScopeProvider } from '@/src/contexts/ArchiveVisibilityScope';
import { AccountType } from '@/src/types/enums';
import { asAccountId } from '@/src/types/ids';
import type { AccountFields } from '@/src/types/plainDtos';
import { AppConfig } from '@/src/constants';
import { fireEvent, render, screen } from '@/src/testing/render';
import { SectionList } from 'react-native';
import { AccountPickerList, AccountPickerPill } from '../AccountPickerList';
import { getLayoutPath } from '@/src/testing/layoutAssertions';

let mockUseCompactAccountPicker = true;

jest.mock('@/src/hooks/useAccountDisplayPrefs', () => ({
  useAccountDisplayPrefs: () => ({ useCompactAccountPicker: mockUseCompactAccountPicker }),
}));

const accounts = Array.from({ length: 250 }, (_, index) => ({
  id: asAccountId(`account-${index}`),
  name: `Account ${index}`,
  accountType: AccountType.ASSET,
  currencyCode: 'INR',
})) as AccountFields[];

it('virtualizes compact modal pills in bounded groups without losing accounts or selection', () => {
  const onSelect = jest.fn();
  const view = render(
    <ArchiveVisibilityScopeProvider>
      <AccountPickerList
        accounts={accounts}
        selectedIds={new Set()}
        onSelect={onSelect}
        onClose={jest.fn()}
        isMultiple={false}
      />
    </ArchiveVisibilityScopeProvider>,
  );

  const list = view.UNSAFE_getByType(SectionList);
  const [section] = list.props.sections;
  expect(section.accountCount).toBe(250);
  expect(section.data).toHaveLength(11);
  expect(section.data.every((chunk: AccountFields[]) => chunk.length <= 24)).toBe(true);
  expect(section.data.flat().map((account: AccountFields) => account.id)).toEqual(
    accounts.map(account => account.id),
  );

  fireEvent.press(screen.getByTestId('account-picker-option-account-0'));
  expect(onSelect).toHaveBeenCalledWith(accounts[0].id);
});

it('keeps a single-select pill footprint unchanged when its checkmark appears', () => {
  const item = accounts[0];
  const view = render(<AccountPickerPill item={item} isSelected={false} />);
  const originalLayout = getLayoutPath(view.getByText(item.name));
  const originalSlots = view.getByTestId(`account-picker-option-${item.id}`).children.length;
  view.rerender(<AccountPickerPill item={item} isSelected />);
  expect(getLayoutPath(view.getByText(item.name))).toEqual(originalLayout);
  expect(view.getByTestId(`account-picker-option-${item.id}`).children).toHaveLength(originalSlots);
});

it('renders a multiword account name in full and allows it to wrap', () => {
  const item = { ...accounts[0], name: 'Crowdcube Investments' };
  render(<AccountPickerPill item={item} isSelected={false} />);
  const label = screen.getByText('Crowdcube Investments');
  expect(label).toBeTruthy();
  expect(label.props.numberOfLines).toBe(2);
});

it('renders and invokes the new person action in the People section', () => {
  const onCreatePersonRequest = jest.fn();
  const peopleAccounts = [accounts[0]];
  render(
    <ArchiveVisibilityScopeProvider>
      <AccountPickerList
        accounts={peopleAccounts}
        peopleGroups={[
          { personId: 'person-1', personName: 'Avery', accountIds: [peopleAccounts[0].id] },
        ]}
        selectedIds={new Set()}
        onSelect={jest.fn()}
        onClose={jest.fn()}
        onCreatePersonRequest={onCreatePersonRequest}
        isMultiple={false}
      />
    </ArchiveVisibilityScopeProvider>,
  );

  const button = screen.getByTestId('account-picker-new-person-button');
  expect(button).toBeTruthy();
  fireEvent.press(button);
  expect(onCreatePersonRequest).toHaveBeenCalledTimes(1);
});

it('uses the People section header for person creation instead of account creation', () => {
  const onCreatePersonRequest = jest.fn();
  const onCreateRequest = jest.fn();
  const peopleAccounts = [accounts[0]];
  render(
    <ArchiveVisibilityScopeProvider>
      <AccountPickerList
        accounts={peopleAccounts}
        peopleGroups={[
          { personId: 'person-1', personName: 'Avery', accountIds: [peopleAccounts[0].id] },
        ]}
        selectedIds={new Set()}
        onSelect={jest.fn()}
        onClose={jest.fn()}
        onCreateRequest={onCreateRequest}
        onCreatePersonRequest={onCreatePersonRequest}
        isMultiple={false}
      />
    </ArchiveVisibilityScopeProvider>,
  );

  expect(screen.getAllByTestId('account-picker-new-person-button')).toHaveLength(1);
  expect(screen.queryByLabelText('Create People account')).toBeNull();
  fireEvent.press(screen.getByTestId('account-picker-new-person-button'));
  expect(onCreatePersonRequest).toHaveBeenCalledTimes(1);
  expect(onCreateRequest).not.toHaveBeenCalled();
});

it('shows a People section with a person action when no person accounts exist', () => {
  mockUseCompactAccountPicker = false;
  const onCreatePersonRequest = jest.fn();
  render(
    <ArchiveVisibilityScopeProvider>
      <AccountPickerList
        accounts={accounts.slice(0, 2)}
        peopleGroups={[]}
        selectedIds={new Set()}
        onSelect={jest.fn()}
        onClose={jest.fn()}
        onCreatePersonRequest={onCreatePersonRequest}
        isMultiple={false}
      />
    </ArchiveVisibilityScopeProvider>,
  );

  expect(screen.getAllByText(AppConfig.strings.accounts.picker.people)).toHaveLength(1);
  const buttons = screen.getAllByTestId('account-picker-new-person-button');
  expect(buttons).toHaveLength(1);
  const button = buttons[0];
  fireEvent.press(button);
  expect(onCreatePersonRequest).toHaveBeenCalledTimes(1);
});

it('keeps the empty accounts message when only the synthetic People section is available', () => {
  mockUseCompactAccountPicker = false;
  render(
    <ArchiveVisibilityScopeProvider>
      <AccountPickerList
        accounts={[]}
        peopleGroups={[]}
        selectedIds={new Set()}
        onSelect={jest.fn()}
        onClose={jest.fn()}
        onCreatePersonRequest={jest.fn()}
        isMultiple={false}
      />
    </ArchiveVisibilityScopeProvider>,
  );

  expect(screen.getAllByText(AppConfig.strings.accounts.picker.people)).toHaveLength(1);
  expect(screen.getAllByTestId('account-picker-new-person-button')).toHaveLength(1);
  expect(screen.getByText(AppConfig.strings.accounts.picker.noAccountsInCategory)).toBeTruthy();
});

it('hides the empty People section and action while searching', async () => {
  mockUseCompactAccountPicker = false;
  const view = render(
    <ArchiveVisibilityScopeProvider>
      <AccountPickerList
        accounts={[]}
        peopleGroups={[]}
        selectedIds={new Set()}
        onSelect={jest.fn()}
        onClose={jest.fn()}
        onCreatePersonRequest={jest.fn()}
        isMultiple={false}
      />
    </ArchiveVisibilityScopeProvider>,
  );

  fireEvent.changeText(screen.getByTestId('account-picker-search-input'), 'cash');

  await view.findByText(AppConfig.strings.accounts.picker.noResults('cash'));
  expect(screen.queryByText(AppConfig.strings.accounts.picker.people)).toBeNull();
  expect(screen.queryByTestId('account-picker-new-person-button')).toBeNull();
});
