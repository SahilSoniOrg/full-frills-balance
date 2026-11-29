import { Shape, Spacing } from '@/src/constants';
import { getSectionColor, type AccountSection } from '@/src/design-system/accountPresentation';
import { useTheme } from '@/src/hooks/use-theme';
import { StyleSheet, View } from 'react-native';

export function AccountPickerSectionDot({
  section,
}: {
  section: Pick<AccountSection, 'key' | 'title' | 'type'>;
}) {
  const { theme } = useTheme();
  const color =
    section.key === 'people'
      ? theme.transfer
      : getSectionColor(section.type ?? section.title, theme);

  return <View style={[styles.dot, { backgroundColor: color }]} />;
}

const styles = StyleSheet.create({
  dot: { width: Spacing.sm, height: Spacing.sm, borderRadius: Shape.radius.xs },
});
