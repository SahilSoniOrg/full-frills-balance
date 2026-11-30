import { AccountListRow } from '@/src/components/accounts/AccountListRow';
import { ListGroup } from '@/src/components/core';
import { ModalSurface } from '@/src/components/overlays/ModalSurface';
import { AppConfig } from '@/src/constants';
import type { AccountId } from '@/src/types/ids';
import type { AccountFields, PlainAccount } from '@/src/types/plainDtos';
import { formatPersonAccountRoleLabel, type PersonPickerGroup } from './personAccountGrouping';

type PersonAccountChooserModalProps = {
  visible: boolean;
  personName: string;
  accounts: readonly (AccountFields | PlainAccount)[];
  peopleGroups?: readonly PersonPickerGroup[];
  selectedId?: AccountId;
  onClose: () => void;
  onSelect: (accountId: AccountId) => void;
};

/** Second step after tapping a person who has more than one linked account. */
export function PersonAccountChooserModal({
  visible,
  personName,
  accounts,
  peopleGroups,
  selectedId,
  onClose,
  onSelect,
}: PersonAccountChooserModalProps) {
  return (
    <ModalSurface
      visible={visible}
      title={AppConfig.strings.accounts.picker.choosePersonAccount(personName)}
      onClose={onClose}
      position="bottomSheet"
      fixedHeight={false}
      contentTestID="person-account-chooser-modal"
    >
      <ListGroup>
        {accounts.map(account => {
          const label = formatPersonAccountRoleLabel(account, peopleGroups);
          const ambiguous = accounts.some(
            other =>
              other.id !== account.id && formatPersonAccountRoleLabel(other, peopleGroups) === label,
          );
          return (
            <AccountListRow
              key={account.id}
              item={{
                ...account,
                name: ambiguous ? `${label} · ${account.name}` : label,
              }}
              isSelected={selectedId === account.id}
              subtitle=""
              onPress={onSelect}
              testID={`person-account-chooser-${account.id}`}
            />
          );
        })}
      </ListGroup>
    </ModalSurface>
  );
}
