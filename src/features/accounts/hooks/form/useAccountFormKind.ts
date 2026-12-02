import { useCallback } from 'react';
import { AccountType } from '@/src/types/enums';
import { getCopyCatalog } from '@/src/constants/copy/copyRegistry';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import {
  getAccountCarouselKinds,
  getAccountKind,
  resolveAccountKindPresentation,
  suggestAccountKind,
  type AccountKind,
  type SuggestedAccountKind,
} from '@/src/features/accounts/helpers/accountKinds';
import type { AccountFormCoreDraft } from '@/src/features/accounts/hooks/accountFormDraft';
import type { AccountFormDraftDispatch } from './useAccountFormDraft';

export interface AccountFormKindApi {
  selectKindKey: (key: string) => void;
  kindSuggestionMessage: string | null;
  kindLabel: string | null;
  setAccountKind: (value: SuggestedAccountKind) => void;
  acceptKindSuggestion: () => void;
  dismissKindSuggestion: () => void;
  carouselKinds: readonly AccountKind[];
  selectedKindKey: string | null;
  balanceLabel: string;
  submitLabel: string;
}

export function useAccountFormKind(args: {
  core: AccountFormCoreDraft;
  dispatch: AccountFormDraftDispatch;
  isEditMode: boolean;
  hasSubtypeRouteParam: boolean;
  canChangeKind?: boolean;
}): AccountFormKindApi {
  const { copyTone } = useCopyTone();
  const { core, dispatch, isEditMode, hasSubtypeRouteParam, canChangeKind = true } = args;
  const { accountType, accountSubtype, accountName, kindTouched, dismissedKindSuggestion } = core;
  const suggestion = suggestAccountKind(accountName, {
    type: accountType,
    subtype: accountSubtype,
  });
  const isDismissed =
    suggestion &&
    dismissedKindSuggestion &&
    suggestion.type === dismissedKindSuggestion.type &&
    suggestion.subtype === dismissedKindSuggestion.subtype;
  const kindSuggestion =
    (accountType === AccountType.ASSET || accountType === AccountType.LIABILITY) &&
    !kindTouched &&
    !isEditMode &&
    !hasSubtypeRouteParam &&
    canChangeKind &&
    !isDismissed
      ? suggestion
      : null;

  const setAccountKind = useCallback(
    (value: SuggestedAccountKind) => {
      if (!canChangeKind) return;
      dispatch({
        type: 'SET_ACCOUNT_KIND',
        accountType: value.type,
        accountSubtype: value.subtype,
        applyKindDefaults: !isEditMode,
      });
    },
    [dispatch, canChangeKind, isEditMode],
  );
  const acceptKindSuggestion = useCallback(() => {
    if (kindSuggestion) setAccountKind(kindSuggestion);
  }, [kindSuggestion, setAccountKind]);
  const dismissKindSuggestion = useCallback(() => {
    if (kindSuggestion) dispatch({ type: 'DISMISS_KIND_SUGGESTION', suggestion: kindSuggestion });
  }, [kindSuggestion, dispatch]);

  const selectedKind = getAccountKind(accountType, accountSubtype, copyTone);
  const carouselKinds = getAccountCarouselKinds(accountType, accountSubtype, copyTone)
    .filter(kind => canChangeKind || kind.key === selectedKind?.key)
    .map(kind => (kind.key === selectedKind?.key ? { ...kind, icon: core.selectedIcon } : kind));
  const selectKindKey = useCallback(
    (key: string) => {
      const selected = carouselKinds.find(kind => kind.key === key);
      if (selected) setAccountKind(selected);
    },
    [carouselKinds, setAccountKind],
  );
  const copy = getCopyCatalog(copyTone).accountForm;

  return {
    selectKindKey,
    kindLabel: selectedKind?.label ?? null,
    kindSuggestionMessage: kindSuggestion
      ? copy.suggestion(
          getAccountKind(
            kindSuggestion.type,
            kindSuggestion.subtype,
            copyTone,
          )!.label.toLowerCase(),
        )
      : null,
    setAccountKind,
    acceptKindSuggestion,
    dismissKindSuggestion,
    carouselKinds,
    selectedKindKey: selectedKind?.key ?? null,
    ...resolveAccountKindPresentation(accountType, accountSubtype, isEditMode, copyTone),
  };
}
