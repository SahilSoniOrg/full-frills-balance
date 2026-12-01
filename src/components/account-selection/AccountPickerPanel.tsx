import { useAccountPickerList } from './useAccountPickerList';
import type { CreateAccountIntent } from './AccountPickerList';
import { AppConfig, ChromeMotion } from '@/src/constants';
import { Opacity } from '@/src/constants/design-tokens';
import { useArchiveVisibility } from '@/src/contexts/ArchiveVisibilityScope';
import { useOptionalWorkplace } from '@/src/contexts/WorkplaceContext';
import type { PersonAccountRole } from '@/src/domain/people';
import { ensurePersonAccount } from '@/src/services/people';
import { showErrorAlert } from '@/src/services/feedback/alerts';
import { useTheme } from '@/src/hooks/use-theme';
import type { AccountRole } from '@/src/types/domainJournal';
import { asPersonId, EMPTY_ACCOUNT_ID, type AccountId } from '@/src/types/ids';
import type { AccountFields } from '@/src/types/plainDtos';
import type { AccountType } from '@/src/types/enums';
import {
  hasArchivedAccountsInList,
  pinnedArchivedAccountIds,
} from '@/src/domain/accounts/accountArchive';
import { resolveAccountAppearance } from '@/src/design-system/accountPresentation';
import { withOpacity } from '@/src/design-system/colorMath';
import { MotiView } from 'moti';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Keyboard,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { AccountPickerDropdown } from './AccountPickerPanel.parts';
import { accountPickerStyles as styles } from './AccountPickerPanel.styles';
import { PersonAccountChooserModal } from './PersonAccountChooserModal';
import {
  filterPersonAccountsByType,
  findArchivedMatchingPersonAccount,
  type PersonPickerGroup,
} from './personAccountGrouping';
import { usePersonLinkedAccountSelect } from './usePersonLinkedAccountSelect';
import { FOLDER_STROKE_WIDTH, useFolderLayoutAnimation } from './useFolderLayoutAnimation';

export type ExpansionPosition = 'left' | 'right' | null;

const EMPTY_PINNED_IDS: ReadonlySet<AccountId> = new Set();

/** The account leg whose dropdown the panel currently shows. */
export interface AccountPickerLeg {
  account?: AccountFields;
  accounts: AccountFields[];
  emptyPrompt: string;
  label: string;
  onSelect: (id: AccountId) => void;
  pinnedAccountIds?: ReadonlySet<AccountId>;
  personAccountRole?: PersonAccountRole;
  personAccountType?: AccountType | readonly AccountType[];
  role: AccountRole;
}

export interface AccountPickerPanelLayout {
  /** Side drawn as open, including while the collapse animation is still visible. */
  visualSide: ExpansionPosition;
  onLeftTabWrapperLayout: (event: LayoutChangeEvent) => void;
}

export interface AccountPickerPanelProps {
  activeLeg: AccountPickerLeg;
  activeSide: 'left' | 'right';
  allAccounts?: AccountFields[];
  containerStyle?: StyleProp<ViewStyle>;
  dropdownTestID: string;
  expansionPosition: ExpansionPosition;
  lazyDropdown?: boolean;
  onCreateAccountRequest?: (role: AccountRole, intent: CreateAccountIntent) => void;
  peopleGroups?: readonly PersonPickerGroup[];
  onCreatePersonRequest?: () => void;
  renderNodes: (layout: AccountPickerPanelLayout) => ReactNode;
}

/**
 * Folder-shaped account selector: a row of tab nodes over an animated dropdown for the
 * active leg. Callers render the nodes; the panel owns the list, archive toggle, and motion.
 */
