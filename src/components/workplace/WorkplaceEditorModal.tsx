import { AppInput, AppText, PressScaleTouchable } from '@/src/components/core';
import { WorkplaceIconAdornment } from './WorkplaceIconAdornment';
import { ModalActions } from '@/src/components/overlays/ModalActions';
import { openAppearancePicker } from '@/src/components/overlays/appearancePickerSession';
import { ModalSurface } from '@/src/components/overlays/ModalSurface';
import { Spacing } from '@/src/constants';
import { useAppStrings } from '@/src/hooks/useCopyTone';
import type { IconName } from '@/src/types/domainIcons';
import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { Box, Stack } from '@/src/design-system';

interface WorkplaceEditorModalProps {
  visible: boolean;
  name: string;
  icon: IconName;
  onClose: () => void;
  onSave: (name: string, icon: IconName) => void;
}

export function WorkplaceEditorModal({
  visible,
  name,
  icon,
  onClose,
  onSave,
}: WorkplaceEditorModalProps) {
  const strings = useAppStrings();
  const copy = strings.settings.workplacePicker;
  const [pendingName, setPendingName] = useState(name);
  const [pendingIcon, setPendingIcon] = useState(icon);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);

  const save = () => {
    const trimmedName = pendingName.trim();
    if (trimmedName) onSave(trimmedName, pendingIcon);
  };

  const openIconPicker = async () => {
    setIconPickerOpen(true);
    const result = await openAppearancePicker({
      mode: 'icon',
      selectedIcon: pendingIcon,
    });
    setIconPickerOpen(false);
    if (result) setPendingIcon(result.icon);
  };

  return (
    <ModalSurface
      keyboardAvoiding
      visible={visible && !iconPickerOpen}
      title={copy.editorTitle}
      onClose={onClose}
      fixedHeight={false}
      scrollable
      contentStyle={styles.content}
      footer={
        <ModalActions
          actions={[
            { label: strings.common.cancel, role: 'secondary', variant: 'ghost', onPress: onClose },
            {
              label: strings.common.save,
              onPress: save,
              disabled: !pendingName.trim(),
              testID: 'workplace-editor-save-button',
            },
          ]}
        />
      }
    >
      <AppInput
        label={copy.editorNameLabel}
        value={pendingName}
        onChangeText={setPendingName}
        autoFocus
        testID="workplace-editor-name-input"
      />
      <Stack gap="xs">
        <AppText variant="body" weight="medium">
          {copy.editorIconLabel}
        </AppText>
        <PressScaleTouchable
          onPress={() => void openIconPicker()}
          accessibilityRole="button"
          accessibilityLabel={copy.editorChangeIconLabel}
          testID="workplace-editor-icon-button"
        >
          <Stack gap="xs" align="center">
            <Box
              background="surfaceSecondary"
              borderWidth={1}
              borderColor="border"
              width={72}
              height={72}
              borderRadius="full"
              alignItems="center"
              justifyContent="center"
            >
              <WorkplaceIconAdornment icon={pendingIcon} size="compact" />
            </Box>
            <AppText variant="caption" color="secondary">
              {copy.editorChangeIcon}
            </AppText>
          </Stack>
        </PressScaleTouchable>
      </Stack>
    </ModalSurface>
  );
}

const styles = StyleSheet.create({
  content: { gap: Spacing.md },
});
