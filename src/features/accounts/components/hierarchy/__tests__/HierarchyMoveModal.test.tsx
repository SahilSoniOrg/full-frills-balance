import { AccountAvatar } from '@/src/components/accounts/AccountAvatar';
import { Icon } from '@/src/types/domainIcons';
import { AccountType } from '@/src/types/enums';
import type { AccountId } from '@/src/types/ids';
import type { AccountFields } from '@/src/types/plainDtos';
import { render } from '@/src/testing/render';
import { HierarchyMoveModal } from '../HierarchyMoveModal';

jest.mock('@/src/components/overlays/ModalSurface', () => {
  const { ModalSurface: Actual } = jest.requireActual<
    typeof import('@/src/components/overlays/ModalSurface')
  >('@/src/components/overlays/ModalSurface');
  return {
    ModalSurface: (props: Parameters<typeof Actual>[0]) => (
      <Actual {...props} useNativeModal={false} />
    ),
  };
});

const selectedAccount = {
  id: 'child-1' as AccountId,
  name: 'Checking',
  accountType: AccountType.ASSET,
  currencyCode: 'INR',
} as AccountFields;

const parentCandidates = [
  {
    id: 'parent-1' as AccountId,
    name: 'Bank Group',
    accountType: AccountType.ASSET,
    currencyCode: 'INR',
    icon: Icon.Bank,
    color: '#3B82F6',
  },
  {
    id: 'parent-2' as AccountId,
    name: 'Cash Group',
    accountType: AccountType.ASSET,
    currencyCode: 'INR',
    icon: Icon.Wallet,
    color: '#65C6AD',
  },
] as unknown as AccountFields[];

describe('HierarchyMoveModal', () => {
  it('renders AccountAvatar for each parent candidate', () => {
    const { UNSAFE_getAllByType } = render(
      <HierarchyMoveModal
        selectedAccountId={selectedAccount.id}
        selectedAccount={selectedAccount}
        parentCandidates={parentCandidates}
        isSaving={false}
        onSelectAccount={jest.fn()}
        onAssignParent={jest.fn()}
        onDismiss={jest.fn()}
      />,
    );

    const avatars = UNSAFE_getAllByType(AccountAvatar);
    expect(avatars).toHaveLength(2);
    expect(avatars.map(avatar => avatar.props.account)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'parent-1',
          name: 'Bank Group',
          icon: Icon.Bank,
          color: '#3B82F6',
        }),
        expect.objectContaining({
          id: 'parent-2',
          name: 'Cash Group',
          icon: Icon.Wallet,
          color: '#65C6AD',
        }),
      ]),
    );
  });
});