export function AccountPickerPanel({
  activeLeg,
  activeSide,
  allAccounts,
  containerStyle,
  dropdownTestID,
  expansionPosition,
  lazyDropdown = false,
  onCreateAccountRequest,
  peopleGroups,
  onCreatePersonRequest,
  renderNodes,
}: AccountPickerPanelProps) {
  const { theme } = useTheme();
  const workplace = useOptionalWorkplace();
  const { showArchived, setShowArchived } = useArchiveVisibility();
  const {
    account,
    accounts,
    emptyPrompt,
    label,
    onSelect,
    pinnedAccountIds: legPinnedIds,
    personAccountRole,
    personAccountType,
    role,
  } = activeLeg;
  const [hasOpenedDropdown, setHasOpenedDropdown] = useState(!lazyDropdown);
  const listEnabled = !lazyDropdown || hasOpenedDropdown;
  const activeAccountId = account?.id;
  const pinnedAccountIds = useMemo(() => {
    if (legPinnedIds) return legPinnedIds;
    if (!activeAccountId || activeAccountId === EMPTY_ACCOUNT_ID) return EMPTY_PINNED_IDS;
    return pinnedArchivedAccountIds([activeAccountId], allAccounts ?? accounts);
  }, [activeAccountId, allAccounts, accounts, legPinnedIds]);
  const pickerAccounts = useMemo(
    () => filterPersonAccountsByType(accounts, peopleGroups, personAccountType),
    [accounts, peopleGroups, personAccountType],
  );
  const { sections, eligibleAccounts, toggleSection, collapsedSections } = useAccountPickerList({
    accounts: pickerAccounts,
    excludeParentAccounts: true,
    pinnedAccountIds,
    enabled: listEnabled,
    peopleGroups,
  });
  const hasSelectedAccount = Boolean(account && account.id !== EMPTY_ACCOUNT_ID);
  const hasArchivedAccounts = useMemo(
    () => listEnabled && hasArchivedAccountsInList(allAccounts ?? accounts),
    [allAccounts, accounts, listEnabled],
  );
  const accentColor = useMemo(
    () => (account ? resolveAccountAppearance(account, theme).accentColor : theme.textSecondary),
    [account, theme],
  );
  const {
    animatedSvgStyle,
    containerWidth,
    dropdownMeasureStyle,
    effectiveHeight,
    isExpanded,
    isRevealVisible,
    onContainerLayout,
    onLeftTabWrapperLayout,
    onTopRowLayout,
    reduceMotion,
    svgPath,
  } = useFolderLayoutAnimation({ expansionPosition, activeSide });
  const visualSide = expansionPosition ?? (isRevealVisible ? activeSide : null);

  if (isRevealVisible && !hasOpenedDropdown) setHasOpenedDropdown(true);

  const commitSelect = useCallback(
    (id: AccountId) => {
      Keyboard.dismiss();
      onSelect(id);
    },
    [onSelect],
  );
  const personSelect = usePersonLinkedAccountSelect({
    accounts: eligibleAccounts,
    peopleGroups,
    onSelect: commitSelect,
  });
  const selectionVersion = useRef(0);
  const resolvingPerson = useRef(false);
  const [pendingPersonAccount, setPendingPersonAccount] = useState<{
    id: AccountId;
    version: number;
  } | null>(null);
  const committedPersonAccount = useRef<typeof pendingPersonAccount>(null);
  useEffect(() => {
    selectionVersion.current += 1;
    return () => {
      selectionVersion.current += 1;
      resolvingPerson.current = false;
    };
  }, [activeSide, personAccountRole, workplace?.workplaceId]);

  useEffect(() => {
    if (!pendingPersonAccount || pendingPersonAccount === committedPersonAccount.current) return;
    if (pendingPersonAccount.version !== selectionVersion.current) return;
    if (!(allAccounts ?? accounts).some(item => item.id === pendingPersonAccount.id)) return;
    committedPersonAccount.current = pendingPersonAccount;
    resolvingPerson.current = false;
    commitSelect(pendingPersonAccount.id);
  }, [
    accounts,
    allAccounts,
    activeSide,
    commitSelect,
    expansionPosition,
    pendingPersonAccount,
    personAccountRole,
    workplace?.workplaceId,
  ]);

  const peopleWithoutEligibleAccounts = useMemo(() => {
    if (!personAccountRole || !workplace) return [];
    const eligibleIds = new Set(eligibleAccounts.map(item => item.id));
    return (peopleGroups ?? []).filter(
      person =>
        (showArchived || !person.archived) && !person.accountIds.some(id => eligibleIds.has(id)),
    );
  }, [eligibleAccounts, peopleGroups, personAccountRole, showArchived, workplace]);

  const selectPersonWithoutAccount = useCallback(
    async (person: PersonPickerGroup) => {
      if (!workplace || !personAccountRole || resolvingPerson.current) return;
      const currency = person.defaultCurrencyCode || workplace.defaultCurrencyCode;
      if (!currency) {
        showErrorAlert('Choose a currency before selecting this person.');
        return;
      }
      if (
        findArchivedMatchingPersonAccount(
          person,
          allAccounts ?? accounts,
          personAccountRole,
          currency,
        )
      ) {
        showErrorAlert(
          `${person.personName}'s account for this currency is archived. Turn on Show archived to select it.`,
        );
        return;
      }
      const version = selectionVersion.current;
      resolvingPerson.current = true;
      try {
        const selected = await ensurePersonAccount(
          workplace.workplaceId,
          asPersonId(person.personId),
          personAccountRole,
          currency,
        );
        if (version === selectionVersion.current) {
          setPendingPersonAccount({ id: selected.id, version });
        }
      } catch (error) {
        if (version === selectionVersion.current) {
          resolvingPerson.current = false;
          showErrorAlert(error instanceof Error ? error.message : 'Could not select this person.');
        }
      }
    },
    [accounts, allAccounts, personAccountRole, workplace],
  );

  const handleClear = useCallback(() => {
    Keyboard.dismiss();
    onSelect(EMPTY_ACCOUNT_ID);
  }, [onSelect]);

  const dropdownBody = (
    <View key={activeSide} style={dropdownMeasureStyle}>
      <AccountPickerDropdown
        selectedAccountId={activeAccountId}
        emptyPrompt={emptyPrompt}
        label={label}
        role={role}
        collapsedSections={collapsedSections}
        hasSelectedAccount={hasSelectedAccount}
        hasArchivedAccounts={hasArchivedAccounts}
        isExpanded={isExpanded}
        onClear={handleClear}
        onCreateAccountRequest={onCreateAccountRequest}
        peopleGroups={peopleGroups}
        peopleWithoutEligibleAccounts={peopleWithoutEligibleAccounts}
        onSelectPerson={selectPersonWithoutAccount}
        onCreatePersonRequest={onCreatePersonRequest}
        onSelect={personSelect.selectAccount}
        sections={sections}
        setShowArchived={setShowArchived}
        showArchived={showArchived}
        testID={dropdownTestID}
        toggleSection={toggleSection}
      />
      <PersonAccountChooserModal
        visible={personSelect.chooserVisible}
        personName={personSelect.chooserPersonName}
        accounts={personSelect.chooserAccounts}
        peopleGroups={peopleGroups}
        selectedId={activeAccountId}
        onClose={personSelect.closeChooser}
        onSelect={personSelect.confirmChooserAccount}
      />
    </View>
  );

  return (
    <Animated.View
      onLayout={onContainerLayout}
      style={[styles.container, isRevealVisible && styles.expandedWrapper, containerStyle]}
    >
      <Animated.View style={[StyleSheet.absoluteFill, animatedSvgStyle]} pointerEvents="none">
        {svgPath !== '' && (
          <Svg width={containerWidth} height={effectiveHeight} pointerEvents="none">
            <Path
              d={svgPath}
              fill={theme.surfaceInset}
              stroke={withOpacity(accentColor, Opacity.medium)}
              strokeWidth={FOLDER_STROKE_WIDTH}
            />
          </Svg>
        )}
      </Animated.View>

      <View style={styles.topRow} onLayout={onTopRowLayout}>
        {renderNodes({ visualSide, onLeftTabWrapperLayout })}
      </View>

      <View
        style={[styles.dropdownLayer, !isRevealVisible && styles.dropdownCollapsed]}
        pointerEvents={isExpanded ? 'auto' : 'none'}
        accessibilityElementsHidden={!isExpanded}
        importantForAccessibility={isExpanded ? 'yes' : 'no-hide-descendants'}
      >
        {(!lazyDropdown || hasOpenedDropdown) &&
          (reduceMotion ? (
            dropdownBody
          ) : (
            <MotiView
              key={activeSide}
              from={{ opacity: 0, translateY: -ChromeMotion.panelSlidePx }}
              animate={{
                opacity: isExpanded ? 1 : 0,
                translateY: isExpanded ? 0 : -ChromeMotion.panelSlidePx,
              }}
              transition={{ type: 'timing', duration: AppConfig.animation.normal }}
            >
              {dropdownBody}
            </MotiView>
          ))}
      </View>
    </Animated.View>
  );
}
