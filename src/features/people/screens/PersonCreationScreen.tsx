import { AccountPickerModal } from '@/src/components/account-selection';
import {
  AppInput,
  AppText,
  Icon,
  ListGroup,
  ListRow,
  LoadingView,
  PersonAvatar,
  PressScaleTouchable,
} from '@/src/components/core';
import { FormRow, UnderlineNameField } from '@/src/components/forms';
import { EntityFormScreen } from '@/src/components/forms/EntityFormScreen';
import { FormBottomSheet } from '@/src/components/overlays/FormBottomSheet';
import { AppearanceEditBadge } from '@/src/components/shared/AppearanceEditBadge';
import { CurrencyPickerSheet } from '@/src/components/shared/CurrencyPickerSheet';
import { SectionLabel } from '@/src/components/shared/SectionLabel';
import { BorderWidth, Size } from '@/src/constants';
import { peopleStrings } from '@/src/constants/copy/domains/peopleStrings';
import { Box, Inline, Stack } from '@/src/design-system';
import { usePersonCreationViewModel } from '@/src/features/people/hooks/usePersonCreationViewModel';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { useState } from 'react';
import { StyleSheet, type TextInputProps } from 'react-native';

type PersonFieldSheetId = 'paymentId' | 'phone' | 'email' | 'notes';
type FieldSpec = Pick<
  TextInputProps,
  'keyboardType' | 'autoCapitalize' | 'autoCorrect' | 'multiline' | 'numberOfLines'
> & {
  title: string;
  placeholder: string;
  helperText?: string;
  testID: string;
};

function getFieldSpecs(copy: typeof peopleStrings.form): Record<PersonFieldSheetId, FieldSpec> {
  return {
    paymentId: {
      title: copy.paymentId,
      placeholder: copy.paymentIdPlaceholder,
      helperText: copy.paymentIdHint,
      autoCapitalize: 'none',
      autoCorrect: false,
      testID: 'person-payment-handle-input',
    },
    phone: {
      title: copy.phone,
      placeholder: copy.phonePlaceholder,
      keyboardType: 'phone-pad',
      testID: 'person-phone-input',
    },
    email: {
      title: copy.email,
      placeholder: copy.emailPlaceholder,
      keyboardType: 'email-address',
      autoCapitalize: 'none',
      autoCorrect: false,
      testID: 'person-email-input',
    },
    notes: {
      title: copy.notes,
      placeholder: copy.notesPlaceholder,
      multiline: true,
      numberOfLines: 3,
      testID: 'person-notes-input',
    },
  };
}

