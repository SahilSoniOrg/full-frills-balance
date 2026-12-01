import { AccountAvatar } from '@/src/components/accounts/AccountAvatar';
import { Icon } from '@/src/types/domainIcons';
import { BulkHierarchyMoveModal } from '../BulkHierarchyMoveModal';
import { AccountId } from '@/src/types/ids';
import { AccountType } from '@/src/types/enums';
import { act, fireEvent, render } from '@/src/testing/render';

const mockCandidates = [
  {
    id: 'parent-1' as AccountId,
    name: 'Parent Asset Account',
    accountType: AccountType.ASSET,
    icon: Icon.FolderOpen,
    color: '#3B82F6',
  },
  {
    id: 'parent-2' as AccountId,
    name: 'Parent Bank Account',
    accountType: AccountType.ASSET,
    icon: Icon.Bank,
    color: '#65C6AD',
  },
];

describe('BulkHierarchyMoveModal', () => {
  it('renders destination options and fires onAssignParent when selected', async () => {
    const onAssignParent = jest.fn();
    const onClose = jest.fn();

    const { getByText } = render(
      <BulkHierarchyMoveModal
        visible={true}
        selectedCount={2}
        parentCandidates={mockCandidates}
        onClose={onClose}
        onAssignParent={onAssignParent}
      />,
    );

    await act(async () => {
      fireEvent.press(getByText('None (Root Level)'));
    });
    expect(onAssignParent).toHaveBeenCalledWith(null);

    await act(async () => {
      fireEvent.press(getByText('Parent Bank Account'));
    });
    expect(onAssignParent).toHaveBeenCalledWith('parent-2');
  });

  it('renders AccountAvatar for each parent candidate', () => {
    const { UNSAFE_getAllByType } = render(
      <BulkHierarchyMoveModal
        visible={true}
        selectedCount={2}
        parentCandidates={mockCandidates}
        onClose={jest.fn()}
        onAssignParent={jest.fn()}
      />,
    );

    const avatars = UNSAFE_getAllByType(AccountAvatar);
    expect(avatars).toHaveLength(2);
    expect(avatars.map(avatar => avatar.props.account)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'parent-1',
          icon: Icon.FolderOpen,
          color: '#3B82F6',
        }),
        expect.objectContaining({
          id: 'parent-2',
          icon: Icon.Bank,
          color: '#65C6AD',
        }),
      ]),
    );
  });
});
