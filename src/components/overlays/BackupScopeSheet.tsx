import { Icon, AppIcon, AppText, PressScaleTouchable } from '@/src/components/core';
import { ModalActions } from '@/src/components/overlays/ModalActions';
import { ModalSurface } from '@/src/components/overlays/ModalSurface';
import { Size, Spacing } from '@/src/constants';
import { useAppStrings } from '@/src/hooks/useCopyTone';
import { Box, Stack } from '@/src/design-system';
import type { BackupScope } from '@/src/services/export';
import type { PlainWorkplace } from '@/src/types/plainDtos';

export function BackupScopeSheet({
  visible,
  workplaces,
  activeWorkplaceId,
  scope,
  selectedWorkplaceIds,
  onScopeChange,
  onSelectedWorkplaceIdsChange,
  onClose,
  onDismiss,
  onConfirm,
  confirmLabel = 'Export backup',
}: {
  visible: boolean;
  workplaces: PlainWorkplace[];
  activeWorkplaceId: string;
  scope: BackupScope;
  selectedWorkplaceIds: string[];
  onScopeChange: (scope: BackupScope) => void;
  onSelectedWorkplaceIdsChange: (ids: string[]) => void;
  onClose: () => void;
  onDismiss?: () => void;
  onConfirm: () => void;
  confirmLabel?: string;
}) {
  const copy = useAppStrings().update;
  const options: { scope: BackupScope; title: string; description: string }[] = [
    {
      scope: 'active',
      title: copy.exportScopeActive,
      description:
        workplaces.find(item => item.id === activeWorkplaceId)?.name ?? copy.exportScopeActive,
    },
    {
      scope: 'all',
      title: copy.exportScopeAll,
      description: copy.exportScopeAllCount(workplaces.length),
    },
    {
      scope: 'selected',
      title: copy.exportScopeSelected,
      description: copy.exportScopeSelectedCount(selectedWorkplaceIds.length),
    },
  ];

  return (
    <ModalSurface
      visible={visible}
      title={copy.exportScopeTitle}
      onClose={onClose}
      onDismiss={onDismiss}
      position="bottomSheet"
      fixedHeight={false}
      maxHeightPercent={82}
      accessibilityCloseLabel="Close backup scope"
      footer={
        <ModalActions
          actions={[
            {
              label: confirmLabel,
              onPress: onConfirm,
              disabled: scope === 'selected' && selectedWorkplaceIds.length === 0,
            },
          ]}
        />
      }
    >
      <Stack gap="sm">
        {options.map(option => (
          <PressScaleTouchable
            pressScale="subtle"
            key={option.scope}
            onPress={() => onScopeChange(option.scope)}
            accessibilityRole="radio"
            accessibilityState={{ selected: scope === option.scope }}
          >
            <Box
              flexDirection="row"
              alignItems="center"
              padding="md"
              borderRadius="xxl"
              background={scope === option.scope ? 'primary' : 'surfaceSecondary'}
              backgroundOpacity={scope === option.scope ? 'selection' : undefined}
              gap="md"
            >
              <Stack gap="xs" flex={1}>
                <AppText weight="semibold">{option.title}</AppText>
                <AppText variant="caption" color="secondary">
                  {option.description}
                </AppText>
              </Stack>
              {scope === option.scope && (
                <AppIcon name={Icon.CheckCircle} size={Size.iconSm} color="primary" />
              )}
            </Box>
          </PressScaleTouchable>
        ))}

        {scope === 'selected' && (
          <Stack gap="xs" style={{ marginTop: Spacing.sm }}>
            {workplaces.map(workplace => {
              const selected = selectedWorkplaceIds.includes(workplace.id);
              return (
                <PressScaleTouchable
                  pressScale="subtle"
                  key={workplace.id}
                  onPress={() =>
                    onSelectedWorkplaceIdsChange(
                      selected
                        ? selectedWorkplaceIds.filter(id => id !== workplace.id)
                        : [...selectedWorkplaceIds, workplace.id],
                    )
                  }
                >
                  <Box flexDirection="row" alignItems="center" padding="sm" gap="md">
                    <AppIcon
                      name={selected ? Icon.CheckSquare : Icon.Square}
                      size={Size.iconSm}
                      color={selected ? 'primary' : 'secondary'}
                    />
                    <AppText>{workplace.name}</AppText>
                  </Box>
                </PressScaleTouchable>
              );
            })}
          </Stack>
        )}
      </Stack>
    </ModalSurface>
  );
}