export function PersonCreationScreen() {
  useCopyTone();
  const copy = peopleStrings.form;
  const fieldSpecs = getFieldSpecs(copy);
  const vm = usePersonCreationViewModel();
  const [activeFieldSheet, setActiveFieldSheet] = useState<PersonFieldSheetId | null>(null);
  const closeFieldSheet = () => setActiveFieldSheet(null);
  const activeSpec = activeFieldSheet ? fieldSpecs[activeFieldSheet] : null;
  const fields = {
    paymentId: { value: vm.paymentHandle, onChangeText: vm.setPaymentHandle },
    phone: { value: vm.phone, onChangeText: vm.setPhone },
    email: { value: vm.email, onChangeText: vm.setEmail },
    notes: { value: vm.notes, onChangeText: vm.setNotes },
  };
  const activeField = activeFieldSheet ? fields[activeFieldSheet] : null;
  const notesPreview = vm.notes.trim().replace(/\s+/g, ' ') || undefined;
  const submitLabel = vm.isEdit ? copy.saveChanges : copy.addPerson;

  if (vm.isLoading) {
    return (
      <EntityFormScreen
        chrome={vm.chrome}
        submitAction={{
          onPress: () => {},
          label: submitLabel,
          disabled: true,
        }}
      >
        <LoadingView loading />
      </EntityFormScreen>
    );
  }

  return (
    <EntityFormScreen
      chrome={vm.chrome}
      submitAction={{
        onPress: () => void vm.savePerson(),
        label: submitLabel,
        disabled: vm.isSaveDisabled,
        requirementHint: vm.requirementHint,
      }}
      scrollProps={{ keyboardShouldPersistTaps: 'handled' }}
    >
      <Stack paddingBottom="xl">
        <Stack paddingHorizontal="lg">
          <SectionLabel label={copy.name} marginTop="none" />
          <Inline gap="md" alignItems="center">
            <PressScaleTouchable
              onPress={vm.openAppearancePicker}
              accessibilityRole="button"
              accessibilityLabel={copy.changeAppearance}
              testID="person-appearance-button"
            >
              <PersonAvatar
                name={vm.trimmedName || '?'}
                icon={vm.icon}
                color={vm.color || undefined}
                size={Size.buttonLg}
                style={
                  vm.color ? undefined : { borderWidth: 1, borderColor: vm.theme.accentMedium }
                }
              />
              <AppearanceEditBadge variant="ring" size="sm" />
            </PressScaleTouchable>
            <Box flex={1} minWidth={0}>
              <UnderlineNameField
                value={vm.name}
                onChangeText={vm.setName}
                placeholder={copy.namePlaceholder}
                autoFocus={!vm.isEdit}
                testID="person-name-input"
              />
            </Box>
          </Inline>
          {vm.duplicatePerson ? (
            <Box marginTop="sm">
              <AppText
                variant="caption"
                color="error"
                accessibilityRole="alert"
                testID="person-duplicate-warning"
              >
                {vm.duplicatePerson.archived
                  ? copy.archivedDuplicate(vm.duplicatePerson.personName)
                  : copy.duplicate(vm.duplicatePerson.personName)}
              </AppText>
            </Box>
          ) : null}
        </Stack>

        <Box paddingHorizontal="lg">
          <SectionLabel label={copy.paymentAndDefaults} />
        </Box>
        <ListGroup variant="plain">
          <FormRow
            icon={Icon.Wallet}
            title={copy.paymentId}
            subtitle={copy.paymentIdHint}
            value={vm.paymentHandle.trim() || undefined}
            placeholder={copy.add}
            onPress={() => setActiveFieldSheet('paymentId')}
            onClear={vm.paymentHandle.trim() ? () => vm.setPaymentHandle('') : undefined}
            testID="person-payment-handle-row"
          />
          <FormRow
            icon={Icon.Transaction}
            title={copy.currency}
            value={vm.defaultCurrencyCode || undefined}
            placeholder={copy.defaultCurrency(vm.workplaceCurrency)}
            onPress={() => vm.setCurrencyPickerOpen(true)}
            onClear={vm.defaultCurrencyCode ? () => vm.setDefaultCurrencyCode('') : undefined}
            testID="person-currency-row"
          />
          <FormRow
            icon={Icon.Star}
            title={copy.pinToTop}
            subtitle={copy.pinHint}
            trailing={<ListRow.Toggle value={vm.isPinned} onValueChange={vm.setIsPinned} />}
            testID="person-pinned-row"
          />
        </ListGroup>
        <Box paddingHorizontal="lg">
          <SectionLabel label={copy.contactAndNotes} />
        </Box>
        <ListGroup variant="plain">
          <FormRow
            icon={Icon.MessageCircle}
            title={copy.phone}
            value={vm.phone.trim() || undefined}
            placeholder={copy.add}
            onPress={() => setActiveFieldSheet('phone')}
            onClear={vm.phone.trim() ? () => vm.setPhone('') : undefined}
            testID="person-phone-row"
          />
          <FormRow
            icon={Icon.Mail}
            title={copy.email}
            value={vm.email.trim() || undefined}
            placeholder={copy.add}
            onPress={() => setActiveFieldSheet('email')}
            onClear={vm.email.trim() ? () => vm.setEmail('') : undefined}
            testID="person-email-row"
          />
          <FormRow
            icon={Icon.Document}
            title={copy.notes}
            value={notesPreview}
            placeholder={copy.add}
            onPress={() => setActiveFieldSheet('notes')}
            onClear={vm.notes.trim() ? () => vm.setNotes('') : undefined}
            testID="person-notes-row"
          />
        </ListGroup>
      </Stack>

      <FormBottomSheet
        visible={activeFieldSheet !== null}
        title={activeSpec?.title ?? ''}
        onClose={closeFieldSheet}
        closeTestID="person-field-sheet-close"
        accessibilityCloseLabel={copy.closeSheet}
        doneLabel={copy.done}
        doneTestID="person-field-sheet-done"
      >
        {activeSpec && activeField ? (
          <>
            <AppInput
              autoFocus
              marginBottom={0}
              accessibilityLabel={activeSpec.title}
              value={activeField.value}
              onChangeText={activeField.onChangeText}
              placeholder={activeSpec.placeholder}
              keyboardType={activeSpec.keyboardType}
              autoCapitalize={activeSpec.autoCapitalize}
              autoCorrect={activeSpec.autoCorrect}
              multiline={activeSpec.multiline}
              numberOfLines={activeSpec.numberOfLines}
              inputStyle={activeSpec.multiline ? undefined : styles.singleLineSheetInput}
              testID={activeSpec.testID}
              returnKeyType={activeSpec.multiline ? undefined : 'done'}
              onSubmitEditing={activeSpec.multiline ? undefined : closeFieldSheet}
            />
            {activeSpec.helperText ? (
              <AppText variant="caption" color="secondary">
                {activeSpec.helperText}
              </AppText>
            ) : null}
          </>
        ) : null}
      </FormBottomSheet>

      <CurrencyPickerSheet
        visible={vm.currencyPickerOpen}
        title={copy.preferredCurrency}
        currencies={vm.currencies}
        selectedCurrency={vm.defaultCurrencyCode || vm.workplaceCurrency}
        onClose={() => vm.setCurrencyPickerOpen(false)}
        onSelect={code => {
          vm.setDefaultCurrencyCode(code);
          vm.setCurrencyPickerOpen(false);
        }}
      />

      {!vm.isEdit ? (
        <AccountPickerModal
          visible={vm.accountPickerOpen}
          accounts={vm.linkableAccounts}
          selectedId={vm.initialAccountId || undefined}
          title={peopleStrings.linkExistingAccount}
          onClose={() => vm.setAccountPickerOpen(false)}
          onSelect={vm.onAccountPickerSelect}
        />
      ) : null}
    </EntityFormScreen>
  );
}

const styles = StyleSheet.create({
  // AppInputField's paddingVertical + minHeight sinks single-line placeholder text on iOS focus.
  singleLineSheetInput: {
    paddingVertical: 0,
    minHeight: 0,
    height: Size.inputMd - BorderWidth.thin * 2,
    textAlignVertical: 'center',
    includeFontPadding: false,
  },
});
