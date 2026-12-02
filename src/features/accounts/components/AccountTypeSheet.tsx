import { AppIcon } from '@/src/components/core';
import { SelectionPickerSheet } from '@/src/components/filters/SelectionPickerSheet';
import { getCopyCatalog } from '@/src/constants/copy/copyRegistry';
import { accountFormStrings as copy } from '@/src/constants/copy/domains/accountFormStrings';
import { Opacity } from '@/src/constants/design-tokens';
import { Box } from '@/src/design-system';
import { getAccountTypeColorKey } from '@/src/design-system/accountPresentation';
import {
  getAccountTypeDescription,
  getAccountTypeIcon,
} from '@/src/features/accounts/helpers/accountKinds';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { useTheme } from '@/src/hooks/use-theme';
import { AccountType } from '@/src/types/enums';
import { withOpacity } from '@/src/design-system/colorMath';
import { useMemo } from 'react';

const ACCOUNT_TYPES = [AccountType.ASSET, AccountType.LIABILITY, AccountType.EQUITY] as const;
const CATEGORY_TYPES = [AccountType.EXPENSE, AccountType.INCOME] as const;

export function AccountTypeSheet({
  visible,
  isCategory,
  showAllTypes,
  selectedType,
  onSelect,
  onClose,
}: {
  visible: boolean;
  isCategory: boolean;
  showAllTypes: boolean;
  selectedType: AccountType;
  onSelect: (type: AccountType) => void;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const { copyTone } = useCopyTone();
  const options = useMemo(() => {
    const formCopy = getCopyCatalog(copyTone).accountForm;
    const types = showAllTypes
      ? [...ACCOUNT_TYPES, ...CATEGORY_TYPES]
      : isCategory
        ? CATEGORY_TYPES
        : ACCOUNT_TYPES;
    return types.map(type => {
      const color = theme[getAccountTypeColorKey(type)];
      return {
        id: type,
        label: formCopy.typeNames[type],
        description: getAccountTypeDescription(type, copyTone),
        testID: `account-type-${type.toLowerCase()}`,
        leading: (
          <Box
            width={40}
            height={40}
            borderRadius="lg"
            alignItems="center"
            justifyContent="center"
            unsafe_backgroundRaw={withOpacity(color, Opacity.soft)}
          >
            <AppIcon name={getAccountTypeIcon(type)} size={22} color={color} />
          </Box>
        ),
      };
    });
  }, [copyTone, isCategory, showAllTypes, theme]);

  return (
    <SelectionPickerSheet
      visible={visible}
      title={copy.chooseType}
      options={options}
      selectedValue={selectedType}
      showSearch={false}
      fixedHeight={false}
      maxHeightPercent={70}
      onSelect={onSelect}
      onClose={onClose}
      accessibilityCloseLabel={copy.closeSheet}
      closeTestID="account-type-close"
    />
  );
}
